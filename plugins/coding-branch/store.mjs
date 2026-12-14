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
  findings: [],
  sources: [],
  relations: [],
});

function branch(input) {
  const tasks = input.tasks ?? [];
  check(Array.isArray(tasks) && tasks.length <= 50, '每条支线最多 50 个步骤');
  return {
    id: randomUUID(),
    parentId: input.parentId || null,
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
  return addDemoEvidence(normalize(p));
}

// Old boards keep stable IDs even before their first write with this release.
function normalize(p) {
  p.sources ??= [];
  p.relations ??= [];
  p.findings ??= [];
  for (const b of p.branches) {
    b.parentId ??= null;
    if (b.finding && !b.currentId) {
      b.currentId = b.id;
      p.findings.push({
        id: b.id,
        branchId: b.id,
        question: b.title,
        answer: b.finding,
        evidence: b.evidence,
        remaining: b.remaining,
        sourceIds: [],
        taskIds: [],
        time: p.created,
      });
    }
  }
  return p;
}

function addDemoEvidence(p) {
  const [quality, speed, cost] = p.branches;
  const basis = [
    '核对了去重后的 100 条样本。',
    '逐条确认了前五条结果中是否出现答案。',
    '按去重后的查询数重算了两版命中率。',
  ];
  quality.tasks.forEach((task, i) => {
    task.basis = basis[i];
  });
  speed.tasks[0].basis = '查看日常流量的回放结果，95% 的请求在 710 毫秒内返回。';
  cost.tasks[0].basis = '按上周账单核对了每次查询的平均用量。';
  const demo = (b, prompt, output) => {
    const id = randomUUID();
    p.sources.push({ id, branchId: b.id, prompt, demo: true, output });
    return id;
  };
  const initial = demo(
    quality,
    '上次的命中率是多少？',
    '首轮抽查得到 88%。这批记录还没有去掉重复查询。',
  );
  const sample = demo(
    quality,
    '去重后重新抽取 100 条请求，比较前五条的命中率。',
    '去重后，新版有 86 个问题命中，旧版有 72 个。\n\n| 版本 | 查询数 | 命中 | 命中率 |\n| --- | ---: | ---: | ---: |\n| 旧版 | 100 | 72 | 72% |\n| 新版 | 100 | 86 | 86% |',
  );
  const scope = demo(
    quality,
    '这些结果适用于生僻词吗？',
    '不适用。这一百条来自常见词，生僻词需要另外抽样。',
  );
  const load = demo(
    speed,
    '日常流量下需要等多久？',
    '日常流量下 95% 的请求在一秒内返回。\n\n| 请求类型 | 中位数 | P95 |\n|---|---|---|\n| 搜索 | 240 ms | 710 ms |\n\n还需测高峰期。',
  );
  const first = {
    id: randomUUID(),
    branchId: quality.id,
    question: '首轮抽查的命中率是多少？',
    answer: '首轮估算新版能命中 88% 的问题。',
    sourceIds: [initial],
    taskIds: [quality.tasks[2].id],
    time: p.created,
    evidence: '',
    remaining: '',
  };
  const now = p.findings[0];
  now.sourceIds = [sample, scope];
  now.taskIds = quality.tasks.map((t) => t.id);
  p.findings.unshift(first);
  p.findings.push({
    id: randomUUID(),
    branchId: speed.id,
    question: '日常访问够快吗？',
    answer: '日常流量下 P95 为 710 毫秒，高峰期还需验证。',
    sourceIds: [load],
    taskIds: [speed.tasks[0].id],
    time: p.created,
    evidence: '',
    remaining: '',
  });
  p.relations.push({
    id: randomUUID(),
    from: now.id,
    to: first.id,
    kind: '纠正',
    reason: '首轮有重复查询。重新抽样后，命中率从 88% 修正为 86%。',
    status: 'confirmed',
    time: p.created,
  });
  return p;
}

export const relationKinds = ['覆盖', '纠正', '冲突', '包含', '补充', '支持'];
const replacing = ['纠正', '覆盖'];
function validateEdge(p, r) {
  check(
    r.from !== r.to && [r.from, r.to].every((id) => p.findings.some((f) => f.id === id)),
    '请选择两条不同的结论',
  );
  check(relationKinds.includes(r.kind), '未知关系');
  check(
    !p.relations.some(
      (x) =>
        x.id !== r.id &&
        x.kind === r.kind &&
        ((x.from === r.from && x.to === r.to) ||
          (r.kind === '冲突' && x.to === r.from && x.from === r.to)),
    ),
    '关系已存在',
  );
  const kinds = r.kind === '包含' ? ['包含'] : replacing;
  if (!kinds.includes(r.kind)) return;
  const visited = new Set([r.to]);
  for (const id of visited) {
    for (const x of p.relations)
      if (x.status === 'confirmed' && x.from === id && kinds.includes(x.kind)) visited.add(x.to);
  }
  check(!visited.has(r.from), '这个方向会形成循环，请检查关系');
}
function ids(values, items) {
  const list = values ?? [];
  check(
    Array.isArray(list) &&
      new Set(list).size === list.length &&
      list.every((id) => items.some((t) => t.id === id)),
    '请检查引用的来源或步骤',
  );
  return list;
}
function addFinding(p, b, a) {
  const f = {
    id: randomUUID(),
    branchId: b.id,
    question: str(a.question ?? b.title, 280, true),
    answer: str(a.finding, 3000, true),
    evidence: str(a.evidence ?? '', 1500),
    remaining: str(a.remaining ?? '', 1500),
    sourceIds: ids(a.sourceIds, p.sources),
    taskIds: ids(a.taskIds, b.tasks),
    time: Date.now(),
  };
  p.findings.push(f);
  if (a.type === 'branch.finish') {
    b.currentId = f.id;
    b.finding = f.answer;
    b.evidence = f.evidence;
    b.remaining = f.remaining;
    b.state = 'done';
  } else if (b.state === 'todo') b.state = 'active';
  return f.id;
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
      ...(c.refs || []).map(
        (s) =>
          '来源　' +
          s.prompt +
          (s.threadId
            ? ' · codex://threads/' + s.threadId + ' · ' + s.turnId
            : s.demo
              ? ' · 示例'
              : ' · 本地表格'),
      ),
      ...(c.links || []).map((r) => '相关结论　' + r.description + ' · ' + r.reason),
      ...(c.thread ? ['原对话　codex://threads/' + c.thread.id] : []),
      '',
    ]),
    '主线决定　' + d.text,
  ].join('\n');
}

function change(p, a) {
  const b = p.branches.find((x) => x.id === a.branchId);
  switch (a.type) {
    case 'branch.link':
      check(b && !b.thread && !b.merged, '该支线无法关联');
      b.thread = { id: uuid(a.thread.id), name: str(a.thread.name, 180) };
      return b.id;
    case 'source.table': {
      check(!a.branchId || b, '找不到支线');
      const id = randomUUID();
      const prompt = str(a.name, 200, true);
      check(/\.(csv|tsv)$/i.test(prompt), '仅支持 CSV 或 TSV');
      str(a.table, 60000, true);
      check(Buffer.byteLength(a.table, 'utf8') <= 60000, '请选择不超过 60 KB 的表格');
      p.sources.push({ id, prompt, branchId: b?.id ?? null, table: a.table, time: Date.now() });
      return id;
    }
    case 'source.remove': {
      check(!p.findings.some((f) => f.sourceIds.includes(a.sourceId)), '已有结论引用这个来源');
      p.sources = p.sources.filter((x) => x.id !== a.sourceId);
      return;
    }
    case 'source.pin': {
      const threadId = uuid(a.threadId),
        turnId = uuid(a.turnId);
      check((a.citedName && !a.branchId) || (b || p).thread?.id === threadId, '来源对话未关联');
      const prior = p.sources.find((s) => s.threadId === threadId && s.turnId === turnId);
      if (prior) return prior.id;
      const ref = {
        id: randomUUID(),
        branchId: b?.id ?? null,
        threadId,
        turnId,
        prompt: str(a.prompt, 300, true),
        time: Date.now(),
      };
      if (a.citedName) ref.citedName = str(a.citedName, 180, true);
      p.sources.push(ref);
      return ref.id;
    }
    case 'relation.add': {
      const edge = {
        id: randomUUID(),
        from: a.fromId,
        to: a.toId,
        kind: a.kind,
        reason: str(a.reason, 800, true),
        status: a.proposed ? 'proposed' : 'confirmed',
        time: Date.now(),
      };
      validateEdge(p, edge);
      p.relations.push(edge);
      return edge.id;
    }
    case 'relation.review': {
      const r = p.relations.find((x) => x.id === a.edgeId);
      check(r && typeof a.accept === 'boolean', '找不到这条关系');
      if (a.accept) {
        validateEdge(p, r);
        r.status = 'confirmed';
      } else p.relations = p.relations.filter((x) => x.id !== r.id);
      return;
    }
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
      const parent = next?.parentId ? p.branches.find((x) => x.id === next.parentId) : p;
      check(parent, '找不到上级支线');
      if (a.attachId) {
        check(
          a.from && next && !next.thread && !next.merged && next.state !== 'done',
          '该支线不能重复关联',
        );
      }
      if (a.from) {
        check(parent.thread?.id === uuid(a.from.id), '来源会话不匹配');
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
      const superseded = p.relations.filter(
        (x) => x.status === 'confirmed' && replacing.includes(x.kind),
      );
      check(
        !cards.some((c) => superseded.some((r) => r.to === c.currentId)),
        '存在已被纠正或覆盖的结论，请先核对再汇入',
      );
      const decision = {
        id: randomUUID(),
        time: Date.now(),
        text: str(a.text, 2000, true),
        cards: cards.map((c) => {
          const f = p.findings.find((x) => x.id === c.currentId);
          const refs = p.sources
            .filter((x) => f.sourceIds.includes(x.id))
            .map(({ output, table, ...s }) => ({ ...s, localTable: !!table }));
          const links = p.relations
            .filter((r) => r.status === 'confirmed' && [r.from, r.to].includes(f.id))
            .map((r) => ({
              description:
                p.findings.find((x) => x.id === r.from).answer +
                ' ' +
                r.kind +
                ' ' +
                p.findings.find((x) => x.id === r.to).answer,
              reason: r.reason,
            }));
          return { ...structuredClone(c), refs, links };
        }),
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
    case 'finding.add':
    case 'branch.finish':
      return addFinding(p, b, a);
    case 'task.add':
      check(b.tasks.length < 50, '步骤数量已达上限');
      b.tasks.push({ id: randomUUID(), text: str(a.text, 160, true), done: false });
      break;
    case 'task.edit': {
      const t = b.tasks.find((x) => x.id === a.taskId);
      check(t, '找不到这一步');
      if (a.text !== undefined && a.text !== t.text) {
        check(
          !t.done && !p.findings.some((f) => f.taskIds.includes(t.id)),
          '已核对或被引用的步骤不能改写',
        );
        t.text = str(a.text, 160, true);
      }
      if (a.done !== undefined) {
        check(typeof a.done === 'boolean', '进度无效');
        const basis = a.done ? str(a.basis ?? '', 600, true) : '';
        (t.history ??= []).push({ time: Date.now(), done: a.done, basis });
        t.basis = basis;
        t.done = a.done;
        if (b.state === 'todo' && t.done) b.state = 'active';
      }
      break;
    }
    case 'task.remove':
      check(!p.findings.some((f) => f.taskIds.includes(a.taskId)), '有结论引用此步骤，无法删除');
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
    return normalize(JSON.parse(row.doc));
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
    sample() {
      const p = example();
      p.name += ' · 证据示例';
      insert.run(p.id, JSON.stringify(p));
      return p;
    },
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
