import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { server } from '../src/server.js';
import { openStore } from '../plugins/coding-branch/store.mjs';
test('web API requires local origin and a custom header', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'codingbranch-'));
  const app = server(openStore(home));
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    rmSync(home, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + app.address().port;
  const headers = { 'content-type': 'application/json', 'x-codingbranch': '1' };
  const post = (options = {}, data = { type: 'list' }) =>
    fetch(url + '/api', { method: 'POST', body: JSON.stringify(data), headers, ...options });
  assert.equal((await post({ headers: { ...headers, origin: 'https://example.com' } })).status, 403);
  assert.equal((await post({ headers: {} })).status, 403);
  assert.equal((await post({}, { type: 'new', name: '', goal: '' })).status, 400);
  const first = await (await post()).json();
  assert.equal(first.projects.length, 1);
  assert.equal((await fetch(url + '/src/server.js')).status, 404);
  assert.equal((await fetch(url + '/')).status, 200);
  const voice = await fetch(url + '/voice.js');
  assert.equal(voice.status, 200);
  assert.match(voice.headers.get('content-type'), /javascript/);
});
