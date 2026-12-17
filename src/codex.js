import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { check, str, uuid } from '../plugins/coding-branch/store.mjs';

const executable = process.env.CODEX_BIN || 'codex';
export function version() {
  try {
    return execFileSync(executable, ['--version'], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

// Use a short-lived client. Never resume or write to the user's main thread.
export async function withServer(action) {
  const child = spawn(executable, ['app-server', '--stdio'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let seq = 0,
    failure;
  function abort(err) {
    failure = err;
    for (const waiter of pending.values()) waiter.reject(err);
    pending.clear();
  }
  const fail = () => abort(new Error('Codex 未启动或已退出，请检查本地 CLI 及登录状态'));
  child.on('error', fail);
  child.on('exit', fail);
  child.stdin.on('error', fail);
  const send = (data) => child.stdin.write(JSON.stringify(data) + '\n');
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.method && msg.id != null) {
      send({ id: msg.id, error: { code: -32601, message: 'Interactive requests not supported' } });
      return;
    }
    const call = pending.get(msg.id);
    if (!call) return;
    pending.delete(msg.id);
    if (msg.error) call.reject(new Error(String(msg.error.message).slice(0, 360)));
    else call.resolve(msg.result);
  });
  function rpc(method, params) {
    if (failure) return Promise.reject(failure);
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Codex 响应超时，请先检查历史记录再重试'));
      }, 30000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      send({ id, method, params });
    });
  }
  try {
    await rpc('initialize', {
      clientInfo: { name: 'codingbranch', title: 'CodingBranch', version: '0.3.0' },
    });
    send({ method: 'initialized' });
    return await action(rpc);
  } finally {
    child.stdin.end();
    if (child.exitCode == null) {
      const timer = setTimeout(() => child.kill('SIGTERM'), 3000);
      timer.unref();
      child.once('exit', () => clearTimeout(timer));
    }
  }
}

function threadInfo(t) {
  return {
    id: uuid(t.id),
    name: (t.name || t.preview || '未命名对话').slice(0, 180),
    cwd: t.cwd,
    source: typeof t.source === 'string' ? t.source : 'other',
    updated: t.updatedAt,
  };
}
function cursor(c) {
  return c ? str(c, 4000) : null;
}
async function accountThread(rpc, id) {
  const page = await rpc('thread/list', {
    currentAccountOnly: true,
    includedThreadIds: [uuid(id)],
    sourceKinds: ['cli', 'vscode', 'appServer', 'exec'],
    limit: 1,
  });
  check(page.data?.[0]?.id === id, '未找到当前账号下的未归档会话', 404);
  return threadInfo(page.data[0]);
}
function turnInfo(t) {
  const user = t.items?.find((it) => it.type === 'userMessage');
  const reply = t.items?.filter((it) => it.type === 'agentMessage').at(-1);
  return {
    id: t.id,
    status: t.status,
    time: t.startedAt,
    prompt: (
      user?.content
        ?.filter((i) => i.type === 'text')
        .map((i) => i.text)
        .join(' ') || '未提供文字'
    ).slice(0, 300),
    reply: reply?.text?.slice(0, 500) || '',
  };
}
// Only return visible messages and results. Omit internal reasoning, tool arguments and binary blobs.
export function visibleItem(item) {
  const texts = (parts) =>
    Array.isArray(parts)
      ? parts
          .filter((x) => ['text', 'input_text', 'output_text'].includes(x.type))
          .map((x) => x.text)
          .join('\n')
      : typeof parts === 'string'
        ? parts
        : '';
  switch (item.type) {
    case 'userMessage':
      return { kind: 'user', title: '你', body: texts(item.content) };
    case 'agentMessage':
      return {
        kind: 'answer',
        title: item.phase === 'commentary' ? 'Codex · 进展' : 'Codex',
        body: item.text,
      };
    case 'commandExecution':
      return {
        kind: 'command',
        title: '命令输出 · ' + (item.exitCode != null ? '退出码 ' + item.exitCode : item.status),
        body: item.aggregatedOutput || '没有记录输出',
        command: item.command,
      };
    case 'fileChange':
      return { kind: 'files', title: '文件变更', body: item.changes.map((x) => x.path).join('\n') };
    case 'mcpToolCall':
      return {
        kind: 'tool',
        title: item.tool,
        body:
          texts(item.result?.content) ||
          JSON.stringify(item.result?.structuredContent ?? item.error ?? '', null, 2),
      };
    case 'dynamicToolCall':
      return { kind: 'tool', title: item.tool, body: texts(item.contentItems) };
    case 'functionCallOutput':
      return { kind: 'tool', title: item.name || '工具结果', body: texts(item.output) };
    default:
      return null;
  }
}

export async function codexAction(store, a) {
  return withServer(async (rpc) => {
    if (a.type === 'threads') {
      const { data, nextCursor } = await rpc('thread/list', {
        currentAccountOnly: true,
        limit: 24,
        sourceKinds: ['cli', 'vscode', 'exec', 'appServer'],
        sortKey: 'updated_at',
        cursor: cursor(a.cursor),
        searchTerm: str(a.query ?? '', 120) || null,
      });
      return { rows: data.map(threadInfo), nextCursor };
    }
    const p = store.read(a.id);
    if (a.type === 'link') {
      const thread = await accountThread(rpc, a.threadId);
      return store.edit(p.id, a.revision, {
        type: a.branchId ? 'branch.link' : 'project.link',
        branchId: a.branchId,
        thread,
      });
    }
    // Look up a specific citation without replacing a branch's fork origin.
    const bound = a.branchId ? p.branches.find((x) => x.id === a.branchId)?.thread : p.thread;
    const citation = a.citedThreadId && ['turns', 'items', 'pin'].includes(a.type);
    check(citation || bound, '请先关联 Codex 对话');
    const thread = await accountThread(rpc, citation ? a.citedThreadId : bound.id);
    if (a.type === 'items' || a.type === 'pin') {
      const turnId = uuid(a.turn);
      const { data, nextCursor } = await rpc('thread/items/list', {
        threadId: thread.id,
        turnId,
        sortDirection: 'asc',
        limit: 40,
        cursor: a.type === 'items' ? cursor(a.cursor) : null,
      });
      check(data.length && data.every((row) => row.turnId === turnId), '该轮对话内容不可用，请检查来源');
      const items = data.map((row) => visibleItem(row.item)).filter((x) => x && x.body);
      if (a.type === 'pin') {
        return store.edit(p.id, a.revision, {
          type: 'source.pin',
          branchId: citation ? null : a.branchId,
          threadId: thread.id,
          turnId,
          citedName: citation ? thread.name : null,
          prompt: (items.find((it) => it.kind === 'user')?.body?.trim() || 'Codex 对话').slice(0, 300),
        });
      }
      return { items, nextCursor };
    }
    if (a.type === 'turns') {
      const { data, nextCursor } = await rpc('thread/turns/list', {
        threadId: thread.id,
        itemsView: 'full',
        limit: 12,
        cursor: cursor(a.cursor),
      });
      return { rows: data.map(turnInfo), nextCursor };
    }
    check(a.type === 'fork', '不能执行该操作');
    check(a.revision === p.revision, '项目已更新，请刷新后重试', 409);
    const existing = a.attachId ? p.branches.find((b) => b.id === uuid(a.attachId)) : null;
    check(
      !a.attachId ||
        (existing &&
          (existing.parentId ?? null) === (a.branchId ?? null) &&
          !existing.thread &&
          !existing.merged &&
          existing.state !== 'done'),
      '该支线不能重复关联',
    );
    const title = str(existing?.title ?? a.title, 60, true),
      goal = str(existing?.goal ?? a.goal, 280, true);
    const page = await rpc('thread/turns/list', {
      threadId: thread.id,
      itemsView: 'full',
      limit: 12,
      cursor: cursor(a.cursor),
    });
    const anchor = page.data.find((t) => t.id === uuid(a.turn));
    check(anchor?.status === 'completed', '该轮次尚未完成或列表已变化，请重新选择');
    const result = await rpc('thread/fork', {
      threadId: thread.id,
      lastTurnId: a.turn,
      excludeTurns: true,
    });
    const child = uuid(result.thread.id);
    check(child !== thread.id, '未创建独立分支');
    try {
      await rpc('thread/name/set', { threadId: child, name: title }).catch(() => {});
      const from = { id: thread.id, turn: a.turn, label: turnInfo(anchor).prompt.slice(0, 160) };
      // Preserve simultaneous edits while attaching this newly created thread.
      const latest = store.read(p.id);
      return store.edit(p.id, latest.revision, {
        type: 'branch.add',
        title,
        goal,
        thread: { id: child },
        from,
        attachId: a.attachId,
        parentId: a.branchId ?? null,
      });
    } catch (e) {
      throw new Error('Codex 已创建 ' + child + '，关联失败，请保留此 ID。' + e.message);
    } finally {
      await rpc('thread/unsubscribe', { threadId: child }).catch(() => {});
    }
  });
}
