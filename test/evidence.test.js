import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../plugins/coding-branch/store.mjs';
import { parseGrid, renderOutput } from '../public/output.js';
import { visibleItem } from '../src/codex.js';

function sample(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cb-'));
  const db = openStore(dir);
  t.after(() => {
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const p = db.create({ name: '新项目', goal: '能上线吗？' });
  const get = () => db.read(p.id);
  const edit = (type, args) => db.edit(p.id, get().revision, { type, ...args }).changed;
  const branchId = edit('branch.add', {
    title: '问题',
    goal: '检查结果',
    tasks: ['核实原始数据', '检查计算'],
  });
  return { get, edit, branchId, dir };
}

test('old board findings get stable identifiers without mutating old records', (t) => {
  const { dir, get } = sample(t);
  const p = get();
  delete p.findings;
  delete p.relations;
  delete p.sources;
  const b = p.branches[0];
  delete b.parentId;
  b.state = 'done';
  b.finding = '初版记录';
  const db = new DatabaseSync(join(dir, 'projects.sqlite'));
  db.prepare('UPDATE projects SET doc=? WHERE id=?').run(JSON.stringify(p), p.id);
  assert.equal(get().findings[0].id, get().findings[0].id);
  assert.equal(get().findings[0].answer, '初版记录');
  assert.equal(db.prepare('select doc from projects where id=?').get(p.id).doc, JSON.stringify(p));
  db.close();
});
test('nested forks reference their immediate parent, including linked conversations', (t) => {
  const { get, edit, branchId } = sample(t);
  const thread = { id: randomUUID(), name: '第一条支线' };
  edit('branch.link', { branchId, thread });
  const a = {
    parentId: branchId,
    title: '追问',
    goal: '比较结果',
    from: { id: thread.id, label: '上级', turn: randomUUID() },
    thread: { id: randomUUID() },
  };
  const child = edit('branch.add', a);
  edit('branch.add', { parentId: child, title: '再次追问', goal: '复现' });
  assert.deepEqual(
    get().branches.map((x) => x.parentId),
    [null, branchId, child],
  );
  assert.throws(() => edit('branch.add', { ...a, parentId: randomUUID() }));
  assert.throws(() => edit('branch.add', { ...a, from: { ...a.from, id: randomUUID() } }));
});
test('one finding can cite two turns and multiple steps without checking them', (t) => {
  const { get, edit, branchId } = sample(t);
  const thread = { id: randomUUID(), name: '实验' };
  edit('branch.link', { branchId, thread });
  const taskIds = get().branches[0].tasks.map((t) => t.id);
  const sourceIds = ['早期', '最新'].map((prompt) =>
    edit('source.pin', { branchId, threadId: thread.id, turnId: randomUUID(), prompt }),
  );
  const finding = { branchId, taskIds, sourceIds, finding: '条目去重后有 86 条' };
  edit('finding.add', finding);
  edit('finding.add', { ...finding, finding: '误差仍然需要复核' });
  assert.deepEqual(
    get().findings.map((x) => x.sourceIds),
    [sourceIds, sourceIds],
  );
  assert.ok(get().branches[0].tasks.every((t) => !t.done));
  assert.throws(() => edit('task.edit', { branchId, taskId: taskIds[0], done: true }));
  assert.throws(() => edit('task.remove', { branchId, taskId: taskIds[1] }));
  assert.throws(() => edit('source.remove', { sourceId: sourceIds[0] }));
  const task = { branchId, taskId: taskIds[0] };
  edit('task.edit', { ...task, done: true, basis: '复核原始数据表' });
  edit('task.edit', { ...task, done: false });
  assert.equal(get().branches[0].tasks[0].history.length, 2);
  assert.equal(get().branches[0].tasks[0].done, false);
});
test('suggested corrections need confirmation, preserve history and prevent stale merges', (t) => {
  const { get, edit, branchId } = sample(t);
  const toId = edit('branch.finish', { branchId, finding: '命中率 88%' });
  const fromId = edit('finding.add', { branchId, finding: '实际命中率 86%' });
  const r = { fromId, toId, kind: '纠正', reason: '重复查询已去除' };
  const edgeId = edit('relation.add', { ...r, proposed: true });
  assert.equal(get().relations[0].status, 'proposed');
  edit('relation.review', { edgeId, accept: true });
  assert.throws(() => edit('relation.add', { ...r, fromId: toId, toId: fromId, kind: '覆盖' }));
  assert.throws(() => edit('merge', { ids: [branchId], text: '旧记录不能直接汇入' }));
  assert.equal(get().findings.length, 2);
  edit('relation.review', { edgeId, accept: false });
  assert.equal(get().relations.length, 0);
  assert.throws(() => edit('relation.add', { ...r, toId: fromId }));
  edit('relation.add', { ...r, kind: '冲突' });
  assert.throws(() => edit('relation.add', { ...r, kind: '冲突', toId: fromId, fromId: toId }));
});
test('CSV, Markdown and Codex output render escaped data, with no raw HTML or private reasoning', () => {
  assert.deepEqual(parseGrid('a,b\r\n"p,q","a""b"\n'), [
    ['a', 'b'],
    ['p,q', 'a"b'],
  ]);
  const html = renderOutput('| name | result |\n|---|---|\n| <img src=x> | 87% |');
  assert.match(html, /<table>/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
  assert.match(renderOutput('a\tb\n1\t2'), /<td>2<\/td>/);
  const text = 'a'.repeat(1400);
  assert.equal(visibleItem({ type: 'agentMessage', text }).body.length, 1400);
  assert.equal(visibleItem({ type: 'commandExecution', aggregatedOutput: text }).body, text);
  assert.equal(visibleItem({ type: 'reasoning', text }), null);
});
