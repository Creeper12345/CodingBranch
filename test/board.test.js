import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { openStore } from '../plugins/coding-branch/store.mjs';

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'codingbranch-'));
  const db = openStore(home);
  t.after(() => {
    db.close();
    rmSync(home, { force: true, recursive: true });
  });
  const p = db.create({ name: 'Test', goal: '上线吗？' });
  const read = () => db.read(p.id);
  const edit = (type, data = {}) => db.edit(p.id, read().revision, { ...data, type });
  return { db, p, home, read, edit };
}
test('parallel branches merge as one frozen decision and retain their evidence', (t) => {
  const { read, edit } = fixture(t);
  const ids = ['甲', '乙'].map(
    (title) => edit('branch.add', { title, goal: '先看看有没有用', tasks: ['回放请求'] }).changed,
  );
  assert.throws(() => edit('merge', { ids, text: '不能提前汇入' }));
  for (const branchId of ids) {
    const taskId = read().branches.find((x) => x.id === branchId).tasks[0].id;
    edit('task.edit', { taskId, branchId, done: true, basis: '已核对报告' });
    edit('branch.status', { branchId, state: 'paused' });
    edit('branch.status', { branchId, state: 'active' });
    assert.throws(() => edit('branch.finish', { branchId, finding: ' ' }));
    edit('branch.finish', {
      branchId,
      finding: '快了',
      evidence: 'evidence.csv',
      remaining: '扩大样本',
    });
  }
  edit('merge', { ids, text: '先小范围试用' });
  const d = read().decisions[0];
  assert.equal(d.cards.length, 2);
  assert.match(d.markdown, /evidence\.csv/);
  assert.match(d.markdown, /先小范围试用/);
  assert.throws(() => edit('merge', { ids, text: '重复' }));
  assert.throws(() => edit('branch.status', { branchId: ids[0], state: 'active' }));
  assert.equal(read().decisions.length, 1);
});
test('MCP and board share a database, rejecting stale edits', (t) => {
  const { home, db, p, read } = fixture(t);
  const messages = [
    ['initialize', { protocolVersion: '2025-06-18' }],
    ['tools/list', {}],
    [
      'tools/call',
      {
        name: 'add_branch',
        arguments: { id: p.id, revision: 1, title: '速度', goal: '一秒内能否看到结果' },
      },
    ],
    ['tools/call', { name: 'get_project', arguments: { id: p.id } }],
  ].map(([method, params], i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, method, params }));
  const out = spawnSync(process.execPath, ['plugins/coding-branch/mcp.mjs'], {
    input: messages.join('\n') + '\n',
    encoding: 'utf8',
    env: { ...process.env, CODINGBRANCH_HOME: home },
  });
  assert.equal(out.status, 0, out.stderr);
  const results = out.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).result);
  assert.equal(results[1].tools.length, 11);
  assert.equal(read().branches[0].title, '速度');
  assert.deepEqual(JSON.parse(results[3].content[0].text), read());
  assert.throws(
    () => db.edit(p.id, p.revision, { type: 'branch.add', title: '旧写入', goal: '其他' }),
    (err) => err.status === 409,
  );
});
test('new projects have no fabricated progress or Codex threads', (t) => {
  const { p, db, edit } = fixture(t);
  assert.deepEqual(p.branches, []);
  assert.equal(p.thread, null);
  assert.equal(db.list().filter((x) => x.demo).length, 1);
  assert.throws(() => edit('branch.add', { title: 'X', goal: '' }));
  assert.throws(() => edit('project.link', { thread: { id: '../../etc', name: 'test' } }));
});
test('attaching a real fork later keeps the original checklist and rejects duplicate attachment', (t) => {
  const { read, edit } = fixture(t);
  const id = '01234567-1111-1111-1111-111111111111';
  const turn = '01234567-2222-2222-2222-222222222222';
  const fork = '01234567-3333-3333-3333-333333333333';
  const attachId = edit('branch.add', {
    title: '先记住',
    goal: '判断有无提速',
    tasks: ['实测'],
  }).changed;
  edit('project.link', { thread: { id, name: '主线' } });
  const params = { attachId, from: { id, turn, label: '第一轮' }, thread: { id: fork } };
  edit('branch.add', params);
  const branches = read().branches;
  assert.equal(branches.length, 1);
  assert.equal(branches[0].thread.id, fork);
  assert.equal(branches[0].tasks[0].text, '实测');
  assert.equal(branches[0].from.turn, turn);
  assert.throws(() => edit('branch.add', params));
});

test('MCP review proposes a relation and never approves it or discloses raw tables', (t) => {
  const { read, edit, p, home } = fixture(t);
  const branchId = edit('branch.add', { title: '成本', goal: '能否控制成本？' }).changed;
  const sourceId = edit('source.table', {
    branchId,
    name: '实验.tsv',
    table: '\t价格\nA\tPRIVATE_VALUE\n',
  }).changed;
  assert.equal(read().sources[0].table, '\t价格\nA\tPRIVATE_VALUE\n');
  const toId = edit('branch.finish', { branchId, finding: '预计 100 元' }).changed;
  const fromId = edit('finding.add', {
    branchId,
    finding: '新价格为 120 元',
    sourceIds: [sourceId],
  }).changed;
  const actions = [
    ['review_context', {}],
    ['get_project', {}],
    [
      'propose_relation',
      { revision: read().revision, fromId, toId, kind: '覆盖', reason: '价格表更新' },
    ],
  ];
  const input =
    actions
      .map(([name, args], i) =>
        JSON.stringify({
          id: i + 1,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { name, arguments: { id: p.id, ...args } },
        }),
      )
      .join('\n') + '\n';
  const out = spawnSync(process.execPath, ['plugins/coding-branch/mcp.mjs'], {
    input,
    encoding: 'utf8',
    env: { ...process.env, CODINGBRANCH_HOME: home },
  });
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stdout, /PRIVATE_VALUE/);
  const responses = out.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).result);
  assert.ok(responses.every((r) => !r.isError));
  assert.deepEqual(JSON.parse(responses[0].content[0].text).findings[1].citations, ['实验.tsv']);
  assert.equal(read().relations[0].status, 'proposed');
  assert.equal(read().branches[0].currentId, toId);
  edit('relation.review', { edgeId: read().relations[0].id, accept: true });
  assert.throws(() => edit('merge', { ids: [branchId], text: '赶紧上线' }));
});
