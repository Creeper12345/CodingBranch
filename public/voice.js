// Speech stays in the native recognizer or browser. Never send audio to the project API.
const mic =
  '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="8" y="2" width="8" height="13" rx="4"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6"/></svg>';
const stopIcon =
  '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor"/></svg>';
const webErrors = {
  'not-allowed': '请允许浏览器使用麦克风，然后重试。',
  'service-not-allowed': '浏览器未允许语音识别，请检查设置或使用 Mac 独立窗口。',
  'audio-capture': '麦克风不可用，请检查声音输入设置。',
  'no-speech': '没有听清，请再说一次。',
  'language-not-supported': '浏览器不支持普通话识别，可以试试 Mac 独立窗口。',
  network: '浏览器的语音服务连接失败，可以重试或在 Mac 独立窗口离线听写。',
};

export function startBrowserSpeech(Recognition, report) {
  const recognition = new Recognition();
  recognition.lang = 'zh-CN';
  recognition.interimResults = true;
  recognition.continuous = true;
  let transcript = '';
  recognition.onstart = () => report('started');
  recognition.onresult = ({ results }) => {
    // The browser resends prior final phrases and replaces the current interim phrase.
    transcript = Array.from(results, (part) => part[0].transcript).join('');
    report('partial', transcript);
  };
  recognition.onerror = ({ error }) => report('error', webErrors[error] || '听写中断，请重试。');
  recognition.onend = () => report('done', transcript);
  recognition.start();
  return (action) => (action === 'stop' ? recognition.stop() : recognition.abort());
}

export function setupVoice(dialog) {
  const native = window.webkit?.messageHandlers?.dictation;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let active = null,
    browserAllowed = false;
  const title = '普通话语音输入';
  function make(tag, cls, text = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function button(label, click, cls = 'voiceAction') {
    const b = make('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', click);
    return b;
  }
  function reset(cancel = true) {
    const s = active;
    if (!s) return;
    active = null;
    clearTimeout(s.timer);
    if (cancel) {
      try {
        s.command?.('cancel');
      } catch {}
    }
    s.box.classList.remove('listening');
    s.mic.innerHTML = mic;
    s.mic.title = title;
    s.mic.setAttribute('aria-label', title);
    s.field.readOnly = false;
    for (const b of s.disabled) b.disabled = false;
    s.panel.replaceChildren();
  }
  function cancel() {
    const field = active?.field;
    reset();
    if (dialog.open) field?.focus({ preventScroll: true });
  }
  function status(s, message, ...controls) {
    const line = make('span', 'voiceMessage', message);
    line.setAttribute('role', 'status');
    s.panel.replaceChildren(line, ...controls);
  }
  function finish(s) {
    if (active !== s || s.phase !== 'listening') return;
    report(s, 'finishing');
    try {
      s.command('stop');
    } catch {
      report(s, 'error', '无法结束听写，请重试。');
    }
  }
  function insert(s, text) {
    if (active !== s) return;
    const { field, panel, original, start, end } = s;
    if (!dialog.open || !field.isConnected || field.value !== original) {
      reset();
      return;
    }
    text = text.trim();
    if (!text) {
      reset();
      status(s, '没有听清，请再说一次。');
      return;
    }
    const room = field.maxLength < 0 ? Infinity : field.maxLength - original.length + end - start;
    if (text.length > room) {
      // Never silently truncate speech or overwrite the rest of a title.
      s.phase = 'review';
      s.box.classList.remove('listening');
      s.mic.disabled = true;
      s.disabled.push(s.mic);
      const draft = make('textarea', 'voiceDraft');
      draft.setAttribute('aria-label', '修改听写内容');
      draft.value = text;
      const accept = button('填入', () => insert(s, draft.value));
      const count = make('span', 'voiceMessage');
      function update() {
        count.textContent = '还可填入 ' + room + ' 字，当前 ' + draft.value.trim().length + ' 字';
        accept.disabled = !draft.value.trim() || draft.value.trim().length > room;
      }
      draft.oninput = update;
      update();
      panel.replaceChildren(draft, count, button('取消', cancel), accept);
      draft.focus();
      return;
    }
    reset(false);
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus({ preventScroll: true });
    const undo = button('撤销', () => {
      field.value = original;
      field.setSelectionRange(start, end);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.focus();
    });
    status(s, '已填入，可继续编辑', undo);
  }
  function report(s, kind, text = '') {
    if (s !== active || !dialog.open || !s.field.isConnected || s.phase === 'review') return;
    if (kind === 'partial') {
      s.text = text;
      s.preview.textContent = text;
      s.preview.scrollTop = s.preview.scrollHeight;
      return;
    }
    if (kind === 'started' && s.phase !== 'starting') return;
    clearTimeout(s.timer);
    if (kind === 'started') {
      s.phase = 'listening';
      s.box.classList.add('listening');
      s.mic.innerHTML = stopIcon;
      s.mic.title = '结束听写并填入';
      s.mic.setAttribute('aria-label', s.mic.title);
      status(
        s,
        '正在听写 · 普通话',
        button('取消', cancel),
        button('完成', () => finish(s)),
      );
      s.panel.append(s.preview);
      s.timer = setTimeout(() => finish(s), 60000);
    } else if (kind === 'finishing') {
      s.phase = kind;
      status(s, '正在整理文字…', button('取消', cancel));
      s.panel.append(s.preview);
      s.timer = setTimeout(() => report(s, 'error', '听写超时，请重试。'), 13000);
    } else if (kind === 'done') {
      s.command = null;
      insert(s, text || s.text);
    } else if (kind === 'error') {
      if (s.text) {
        s.phase = 'review';
        s.box.classList.remove('listening');
        s.mic.disabled = true;
        s.disabled.push(s.mic);
        try {
          s.command?.('cancel');
        } catch {}
        status(
          s,
          text,
          button('取消', cancel),
          button('填入已有文字', () => insert(s, s.text)),
        );
        s.panel.append(s.preview);
      } else {
        reset();
        status(
          s,
          text,
          button('知道了', () => s.panel.replaceChildren()),
        );
      }
    }
  }
  if (native)
    window.codingBranchVoice = (id, kind, text) => {
      if (active && active.id === id) report(active, kind, text);
    };
  function start(s) {
    if (active !== s) return;
    s.phase = 'starting';
    status(s, '正在准备普通话听写…', button('取消', cancel));
    s.timer = setTimeout(() => report(s, 'error', '听写启动超时，请检查麦克风权限后重试。'), 45000);
    try {
      if (native) {
        s.command = (action) => native.postMessage({ action, id: s.id });
        s.command('start');
      } else {
        browserAllowed = true;
        s.command = startBrowserSpeech(Recognition, (kind, text) => report(s, kind, text));
      }
    } catch {
      report(s, 'error', '无法启动语音输入，请检查麦克风权限。');
    }
  }
  function toggle(field, box, trigger, panel) {
    if (active) {
      if (active.field === field) finish(active);
      return;
    }
    if (!native && !Recognition) {
      panel.textContent = '这个浏览器不支持语音识别。可以使用 Mac 独立窗口或系统听写。';
      return;
    }
    const s = {
      id: crypto.randomUUID(),
      field,
      box,
      mic: trigger,
      panel,
      original: field.value,
      start: field.selectionStart,
      end: field.selectionEnd,
      text: '',
      preview: make('span', 'voicePreview'),
      disabled: [...dialog.querySelectorAll('button[type=submit]:enabled,.voiceMic:enabled')].filter(
        (b) => b !== trigger,
      ),
    };
    active = s;
    s.disabled.forEach((b) => (b.disabled = true));
    field.readOnly = true;
    if (!native && !browserAllowed) {
      status(
        s,
        '浏览器可能将语音发送给在线识别服务。',
        button('取消', cancel),
        button('开始听写', () => start(s)),
      );
    } else start(s);
  }
  function attach() {
    for (const field of dialog.querySelectorAll(
      'form input:not([type]),form input[type=search],form textarea:not([readonly])',
    )) {
      const box = make('div', 'voiceField');
      const panel = make('div', 'voicePanel');
      const trigger = button('', () => toggle(field, box, trigger, panel), 'voiceMic');
      trigger.innerHTML = mic;
      trigger.title = title;
      trigger.setAttribute('aria-label', title);
      field.replaceWith(box);
      box.append(field, trigger);
      // Keep the search/add button aligned with a short input above any preview.
      (box.closest('.stepForm') || box).after(panel);
      field.addEventListener('input', () => {
        if (active?.field !== field) panel.replaceChildren();
      });
    }
  }
  dialog.addEventListener(
    'submit',
    (ev) => {
      if (active) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    },
    true,
  );
  dialog.addEventListener('cancel', (ev) => {
    if (active) {
      ev.preventDefault();
      cancel();
    }
  });
  dialog.addEventListener(
    'toggle',
    (ev) => {
      if (
        active &&
        ev.target.tagName === 'DETAILS' &&
        !ev.target.open &&
        ev.target.contains(active.field)
      ) {
        reset();
      }
    },
    true,
  );
  dialog.addEventListener('close', () => {
    if (!dialog.open) reset();
  });
  window.addEventListener('pagehide', () => reset());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active) {
      if (active.phase === 'listening') finish(active);
      else if (active.phase === 'starting') reset();
    }
  });
  return { attach, reset };
}
