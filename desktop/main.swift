import AppKit
import WebKit

// A dedicated loopback server exits with this window. The browser version stays independent.
final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate,
  WKDownloadDelegate, WKScriptMessageHandler
{
  let server = Process()
  let pipe = Pipe()
  let input = Pipe()
  var window: NSWindow!
  var view: WKWebView!
  var home: URL?
  var dictation: Dictation?
  let resources = Bundle.main.resourceURL!
  let smoke = ProcessInfo.processInfo.arguments.contains("--smoke-test")

  func applicationDidFinishLaunching(_ n: Notification) {
    let bar = NSMenu()
    func group(_ name: String, _ entries: [(String, String, String)]) {
      let menu = NSMenu(title: name)
      for (label, selector, key) in entries {
        menu.addItem(withTitle: label, action: NSSelectorFromString(selector), keyEquivalent: key)
      }
      let item = bar.addItem(withTitle: name, action: nil, keyEquivalent: "")
      item.submenu = menu
    }
    group(
      "CodingBranch",
      [
        ("关于 CodingBranch", "orderFrontStandardAboutPanel:", ""), ("隐藏", "hide:", "h"),
        ("退出", "terminate:", "q"),
      ])
    group(
      "编辑",
      [
        ("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
        ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a"),
      ])
    group(
      "窗口",
      [("刷新", "reload:", "r"), ("最小化", "performMiniaturize:", "m"), ("关闭窗口", "performClose:", "w")])
    NSApp.mainMenu = bar
    let size = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 820)
    window = NSWindow(
      contentRect: NSRect(
        x: 0, y: 0, width: min(1380, size.width * 0.91), height: min(900, size.height * 0.9)),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false
    )
    window.title = "CodingBranch"
    window.isReleasedWhenClosed = false
    window.minSize = NSSize(width: 500, height: 480)
    window.center()
    window.setFrameAutosaveName("Workspace")
    let config = WKWebViewConfiguration()
    config.userContentController.add(self, name: "dictation")
    view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = self
    view.uiDelegate = self
    window.contentView = view
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    if let icon = NSImage(contentsOf: resources.appendingPathComponent("public/mark.svg")) {
      NSApp.applicationIconImage = icon
    }
    launch()
  }

  func fail(_ message: String) {
    if smoke {
      fputs(message + "\n", stderr)
      exit(1)
    }
    let alert = NSAlert()
    alert.messageText = "无法启动 CodingBranch"
    alert.informativeText = message
    alert.runModal()
    NSApp.terminate(nil)
  }

  func launch() {
    func location(_ key: String) -> String {
      let s = try? String(contentsOf: resources.appendingPathComponent(key), encoding: .utf8)
      return s?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }
    guard
      let node = [location("node-path"), "/opt/homebrew/bin/node", "/usr/local/bin/node"].first(
        where: { FileManager.default.isExecutableFile(atPath: $0) })
    else {
      return fail("需要 Node.js 22.13 或更新版本。安装后请重新构建。")
    }
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
    env["PORT"] = "0"
    env["CODINGBRANCH_WINDOW"] = "1"
    let codex = location("codex-path")
    if env["CODEX_BIN"] == nil && FileManager.default.isExecutableFile(atPath: codex) {
      env["CODEX_BIN"] = codex
    }
    server.executableURL = URL(fileURLWithPath: node)
    server.currentDirectoryURL = resources
    server.environment = env
    server.arguments = ["src/server.js"]
    server.standardOutput = pipe
    server.standardInput = input
    do { try server.run() } catch { return fail(error.localizedDescription) }
    DispatchQueue.global().async {
      let bytes = self.pipe.fileHandleForReading.availableData
      let line = String(decoding: bytes, as: UTF8.self)
      DispatchQueue.main.async {
        guard let address = line.split(whereSeparator: \.isWhitespace).last,
          let url = URL(string: String(address)), url.host == "127.0.0.1", url.scheme == "http",
          url.port != nil
        else { return self.fail("未能启动本机服务，请检查 Node.js 版本和数据目录。") }
        self.home = url
        self.view.load(URLRequest(url: url))
      }
    }
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if action.shouldPerformDownload && url.scheme == "blob" { return decisionHandler(.download) }
    if url.scheme == "http", url.host == "127.0.0.1", url.port == home?.port {
      return decisionHandler(.allow)
    }
    if action.navigationType == .linkActivated
      && (["http", "https"].contains(url.scheme ?? "")
        || (url.scheme == "codex" && url.host == "threads"
          && UUID(uuidString: url.lastPathComponent) != nil))
    {
      NSWorkspace.shared.open(url)
    }
    decisionHandler(.cancel)
  }
  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = false
    panel.beginSheetModal(for: window) { result in
      completionHandler(result == .OK ? panel.urls : nil)
    }
  }
  func webView(
    _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
  ) {
    download.delegate = self
  }
  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
    completionHandler: @escaping (URL?) -> Void
  ) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename
    panel.beginSheetModal(for: window) { result in
      completionHandler(result == .OK ? panel.url : nil)
    }
  }
  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    let origin = message.frameInfo.securityOrigin
    guard message.name == "dictation", message.frameInfo.isMainFrame, message.webView === view,
      origin.protocol == "http", origin.host == "127.0.0.1", origin.port == home?.port,
      let data = message.body as? [String: String], let id = data["id"], UUID(uuidString: id) != nil
    else { return }
    switch data["action"] {
    case "start":
      dictation?.cancel()
      let session = Dictation(id: id) { [weak self] kind, text in
        guard let self, self.dictation?.id == id else { return }
        self.view.callAsyncJavaScript(
          "window.codingBranchVoice(id, kind, text)",
          arguments: ["id": id, "kind": kind, "text": text], in: nil, in: .page,
          completionHandler: nil)
        if kind == "error" || kind == "done" { self.dictation = nil }
      }
      dictation = session
      session.start()
    case "stop" where dictation?.id == id: dictation?.stop()
    case "cancel" where dictation?.id == id: endDictation()
    default: break
    }
  }

  func endDictation() {
    dictation?.cancel()
    dictation = nil
  }

  func applicationDidResignActive(_ notification: Notification) { dictation?.stop() }
  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    endDictation()
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { endDictation() }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if smoke {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
        webView.evaluateJavaScript(
          """
          document.querySelector('[data-act="add"]').click();
          document.querySelector('.mainNode') !== null &&
            !!window.webkit.messageHandlers.dictation && typeof window.codingBranchVoice === 'function' &&
            document.querySelectorAll('dialog .voiceMic').length === 3
          """
        ) { result, _ in
          guard result as? Bool == true else {
            return self.fail("Workspace or voice buttons did not render")
          }
          print("PASS native window, voice bridge and input buttons rendered")
          NSApp.terminate(nil)
        }
      }
    }
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  func applicationWillTerminate(_ n: Notification) {
    endDictation()
    view.configuration.userContentController.removeScriptMessageHandler(forName: "dictation")
    try? input.fileHandleForWriting.close()
    if server.isRunning { server.terminate() }
  }
}

let app = NSApplication.shared
let delegate = Desktop()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
