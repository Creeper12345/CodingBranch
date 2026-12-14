import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

export function str(x, max = 200, required = false) {
  check(typeof x === 'string' && x.length <= max, '请输入不超过 ' + max + ' 个字符的文字');
  check(!required || x.trim(), '请填写必填内容');
  return x.trim();
}

export function uuid(x) {
  check(
    typeof x === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(x),
    '会话或轮次 ID 无效',
  );
  return x;
}

const project = ({ name, goal }) => ({
  id: randomUUID(),
  name: str(name, 60, true),
  goal: str(goal, 280, true),
  revision: 1,
  created: Date.now(),
  branches: [],
  decisions: [],
  thread: null,
});

function branch(input) {
  const tasks = input.tasks ?? [];
  check(Array.isArray(tasks) && tasks.length <= 50, '每条支线最多 50 个步骤');
  return {
    id: randomUUID(),
    title: str(input.title, 60, true),
    goal: str(input.goal, 280, true),
    state: 'todo',
    tasks: tasks.map((t) => ({ id: randomUUID(), text: str(t, 160, true), done: false })),
    finding: '',
    evidence: '',
    remaining: '',
    thread: null,
    from: null,
    merged: null,
  };
}

function example() {
  const p = project({ name: '智能搜索改版', goal: '新版搜索值得上线吗？' });
  p.demo = true;
  const data = [
    [
      '搜索结果更准了吗？',
      '对比新旧搜索的前五条结果，看看用户能否更快找到答案。',
      'done',
      ['挑出 100 条常见搜索词', '人工标注正确答案', '对比两版的命中率'],
      3,
    ],
    [
      '搜索速度会变慢吗？',
      '模拟高峰期的搜索量，确认用户能不能在一秒内看到结果。',
      'active',
      ['回放日常搜索请求', '模拟高峰期流量', '检查最慢的 5% 请求'],
      1,
    ],
    [
      '每天要多花多少钱？',
      '按每天十万次搜索估算费用，看看能否控制在每天 200 元内。',
      'paused',
      ['统计单次查询成本', '核对供应商报价', '计算每日开销'],
      1,
    ],
  ];
  for (const [title, goal, state, tasks, n] of data) {
    const b = branch({ title, goal, tasks });
    b.state = state;
    b.tasks.forEach((t, i) => {
      t.done = i < n;
    });
    p.branches.push(b);
  }
  Object.assign(p.branches[0], {
    finding: '100 个常见问题里，前五条结果包含答案的从 72 个增加到 86 个。',
    evidence: '示例 · 搜索质量对照表，第 1 至 100 行',
    remaining: '还没测过很少有人搜的词。',
  });
  p.branches[2].remaining = '等待供应商提供批量报价。';
  return p;
}

export function report(p, d) {
  return [
    '# ' + p.name + ' · ' + p.goal,
    '',
    ...d.cards.flatMap((c) => [
      '## ' + c.title,
      '要弄清的问题　' + c.goal,
      '结论　' + c.finding,
      '证据　' + (c.evidence || '未提供'),
      '待解决　' + (c.remaining || '未记录'),
      ...(c.thread ? ['原对话　codex://threads/' + c.thread.id] : []),
      '',
    ]),
    '主线决定　' + d.text,
  ].join('\n');
}

function change(p, a) {
  const b = p.branches.find((x) => x.id === a.branchId);
  switch (a.type) {
    case 'project.edit':
      p.name = str(a.name, 60, true);
      p.goal = str(a.goal, 280, true);
      return;
    case 'project.link':
      check(!p.thread, '主线已关联，刷新后重试', 409);
      p.thread = { id: uuid(a.thread.id), name: str(a.thread.name, 180) };
      return;
    case 'branch.add': {
      const next = a.attachId ? p.branches.find((item) => item.id === a.attachId) : branch(a);
      if (a.attachId) {
        check(
          a.from && next && !next.thread && !next.merged && next.state !== 'done',
          '该支线不能重复关联',
        );
      }
      if (a.from) {
        check(p.thread?.id === uuid(a.from.id), '来源会话不匹配');
        next.from = { id: a.from.id, turn: uuid(a.from.turn), label: str(a.from.label, 160) };
        next.thread = { id: uuid(a.thread.id), name: next.title };
        next.state = 'active';
      }
      if (!a.attachId) p.branches.push(next);
      return next.id;
    }
    case 'merge': {
      check(Array.isArray(a.ids) && a.ids.length, '请选择要汇入的结论');
      const cards = p.branches.filter((x) => a.ids.includes(x.id));
      check(
        cards.length === a.ids.length &&
          cards.every((x) => x.state === 'done' && x.finding && !x.merged),
        '只有已写结论、尚未汇入的支线可以汇入',
      );
      const decision = {
        id: randomUUID(),
        time: Date.now(),
        text: str(a.text, 2000, true),
        cards: structuredClone(cards),
      };
      decision.markdown = report(p, decision);
      p.decisions.unshift(decision);
      for (const x of cards) x.merged = decision.id;
      return decision.id;
    }
  }
  check(b, '找不到这条支线', 404);
  check(!b.merged, '已汇入的支线保留原始记录');
  switch (a.type) {
    case 'branch.edit':
      b.title = str(a.title, 60, true);
      b.goal = str(a.goal, 280, true);
      break;
    case 'branch.status':
      check(['active', 'todo', 'paused'].includes(a.state), '状态不支持，请通过结论卡完成支线');
      b.state = a.state;
      break;
    case 'branch.finish':
      b.finding = str(a.finding, 3000, true);
      b.evidence = str(a.evidence ?? '', 1500);
      b.remaining = str(a.remaining ?? '', 1500);
      b.state = 'done';
      break;
    case 'task.add':
      check(b.tasks.length < 50, '步骤数量已达上限');
      b.tasks.push({ id: randomUUID(), text: str(a.text, 160, true), done: false });
      break;
    case 'task.edit': {
      const t = b.tasks.find((x) => x.id === a.taskId);
      check(t, '找不到这一步');
      if (a.text !== undefined) t.text = str(a.text, 160, true);
      if (a.done !== undefined) {
        check(typeof a.done === 'boolean', '进度无效');
        t.done = a.done;
        if (b.state === 'todo' && t.done) b.state = 'active';
      }
      break;
    }
    case 'task.remove':
      b.tasks = b.tasks.filter((t) => t.id !== a.taskId);
      break;
    default:
      check(false, '未知操作');
  }
}

export function openStore(dir = process.env.CODINGBRANCH_HOME || join(homedir(), '.codingbranch')) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'projects.sqlite'));
  db.exec(
    'PRAGMA busy_timeout=4000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, doc TEXT NOT NULL)',
  );
  const insert = db.prepare('INSERT INTO projects VALUES (?,?)');
  const get = db.prepare('SELECT doc FROM projects WHERE id=?');
  function read(id) {
    const row = get.get(uuid(id));
    check(row, '项目不存在', 404);
    return JSON.parse(row.doc);
  }
  function transact(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  transact(() => {
    if (!db.prepare('SELECT 1 FROM projects LIMIT 1').get()) {
      const p = example();
      insert.run(p.id, JSON.stringify(p));
    }
  });
  return {
    list: () =>
      db
        .prepare('SELECT doc FROM projects ORDER BY rowid DESC')
        .all()
        .map((r) => {
          const { id, name, revision, demo } = JSON.parse(r.doc);
          return { id, name, revision, demo };
        }),
    read,
    create(input) {
      const p = project(input);
      insert.run(p.id, JSON.stringify(p));
      return p;
    },
    edit(id, revision, a) {
      return transact(() => {
        const p = read(id);
        check(p.revision === revision, '项目已被更新，请刷新后重试', 409);
        const changed = change(p, a);
        p.revision++;
        db.prepare('UPDATE projects SET doc=? WHERE id=?').run(JSON.stringify(p), id);
        return { project: p, changed };
      });
    },
    close: () => db.close(),
  };
}
