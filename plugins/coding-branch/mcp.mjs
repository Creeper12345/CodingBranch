import { createInterface } from 'node:readline';
import { openStore, check } from './store.mjs';

const db = openStore();
const text = { type: 'string' },
  strings = { type: 'array', items: text };
const tools = [],
  handlers = new Map();
function tool(name, description, properties, required, handler, readOnlyHint = false) {
  tools.push({
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint, openWorldHint: false },
  });
  handlers.set(name, handler);
}
tool('list_projects', '列出本机项目及版本', {}, [], () => db.list(), true);
tool('get_project', '读取问题、步骤、结论和决策', { id: text }, ['id'], (a) => db.read(a.id), true);
tool('create_project', '新建项目，goal 为主线问题', { name: text, goal: text }, ['name', 'goal'], (a) =>
  db.create(a),
);
function write(name, desc, props, required, build) {
  tool(
    name,
    desc,
    { id: text, revision: { type: 'integer' }, ...props },
    ['id', 'revision', ...required],
    (a) => {
      const { changed, project } = db.edit(a.id, a.revision, build(a));
      return { id: project.id, revision: project.revision, changed: changed || a.branchId };
    },
  );
}
write(
  'add_branch',
  '记录一条本地支线，不创建 Codex 对话',
  { title: text, goal: text, tasks: strings },
  ['title', 'goal'],
  (a) => ({ type: 'branch.add', title: a.title, goal: a.goal, tasks: a.tasks }),
);
write(
  'set_state',
  '挂起或继续已有支线',
  { branchId: text, state: { type: 'string', enum: ['todo', 'active', 'paused'] } },
  ['branchId', 'state'],
  (a) => ({ type: 'branch.status', branchId: a.branchId, state: a.state }),
);
write(
  'update_task',
  '提供 taskId 更新步骤，省略 taskId 并提供 text 添加步骤',
  { branchId: text, taskId: text, text, done: { type: 'boolean' } },
  ['branchId'],
  (a) => ({
    type: a.taskId ? 'task.edit' : 'task.add',
    branchId: a.branchId,
    taskId: a.taskId,
    text: a.text,
    done: a.done,
  }),
);
write(
  'finish_branch',
  '记录结论、证据和未解决的问题',
  { branchId: text, finding: text, evidence: text, remaining: text },
  ['branchId', 'finding'],
  (a) => ({
    type: 'branch.finish',
    branchId: a.branchId,
    finding: a.finding,
    evidence: a.evidence,
    remaining: a.remaining,
  }),
);
write(
  'merge_branches',
  '将已完成的多条支线锁定并汇入本地主线，不发送消息',
  { ids: strings, text },
  ['ids', 'text'],
  (a) => ({ type: 'merge', ids: a.ids, text: a.text }),
);

function dispatch({ method, params }) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(
          params?.protocolVersion,
        )
          ? params.protocolVersion
          : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'codingbranch', version: '0.1.0' },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools };
    case 'tools/call': {
      try {
        const fn = handlers.get(params.name);
        check(fn, '未知工具');
        const result = fn(params.arguments || {});
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: err.message }] };
      }
    }
    default:
      throw Error('Method not found');
  }
}
const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  let msg;
  try {
    msg = JSON.parse(line);
    if (msg.id === undefined) continue;
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: dispatch(msg) }));
  } catch (err) {
    console.log(
      JSON.stringify({
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: msg ? -32601 : -32700, message: err.message },
      }),
    );
  }
}
db.close();
