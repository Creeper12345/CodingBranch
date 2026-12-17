@preconcurrency import AVFoundation
import AppKit
import Speech

private struct VoiceError: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}

typealias VoiceEvent = (_ event: String, _ text: String) -> Void
typealias AudioSink = (AVAudioPCMBuffer) -> Void

// One session per explicit click. Keep audio out of WebKit and the local HTTP server.
@MainActor
final class Dictation {
  let id: String
  private let event: VoiceEvent
  private var engine: AVAudioEngine?
  private var work: Task<Void, Never>?
  private var timeout: Timer?
  private var finishInput: (() -> Void)?
  private var cancelRecognition: (() -> Void)?
  private var closed = false

  init(id: String, event: @escaping VoiceEvent) {
    self.id = id
    self.event = event
  }

  func start() {
    work = Task {
      do {
        guard await AVCaptureDevice.requestAccess(for: .audio) else {
          throw VoiceError("请在系统设置的「隐私与安全性 → 麦克风」中允许 CodingBranch 访问。")
        }
        try Task.checkCancellation()
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
          throw VoiceError("没有可用的麦克风，请检查系统声音输入设置。")
        }
        let receive = try await prepare(format)
        try Task.checkCancellation()
        guard NSApp.isActive else { throw VoiceError("请回到工作台后重新开始听写。") }
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in receive(buffer)
        }
        self.engine = engine
        engine.prepare()
        try engine.start()
        timeout = Timer.scheduledTimer(withTimeInterval: 60, repeats: false) { [weak self] _ in
          Task { @MainActor in self?.stop() }
        }
        notify("started")
      } catch is CancellationError {
        cancel()
      } catch {
        notify("error", (error as? VoiceError)?.message ?? "无法启动听写，请检查麦克风和普通话听写设置。")
      }
    }
  }

  private func prepare(_ format: AVAudioFormat) async throws -> AudioSink {
    let locale = Locale(identifier: "zh-CN")
    let callback: VoiceEvent = { [weak self] in self?.notify($0, $1) }
    #if compiler(>=6.2)
      if #available(macOS 26, *), SpeechTranscriber.isAvailable,
        let installed = await SpeechTranscriber.installedLocales.first(where: {
          $0.language.languageCode?.identifier == "zh" && $0.region?.identifier == "CN"
        })
      {
        try Task.checkCancellation()
        let local = LocalTranscription(locale: installed)
        finishInput = { local.finish() }
        cancelRecognition = { local.cancel() }
        return try await local.prepare(format: format, event: callback)
      }
    #endif

    // Older systems: explicitly require the local model, even when a network is available.
    try Task.checkCancellation()
    let permission = await withCheckedContinuation { continuation in
      SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
    }
    try Task.checkCancellation()
    guard permission == .authorized else {
      throw VoiceError("请在系统设置的「隐私与安全性 → 语音识别」中允许 CodingBranch。")
    }
    guard let recognizer = SFSpeechRecognizer(locale: locale),
      recognizer.supportsOnDeviceRecognition
    else {
      throw VoiceError("本机缺少普通话离线识别，请在「系统设置 → 键盘 → 听写」添加普通话。")
    }
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.addsPunctuation = true
    request.contextualStrings = ["Codex", "CodingBranch", "GitHub", "支线", "主线"]
    let task = recognizer.recognitionTask(with: request) { result, error in
      DispatchQueue.main.async {
        if let result {
          callback(result.isFinal ? "done" : "partial", result.bestTranscription.formattedString)
        } else if error != nil {
          callback("error", "没有识别到清晰的语音，请检查麦克风后重试。")
        }
      }
    }
    finishInput = { request.endAudio() }
    cancelRecognition = { task.cancel() }
    return { request.append($0) }
  }

  private func stopCapture() {
    timeout?.invalidate()
    timeout = nil
    if let engine {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
      self.engine = nil
    }
  }

  func stop() {
    guard engine != nil else { return }
    stopCapture()
    notify("finishing")
    finishInput?()
    timeout = Timer.scheduledTimer(withTimeInterval: 12, repeats: false) { [weak self] _ in
      Task { @MainActor in self?.notify("error", "听写超时，请核对已识别的文字。") }
    }
  }

  func cancel() {
    guard !closed else { return }
    closed = true
    stopCapture()
    work?.cancel()
    work = nil
    finishInput = nil
    cancelRecognition?()
    cancelRecognition = nil
  }

  private func notify(_ kind: String, _ text: String = "") {
    guard !closed else { return }
    if kind == "done" || kind == "error" { cancel() }
    event(kind, text)
  }
}

#if compiler(>=6.2)
  @available(macOS 26, *)
  @MainActor
  final class LocalTranscription {
    private let module: SpeechTranscriber
    private let analyzer: SpeechAnalyzer
    private var stream: AsyncStream<AnalyzerInput>.Continuation?
    private var results: Task<Void, Never>?
    private var onError: (() -> Void)?

    init(locale: Locale) {
      module = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
      analyzer = SpeechAnalyzer(modules: [module])
    }

    func prepare(format: AVAudioFormat, event: @escaping VoiceEvent) async throws -> AudioSink {
      guard let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]),
        let converter = AVAudioConverter(from: format, to: target)
      else { throw VoiceError("麦克风格式不兼容，请切换音频输入设备。") }
      try Task.checkCancellation()
      try await analyzer.prepareToAnalyze(in: target)
      try Task.checkCancellation()
      let (audio, continuation) = AsyncStream<AnalyzerInput>.makeStream(
        bufferingPolicy: .bufferingOldest(128))
      stream = continuation
      let error: () -> Void = { event("error", "本机听写中断，请核对文字后重试。") }
      onError = error
      results = Task { [module] in
        var confirmed = ""
        var preview = ""
        do {
          for try await result in module.results {
            try Task.checkCancellation()
            preview = confirmed + String(result.text.characters)
            if result.isFinal { confirmed = preview }
            event("partial", preview)
          }
          if !Task.isCancelled { event("done", preview) }
        } catch {
          if !Task.isCancelled { event("error", "语音识别中断，请检查本机听写设置。") }
        }
      }
      try await analyzer.start(inputSequence: audio)
      // The input tap runs on the audio thread. Yield a new, converted buffer each time.
      return { input in
        let size = ceil(Double(input.frameLength) * target.sampleRate / format.sampleRate) + 32
        guard
          let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(size))
        else {
          DispatchQueue.main.async { error() }
          return
        }
        var supplied = false
        var failure: NSError?
        let status = converter.convert(to: output, error: &failure) { _, state in
          if supplied {
            state.pointee = .noDataNow
            return nil
          }
          supplied = true
          state.pointee = .haveData
          return input
        }
        if status == .error || failure != nil {
          DispatchQueue.main.async { error() }
        } else if output.frameLength > 0,
          case .dropped = continuation.yield(AnalyzerInput(buffer: output))
        {
          DispatchQueue.main.async { error() }
        }
      }
    }

    func finish() {
      stream?.finish()
      Task { [analyzer, onError] in
        do { try await analyzer.finalizeAndFinishThroughEndOfInput() } catch { onError?() }
      }
    }

    func cancel() {
      results?.cancel()
      stream?.finish()
      Task { [analyzer] in await analyzer.cancelAndFinishNow() }
    }
  }
#endif
