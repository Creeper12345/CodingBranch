import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startBrowserSpeech } from '../public/voice.js';

function browser() {
  let speech;
  const log = [];
  class Speech {
    start() {
      speech = this;
      this.onstart();
    }
    stop() {
      this.onend();
    }
    abort() {
      this.aborted = true;
    }
    speak(...parts) {
      this.onresult({ results: parts.map((transcript) => [{ transcript }]) });
    }
  }
  const command = startBrowserSpeech(Speech, (...event) => log.push(event));
  return { speech, log, command };
}

test('interim Chinese speech replaces the previous preview without repeating final phrases', () => {
  const { speech, command, log } = browser();
  assert.equal(speech.lang, 'zh-CN');
  assert.ok(speech.interimResults && speech.continuous);
  speech.speak('检查', '数据');
  speech.speak('检查', '数据来源');
  command('stop');
  assert.deepEqual(log, [
    ['started'],
    ['partial', '检查数据'],
    ['partial', '检查数据来源'],
    ['done', '检查数据来源'],
  ]);
});

test('browser speech cancellation uses abort, and permission errors explain how to retry', () => {
  const { speech, command, log } = browser();
  speech.onerror({ error: 'not-allowed' });
  assert.equal(log[1][0], 'error');
  assert.match(log[1][1], /允许浏览器使用麦克风/);
  command('cancel');
  assert.equal(speech.aborted, true);
  assert.ok(!log.some(([kind]) => kind === 'done'));
});
