import icons from './icons.js';

const $ = (q) => document.querySelector(q);
const root = $('#app'),
  modal = $('#modal');
let p,
  projects = [],
  cli,
  page = 'map',
  zoom = 1,
  compact = false,
  showNav = false;
let active = null,
  picker = null,
  busy = false,
  timer,
  attachId,
  draft;
const states = { todo: '待开始', active: '进行中', paused: '已挂起', done: '已完成' };
const e = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const ico = (name, n = 17) =>
  `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const btn = (a, i, s = '', cls = '', id = '', title = '') =>
  `<button type="button" class="${cls}" data-act="${a}" data-id="${e(id)}" ${title ? `title="${e(title)}" aria-label="${e(title)}"` : ''}>${i ? ico(i) : ''}${e(s)}</button>`;
const mini = (a, i, title, id) => btn(a, i, '', 'mini', id, title);
const date = (v) =>
  new Date(v).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const badge = (b) =>
  `<span class="pill ${b.state}"><i></i>${b.merged ? '已汇入' : states[b.state]}</span>`;
const find = (id) => p.branches.find((b) => b.id === id);
const unresolved = () => p.branches.filter((b) => b.state !== 'done');
const finished = () => p.branches.filter((b) => b.state === 'done');
const ready = () => finished().filter((b) => !b.merged);
const link = (t) =>
  `<a class="button" href="codex://threads/${e(t.id)}">${ico('ArrowUpRight')}在 Codex 中打开</a>`;
function tell(msg) {
  clearTimeout(timer);
  const node = $('#toast');
  node.textContent = msg;
  node.classList.add('show');
  timer = setTimeout(() => node.classList.remove('show'), 3800);
}
async function api(type, args = {}) {
  const r = await fetch('/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CodingBranch': '1' },
    body: JSON.stringify({ id: p?.id, revision: p?.revision, type, ...args }),
  });
  const out = await r.json();
  if (!r.ok) throw Error(out.error);
  return out;
}
async function load(id) {
  ({ projects, cli } = await api('list'));
  const which = projects.find((x) => x.id === id) || projects[0];
  p = await api('get', { id: which.id });
  localStorage.setItem('project', p.id);
  render();
}
async function save(type, data = {}) {
  const r = await api(type, data);
  p = r.project;
  const proj = projects.find((x) => x.id === p.id);
  Object.assign(proj, { revision: p.revision, name: p.name });
  render();
  return r.changed;
}
function menu(a, i, s, n) {
  return `<button class="nav ${a === page ? 'sel' : ''}" data-act="${a}">${ico(i, 18)}${s}${n == null ? '' : `<span class="count">${n}</span>`}</button>`;
}
function render() {
  const old = $('.scroller'),
    x = old?.scrollLeft || 0,
    y = old?.scrollTop || 0;
  root.className = (compact ? 'compact ' : '') + (showNav ? 'openNav' : '');
  root.innerHTML = `<aside>
    <div class="brand"><img src="/mark.svg" width="31" alt="">CodingBranch</div>
    <button class="chooser" data-act="projects">${ico('FolderOpen', 18)}<strong>${e(p.name)}</strong>${ico('ChevronsUpDown', 15)}</button>
    <nav>${menu('map', 'Network', '项目图')}${menu('pending', 'Inbox', '待解决', unresolved().length)}${menu('results', 'BookOpen', '结论库', finished().length)}</nav>
    <div class="sideTitle">项目支线 ${mini('add', 'Plus', '新建支线')}</div>
    <div class="sideList">${p.branches.map((b) => `<button class="sideNode" data-act="detail" data-id="${b.id}"><span class="symbol ${b.state}">${ico({ active: 'CircleDot', paused: 'CirclePause', todo: 'CircleDashed', done: 'CircleCheck' }[b.state], 16)}</span><span>${e(b.title)}</span></button>`).join('') || btn('add', 'Plus', '记录第一个问题', 'nav')}</div>
    <div class="asideFoot">${btn('help', 'CircleHelp', '使用帮助', 'nav')}
      <button data-act="codex" class="connection"><span class="terminal">${ico('Terminal', 19)}</span><span>Codex<span class="sub"><i class="light ${cli ? 'ok' : ''}"></i>${!cli ? '未检测到 CLI' : p.thread ? '主线已关联' : '本机可用'}</span></span>${ico('ChevronRight', 15)}</button>
    </div>
  </aside>
  <div class="veil" data-act="nav"></div>
  <main>
    <header>${mini('nav', 'PanelLeft', '切换侧栏')}<span class="sep"></span>
      <button class="crumb" data-act="projects">${e(p.name)}</button>${p.demo ? '<span class="demo">示例</span>' : ''}
      <span class="here">${ico('ChevronRight', 14)}${{ map: '项目图', pending: '待解决', results: '结论库' }[page]}</span>
      <div class="push"></div>${btn('export', 'Download', '导出', 'export')}
      ${btn('add', 'Plus', '新建支线', 'primary')}
    </header>
    ${page === 'map' ? mapView() : listView()}
  </main>`;
  const area = $('.scroller');
  if (area) {
    area.scrollLeft = x;
    area.scrollTop = y;
  }
  adjust();
}
function steps(b) {
  return b.tasks
    .map(
      (t) => `<label class="task ${t.done ? 'checked' : ''}">
    <input type="checkbox" data-task="${t.id}" data-branch="${b.id}" ${t.done ? 'checked' : ''} ${b.merged ? 'disabled' : ''}>
    <span class="box">${ico('Check', 12)}</span><span>${e(t.text)}</span></label>`,
    )
    .join('');
}
function branchNode(b, i) {
  const done = b.tasks.filter((t) => t.done).length;
  return `<article class="branch ${b.state}">
    <button class="nodeHead" data-act="detail" data-id="${b.id}">
      <div class="nodeMeta"><span class="bid">${ico('GitBranch', 15)}支线 ${String(i + 1).padStart(2, '0')}</span>${badge(b)}</div>
      <h3>${e(b.title)}</h3><p>${e(b.goal)}</p>
    </button>
    <div class="checks">${steps(b) || btn('detail', 'Plus', '添加步骤', 'emptyTask', b.id)}</div>
    <button class="nodeFoot" data-act="detail" data-id="${b.id}">
      ${b.state === 'done' ? ico('FileCheck2', 15) + '查看结论' : b.thread ? ico('MessagesSquare', 15) + '已关联对话' : ico('ListChecks', 16) + done + ' / ' + b.tasks.length + ' 步'}
      <span class="push"></span>${ico('ArrowRight', 16)}
    </button>
  </article>`;
}
function mapView() {
  const n = p.branches.length,
    count = ready().length;
  return `<div class="stage">
    <div class="scroller">
      <div class="board" style="--zoom:${zoom}">
        <button class="mainNode" data-act="main">
          <span class="rootTag">${ico('GitFork', 16)} 主线问题</span>
          <strong>${e(p.goal)}</strong>
          <svg class="art" viewBox="0 0 150 100" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M172 83H125C96 83 102 18 70 18H34M165 51H90C55 51 74 88 39 88H9M164 15H121C93 15 102 68 75 68H51"/>
            <circle cx="34" cy="18" r="4"/><circle cx="51" cy="68" r="4"/><circle cx="9" cy="88" r="4"/><circle cx="117" cy="51" r="4"/>
          </svg>
        </button>
        ${
          n
            ? `<div class="wires top"></div><section class="lanes">
          ${p.branches.map(branchNode).join('')}
        </section><div class="wires bottom"></div>
        <button class="mergeNode" data-act="merge"><span class="join">${ico('GitMerge', 21)}</span>
          <span><strong>汇入主线</strong><small>${count ? count + ' 条结论待汇入' : p.decisions.length ? '已有 ' + p.decisions.length + ' 条决策，查看记录' : '完成支线后，在这里做决定'}</small></span>${ico('ChevronRight', 17)}
        </button>`
            : `<div class="emptyMap">${ico('GitBranch', 28)}
          <h3>想先弄清哪些问题？</h3><p>先记下问题，准备好再开始。</p>
          ${btn('add', 'Plus', '新建支线', 'primary')}${btn('codex', 'Link2', p.thread ? '选择分叉点' : '关联 Codex 主线', 'button')}
        </div>`
        }
      </div>
    </div>
    <div class="mapTools">${mini('less', 'Minus', '缩小')}<button data-act="reset" title="恢复默认比例">${Math.round(zoom * 100)}%</button>${mini('more', 'Plus', '放大')}<span class="sep"></span>${mini('fit', 'Maximize', '适应画布')}</div>
    <div class="mapInfo">${ico('GitBranch', 14)} ${n} 条支线 <i></i> 已完成 ${finished().length} 条</div>
  </div>`;
}
function adjust() {
  const board = $('.board');
  if (!board) return;
  const cards = [...document.querySelectorAll('.branch')];
  const wireWidth = $('.wires')?.offsetWidth || 0;
  const center = wireWidth / 2;
  for (const [i, el] of [...document.querySelectorAll('.wires')].entries()) {
    const paths = cards
      .map((card, j) => {
        const x = card.offsetLeft - el.offsetLeft + card.offsetWidth / 2;
        const d = `M ${center} 0 C ${center} 41 ${x} 13 ${x} 55`;
        return `<path d="${d}" ${i && !p.branches[j].merged ? 'stroke-dasharray="4 5"' : ''}/><circle cx="${x}" cy="55" r="3.4"/>`;
      })
      .join('');
    el.innerHTML = `<svg width="100%" height="56" viewBox="0 0 ${wireWidth} 56" preserveAspectRatio="none" aria-hidden="true">${paths}<circle class="junction" cx="${center}" cy="0" r="4"/></svg>`;
  }
}
function listView() {
  const pending = page === 'pending';
  const arr = pending ? unresolved() : finished();
  return `<div class="scroller"><section class="list">
    <div class="line"><h2>${pending ? '待解决' : '结论库'}</h2>
    ${pending ? '' : btn('merge', 'GitMerge', '汇入主线', 'button')}</div>
    ${
      arr
        .map(
          (b) => `<button class="row" data-act="detail" data-id="${b.id}">
      <div class="line"><h3>${e(b.title)}</h3>${badge(b)}</div>
      <p>${e(pending ? b.goal : b.finding)}</p>
      <small>${pending ? '下一步　' + e((b.state === 'paused' && b.remaining) || b.tasks.find((t) => !t.done)?.text || '记录结论') : e(b.merged ? '已汇入主线' : '待汇入')}</small></button>`,
        )
        .join('') || `<p>${pending ? '没有待解决的问题。' : '支线完成后，结论会保存在这里。'}</p>`
    }
    ${pending ? '' : history()}
  </section></div>`;
}
function history() {
  return p.decisions.length
    ? `<h3 class="recTitle">主线决策</h3>${p.decisions.map((d) => `<button class="row" data-act="record" data-id="${d.id}"><strong>${e(d.text)}</strong><small>${date(d.time)} · 汇入 ${d.cards.length} 条结论</small></button>`).join('')}`
    : '';
}
function popup(title, body, wide = false) {
  modal.className = wide ? 'wide' : '';
  modal.innerHTML = `<div class="modalTitle"><h2>${e(title)}</h2>${mini('close', 'X', '关闭')}</div>
    <div class="content">${body}</div>`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  modal.querySelector('[autofocus]')?.focus();
}
function field(title, name, value = '', placeholder = '', max = 60, multi = false, optional = false) {
  const attr = `name="${name}" maxlength="${max}" placeholder="${e(placeholder)}" ${optional ? '' : 'required'}`;
  return `<label class="field">${title}${multi ? `<textarea ${attr}>${e(value)}</textarea>` : `<input ${attr} value="${e(value)}">`}</label>`;
}
const submit = (text) =>
  `<footer>${btn('close', '', '取消', 'button')}<button type="submit" class="primary">${text}</button></footer>`;
function projectForm(edit) {
  popup(
    edit ? '编辑主线' : '新建项目',
    `<form data-job="${edit ? 'editProject' : 'new'}">
    ${field('项目名称', 'name', edit ? p.name : '', '例如：智能搜索改版')}
    ${field('主线要回答什么问题？', 'goal', edit ? p.goal : '', '说清楚最终要做的决定', 280, true)}
    ${submit(edit ? '保存' : '创建项目')}</form>`,
  );
}
function mainDialog() {
  popup(
    '主线问题',
    `<h3>${e(p.goal)}</h3><div class="actions">
    ${btn('editProject', 'Pencil', '编辑主线', 'button')}${btn('codex', 'Link2', p.thread ? '查看对话' : '关联对话', 'button')}
    ${btn('add', 'Plus', '新建支线', 'primary')}</div>${history()}`,
  );
}
function branchForm(b = null, anchor = null) {
  active = b?.id;
  const mode = anchor ? 'fork' : b ? 'editBranch' : 'add';
  popup(
    anchor ? '从这轮对话分叉' : b ? '编辑支线' : '新建支线',
    `<form data-job="${mode}">
    <div class="note">${anchor ? '分叉点　' + e(anchor.prompt) : '主线　' + e(p.goal)}</div>
    ${field('支线标题', 'title', b?.title, '例如：搜索速度会变慢吗？')}
    ${field('这条支线要弄清什么，帮你做什么决定？', 'goal', b?.goal, '例如：模拟高峰流量，看搜索能否在一秒内返回。', 280, true)}
    ${b || anchor ? '' : field('下一步（可选）', 'step', '', '先做一件具体的事', 160, false, true)}
    ${anchor ? '<p class="hint">将在 Codex 新建独立对话，继承到这一轮为止的历史。仍使用原工作目录，不会自动发消息或运行任务。</p>' : !b ? btn('codex', 'GitFork', p.thread ? '改从历史轮次分叉' : '改从 Codex 对话分叉', 'inline') : ''}
    ${submit(anchor ? '确认创建 Codex 分支' : b ? '保存' : '创建支线')}</form>`,
  );
}
function detail(id) {
  const b = find(id);
  active = id;
  const locked = !!b.merged;
  popup(
    '支线详情',
    `<div class="line">${badge(b)}${locked ? '' : btn('editBranch', 'Pencil', '编辑', 'inline', id)}</div>
    <h2 class="question">${e(b.title)}</h2><p>${e(b.goal)}</p>
    ${
      locked
        ? ''
        : `<div class="actions">${b.state !== 'active' ? btn('status', 'Play', b.state === 'todo' ? '开始推进' : '继续推进', 'button', 'active') : ''}
    ${!['done', 'paused'].includes(b.state) ? btn('status', 'Pause', '挂起', 'button', 'paused') : ''}
    ${btn('finish', 'FileCheck2', b.state === 'done' ? '修改结论' : '记录结论', 'primary', id)}</div>`
    }
    ${!b.thread && !locked && b.state !== 'done' ? btn('attach', 'GitFork', '从主线对话分叉到这条支线', 'inline', b.id) : ''}
    ${
      b.thread
        ? `<section class="section"><h4>Codex 对话</h4><p class="hint">从「${e(b.from.label)}」分叉</p>
      <div class="actions">${link(b.thread)}${btn('branchHistory', 'History', '读最新记录', 'button', id)}${btn('copyGoal', 'Copy', '复制目标', 'button', id)}</div></section>`
        : ''
    }
    <section class="section"><h4>推进步骤</h4>
      ${b.tasks.map((t) => `<div class="stepLine">${steps({ ...b, tasks: [t] })}${locked ? '' : mini('deleteTask', 'Trash2', '删除步骤', t.id)}</div>`).join('')}
      ${locked ? '' : `<form data-job="step" class="stepForm"><input name="text" required maxlength="160" placeholder="添加下一步" aria-label="添加下一步"><button class="button" type="submit">添加</button></form>`}
    </section>
    ${
      b.finding || b.remaining
        ? `<section class="section"><h4>${b.state === 'done' ? '结论卡' : '已记录的信息'}</h4>
      <p>${e(b.finding)}</p>${b.evidence ? `<h4>证据</h4>${evidence(b.evidence)}` : ''}
      ${b.remaining ? `<h4>还差什么</h4><p>${e(b.remaining)}</p>` : ''}
      <div class="actions">${locked ? btn('record', 'BookOpen', '查看主线决策', 'button', b.merged) : b.state === 'done' ? btn('merge', 'GitMerge', '汇入主线', 'primary') : ''}</div></section>`
        : ''
    }`,
  );
}
function evidence(text) {
  return /^https?:\/\/[^\s]+$/i.test(text)
    ? `<a href="${e(text)}" target="_blank" rel="noopener noreferrer">${e(text)}</a>`
    : `<p>${e(text)}</p>`;
}
function mergeDialog() {
  popup(
    '汇入主线',
    `<p>${e(p.goal)}</p>
    ${
      ready().length
        ? `<form data-job="merge">
      ${ready()
        .map(
          (b) => `<label class="choice"><input name="cards" type="checkbox" value="${b.id}" checked>
        <span><strong>${e(b.title)}</strong><p>${e(b.finding)}</p>${b.remaining ? `<small>待解决　${e(b.remaining)}</small>` : ''}</span>
      </label>`,
        )
        .join('')}
      ${field('看过这些结论后，主线下一步怎么做？', 'text', '', '写下决定和理由', 2000, true)}
      <p class="hint">汇入后会保留结论快照并锁定已选支线。可复制到主线对话，不会自动发送。</p>
      ${submit('确认汇入')}</form>`
        : '<div class="note">还没有可汇入的新结论。打开支线，选择「记录结论」即可完成支线。</div>'
    }
    ${history()}`,
  );
}
function decision(id) {
  const d = p.decisions.find((x) => x.id === id);
  popup(
    '主线决策',
    `<small>${date(d.time)}</small><h3>${e(d.text)}</h3>
    ${d.cards
      .map(
        (c) => `<section class="section"><strong>${e(c.title)}</strong><p>${e(c.finding)}</p>
    ${c.evidence ? evidence(c.evidence) : ''}${c.remaining ? `<p>待解决　${e(c.remaining)}</p>` : ''}</section>`,
      )
      .join('')}
    <div class="actions">${btn('copy', 'Copy', '复制给主线', 'primary', id)}${p.thread ? link(p.thread) : ''}</div>`,
  );
}
async function pick(type = 'threads', query = '', cursor = null, branchId = null) {
  popup(type === 'threads' ? '关联主线对话' : '读取对话', `<p>正在读取本机 Codex…</p>`);
  let result;
  try {
    result = await api(type, { query, cursor, branchId });
  } catch (err) {
    if (modal.open) popup('无法读取对话', `<p>${e(err.message)}</p>`);
    return;
  }
  if (!modal.open) return;
  picker = { type, query, cursor, branchId, ...result };
  const threads = type === 'threads';
  const t = branchId ? find(branchId)?.thread : p.thread;
  popup(
    threads ? '关联主线对话' : branchId ? '支线对话记录' : '选择分叉点',
    `
    ${
      threads
        ? `<form data-job="search" class="stepForm"><input type="search" name="query" placeholder="按对话标题搜索" maxlength="120" value="${e(query)}"><button type="submit" class="button">搜索</button></form>
    <p class="hint">仅读取本机当前账号的未归档对话。选择后关联主线，不会修改原对话。</p>`
        : `<h3>${e(t.name)}</h3><div class="actions">${link(t)}</div><p class="hint">最新轮次在前，长消息仅显示节选。${branchId ? '' : '点击已完成的一轮，在这里分叉。'}</p>`
    }
    ${
      result.rows
        .map((r, i) =>
          threads
            ? `<button class="row" data-act="link" data-id="${i}"><strong>${e(r.name)}</strong><small>${e(r.source)} · ${e(r.cwd)}</small></button>`
            : `<button class="row" data-act="anchor" data-id="${i}" ${branchId || r.status !== 'completed' ? 'disabled' : ''}><small>${r.time ? date(r.time * 1000) : ''} · ${r.status === 'completed' ? '已完成' : '暂不可分叉'}</small><strong>${e(r.prompt)}</strong><p>${e(r.reply)}</p></button>`,
        )
        .join('') || '<p>没有找到记录。</p>'
    }
    <div class="actions">${cursor ? btn('first', 'RotateCw', '回到最新', 'button') : ''}${result.nextCursor ? btn('next', 'ArrowDown', '更早的记录', 'button') : ''}</div>`,
    true,
  );
}
function exportProject() {
  const text = [
    '# ' + p.name,
    p.goal,
    ...p.branches.flatMap((b) => [
      '## ' + b.title + ' · ' + states[b.state],
      b.goal,
      ...b.tasks.map((t) => '- [' + (t.done ? 'x' : ' ') + '] ' + t.text),
      b.finding,
      b.evidence,
      b.remaining,
      ...(b.thread ? ['codex://threads/' + b.thread.id] : []),
    ]),
    ...p.decisions.map((d) => d.markdown),
  ]
    .filter(Boolean)
    .join('\n\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = p.name + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function act(a, id) {
  switch (a) {
    case 'nav':
      if (matchMedia('(max-width: 870px)').matches) showNav = !showNav;
      else compact = !compact;
      return render();
    case 'map':
    case 'pending':
    case 'results':
      page = a;
      showNav = false;
      return render();
    case 'projects':
      return popup(
        '切换项目',
        `${projects.map((x) => `<button class="row line" data-act="switch" data-id="${x.id}"><strong>${e(x.name)} ${x.demo ? ' · 示例' : ''}</strong>${x.id === p.id ? ico('Check') : ''}</button>`).join('')}<div class="actions">${btn('new', 'FolderPlus', '新建项目', 'primary')}</div>`,
      );
    case 'switch':
      modal.close();
      showNav = false;
      page = 'map';
      zoom = 1;
      return load(id);
    case 'new':
      return projectForm(false);
    case 'main':
      return mainDialog();
    case 'editProject':
      return projectForm(true);
    case 'detail':
      return detail(id);
    case 'add':
      return branchForm();
    case 'editBranch':
      return branchForm(find(id));
    case 'close':
      return modal.close();
    case 'status':
      await save('branch.status', { branchId: active, state: id });
      return detail(active);
    case 'deleteTask':
      await save('task.remove', { branchId: active, taskId: id });
      return detail(active);
    case 'finish': {
      const b = find(id);
      active = id;
      return popup(
        '记录结论',
        `<form data-job="finish"><div class="note">${e(b.goal)}</div>
        ${field('验证后，得到了什么结论？', 'finding', b.finding, '用一句话说清你发现了什么', 3000, true)}
        ${field('证据（可选）', 'evidence', b.evidence, '实验链接、文件路径或对照记录', 1500, false, true)}
        ${field('还有什么没解决？（可选）', 'remaining', b.remaining, '记录限制或后续需要验证的问题', 1500, true, true)}
        ${submit('保存并完成支线')}</form>`,
      );
    }
    case 'merge':
      return mergeDialog();
    case 'record':
      return decision(id);
    case 'copy':
    case 'copyGoal': {
      const text = a === 'copy' ? p.decisions.find((d) => d.id === id).markdown : find(id).goal;
      try {
        await navigator.clipboard.writeText(text);
        modal.close();
        tell('已复制，可粘贴到 Codex 对话');
      } catch {
        popup('复制内容', `<textarea readonly>${e(text)}</textarea>`);
        modal.querySelector('textarea').select();
      }
      return;
    }
    case 'export':
      return exportProject();
    case 'help':
      return popup(
        '使用帮助',
        `<h3>从一个问题开始</h3><p>点左上角的项目名新建项目。每条支线写清要做什么，以及它能帮你做出哪个决定。</p>
      <h3>从对话分叉</h3><p>点左下角 Codex 关联已有主线，选一轮已结束的对话。多次选择同一轮即可创建平行支线。打开支线后，复制目标到新对话继续。</p>
      <h3>带着结论回来</h3><p>打开支线记录结论，在画布下方选「汇入主线」。复制后由你发送到原对话。</p>
      <h3>快捷操作</h3><p>拖动画布平移，用底部控件缩放。按 Esc 关闭窗口。数据保存在本机，可导出 Markdown。</p>`,
      );
    case 'attach':
    case 'codex':
      attachId = a === 'attach' ? id : null;
      draft =
        modal.open && modal.querySelector('form[data-job=add]')
          ? Object.fromEntries(new FormData(modal.querySelector('form')))
          : null;
      if (!cli)
        return popup(
          '连接 Codex',
          '<p>请安装 Codex CLI 并登录，确认终端可执行 codex --version，然后重启工作台。未连接时仍可管理问题和结论。</p>',
        );
      return pick(p.thread ? 'turns' : 'threads');
    case 'branchHistory':
      return pick('turns', '', null, id);
    case 'first':
    case 'next':
      return pick(picker.type, picker.query, a === 'first' ? null : picker.nextCursor, picker.branchId);
    case 'link':
      await save('link', { threadId: picker.rows[id].id });
      return pick('turns');
    case 'anchor':
      picker.anchor = picker.rows[id];
      if (attachId) {
        const b = find(attachId);
        return popup(
          '关联已有支线',
          `<form data-job="fork"><h3>${e(b.title)}</h3><p>${e(b.goal)}</p>
        <div class="note">分叉点　${e(picker.anchor.prompt)}</div>
        <p class="hint">将保留已有步骤并创建独立的 Codex 对话，仍使用主线目录。不会自动发消息。</p>
        ${submit('确认创建 Codex 分支')}</form>`,
        );
      }
      return branchForm(draft, picker.anchor);
    case 'more':
    case 'less':
    case 'reset':
    case 'fit': {
      const area = $('.scroller'),
        board = $('.board');
      const newZ =
        a === 'fit'
          ? Math.min(
              1,
              area.clientWidth / board.offsetWidth,
              (area.clientHeight - 50) / board.offsetHeight,
            )
          : a === 'reset'
            ? 1
            : zoom + (a === 'more' ? 0.1 : -0.1);
      zoom = Math.max(0.4, Math.min(1.7, newZ));
      render();
      return;
    }
  }
}
async function submitForm(form) {
  const data = new FormData(form),
    fields = Object.fromEntries(data),
    job = form.dataset.job;
  switch (job) {
    case 'new': {
      const item = await api('new', fields);
      page = 'map';
      zoom = 1;
      showNav = false;
      modal.close();
      await load(item.id);
      return;
    }
    case 'editProject':
      await save('project.edit', fields);
      break;
    case 'add':
    case 'fork': {
      const id =
        job === 'fork'
          ? await save('fork', { ...fields, attachId, turn: picker.anchor.id, cursor: picker.cursor })
          : await save('branch.add', { ...fields, tasks: fields.step?.trim() ? [fields.step] : [] });
      page = 'map';
      showNav = false;
      render();
      if (job === 'fork') return detail(id);
      modal.close();
      document
        .querySelector('.branch:last-child')
        ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      return;
    }
    case 'search':
      return pick('threads', fields.query);
    case 'editBranch':
      await save('branch.edit', { branchId: active, ...fields });
      return detail(active);
    case 'step':
      await save('task.add', { branchId: active, ...fields });
      detail(active);
      modal.querySelector('input[name=text]').focus();
      return;
    case 'finish':
      await save('branch.finish', { branchId: active, ...fields });
      return detail(active);
    case 'merge':
      return decision(await save('merge', { ids: data.getAll('cards'), text: fields.text }));
  }
  modal.close();
}
async function run(fn) {
  if (busy) return;
  busy = true;
  document.body.classList.add('busy');
  try {
    await fn();
  } catch (err) {
    if (modal.open) {
      modal.querySelector('.error')?.remove();
      const line = document.createElement('p');
      line.className = 'error';
      line.role = 'alert';
      line.textContent = err.message;
      modal.querySelector('.content').prepend(line);
      modal.scrollTop = 0;
    } else {
      tell(err.message);
      if (p) await load(p.id).catch(() => {});
    }
  } finally {
    busy = false;
    document.body.classList.remove('busy');
  }
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-act]');
  if (b && !b.disabled) {
    if (b.closest('aside') && showNav) {
      showNav = false;
      root.classList.remove('openNav');
    }
    run(() => act(b.dataset.act, b.dataset.id));
  }
});
modal.addEventListener('submit', (ev) => {
  ev.preventDefault();
  run(() => submitForm(ev.target));
});
modal.addEventListener('cancel', (ev) => {
  if (busy) ev.preventDefault();
});
document.addEventListener('change', (ev) => {
  const { task, branch } = ev.target.dataset;
  if (task)
    run(async () => {
      await save('task.edit', { branchId: branch, taskId: task, done: ev.target.checked });
      if (modal.open) detail(branch);
    });
});
root.addEventListener('pointerdown', (ev) => {
  const area = ev.target.closest('.stage .scroller');
  if (
    !area ||
    ev.button !== 0 ||
    ev.pointerType !== 'mouse' ||
    ev.target.closest('button,input,label,a')
  )
    return;
  const x = area.scrollLeft + ev.clientX,
    y = area.scrollTop + ev.clientY;
  area.setPointerCapture(ev.pointerId);
  area.classList.add('drag');
  area.onpointermove = (pt) => {
    area.scrollLeft = x - pt.clientX;
    area.scrollTop = y - pt.clientY;
  };
  area.onlostpointercapture = () => {
    area.onpointermove = null;
    area.classList.remove('drag');
  };
});
window.addEventListener('resize', adjust);
document.fonts.ready.then(adjust);
async function refresh() {
  if (!p || busy || modal.open || document.hidden) return;
  const data = await api('list');
  if (!busy && !modal.open && JSON.stringify(data.projects) !== JSON.stringify(projects))
    await load(p.id);
}
setInterval(() => refresh().catch(() => {}), 5000);
window.addEventListener('focus', () => refresh().catch(() => {}));
load(localStorage.getItem('project')).catch((err) => {
  root.textContent = err.message;
});
