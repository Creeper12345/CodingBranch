import { setupVoice } from './voice.js';
import { renderItem, renderOutput } from './output.js';
let parentId = null,
  bindingId = null,
  selectedRef = null,
  outputPage = null,
  taskContext = null;
import icons from './icons.js';

const $ = (q) => document.querySelector(q);
const root = $('#app'),
  modal = $('#modal');
const voice = setupVoice(modal);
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
const ready = () => finished().filter((b) => !b.merged && !outdated(finding(b.currentId)));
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
    <nav>${menu('map', 'Network', '项目图')}${menu('pending', 'Inbox', '待解决', unresolved().length)}${menu('evidence', 'Layers', '对话与证据', p.sources.length)}${menu('results', 'BookOpen', '结论库', p.findings.length)}${menu('relations', 'Waypoints', '结论关系', p.relations.length)}</nav>
    <div class="sideTitle">项目支线 ${mini('add', 'Plus', '新建支线')}</div>
    <div class="sideList">${
      flatten()
        .map(
          ({ b, depth }) =>
            `<button style="padding-left:${12 + Math.min(depth, 5) * 12}px" class="sideNode" data-act="detail" data-id="${b.id}"><span class="symbol ${b.state}">${ico({ active: 'CircleDot', paused: 'CirclePause', todo: 'CircleDashed', done: 'CircleCheck' }[b.state], 16)}</span><span>${e(b.title)}</span></button>`,
        )
        .join('') || btn('add', 'Plus', '记录第一个问题', 'nav')
    }</div>
    <div class="asideFoot">${btn('help', 'CircleHelp', '使用帮助', 'nav')}
      <button data-act="codex" class="connection"><span class="terminal">${ico('Terminal', 19)}</span><span>Codex<span class="sub"><i class="light ${cli ? 'ok' : ''}"></i>${!cli ? '未检测到 CLI' : p.thread ? '主线已关联' : '本机可用'}</span></span>${ico('ChevronRight', 15)}</button>
    </div>
  </aside>
  <div class="veil" data-act="nav"></div>
  <main>
    <header>${mini('nav', 'PanelLeft', '切换侧栏')}<span class="sep"></span>
      <button class="crumb" data-act="projects">${e(p.name)}</button>${p.demo ? '<span class="demo">示例</span>' : ''}
      <span class="here">${ico('ChevronRight', 14)}${{ map: '项目图', pending: '待解决', results: '结论库', evidence: '对话与证据', relations: '结论关系' }[page]}</span>
      <div class="push"></div>${btn('export', 'Download', '导出', 'export')}
      ${btn('add', 'Plus', '新建支线', 'primary')}
    </header>
    ${page === 'map' ? mapView() : page === 'evidence' ? sourcesView() : page === 'relations' ? relationsView() : listView()}
  </main>`;
  const area = $('.scroller');
  if (area) {
    area.scrollLeft = x;
    area.scrollTop = y;
  }
  adjust();
}
const kids = (id) => p.branches.filter((b) => b.parentId === id);
function flatten(id = null, depth = 0) {
  return kids(id).flatMap((b) => [{ b, depth }, ...flatten(b.id, depth + 1)]);
}
const refsFor = (b) =>
  p.sources.filter((s) => s.branchId === b.id || findingsFor(b).some((f) => f.sourceIds.includes(s.id)));
const findingsFor = (b) => p.findings.filter((f) => f.branchId === b.id);
const forStep = (t) => p.findings.filter((f) => f.taskIds.includes(t.id));
function steps(b) {
  return b.tasks
    .map((t) => {
      const refs = forStep(t);
      return `<button type="button" class="task ${t.done ? 'verified' : ''}" data-act="stepInfo" data-id="${t.id}">
   ${ico(t.done ? 'CircleCheck' : refs.length ? 'FileCheck2' : 'Circle', 15)}<span>${e(t.text)}</span>
   ${refs.length ? `<small>${refs.length} 条结论</small>` : t.done ? '<small>已核对</small>' : ''}</button>`;
    })
    .join('');
}
function tree(id = null) {
  return `<section class="lanes">${kids(id)
    .map((b) => {
      const hasKids = kids(b.id).length;
      return `<div class="twig">${branchNode(b, p.branches.indexOf(b))}${hasKids ? '<div class="wires subWire"></div>' + tree(b.id) : ''}</div>`;
    })
    .join('')}</section>`;
}
function branchEdges(b) {
  const ids = new Set(findingsFor(b).map((f) => f.id));
  return p.relations.filter((r) => ids.has(r.from) || ids.has(r.to));
}
function branchEdgeButton(b) {
  const edges = branchEdges(b);
  if (!edges.length) return '';
  const pending = edges.filter((r) => r.status === 'proposed').length;
  const conflict = edges.some((r) => r.status === 'confirmed' && r.kind === '冲突');
  const label = conflict
    ? '有冲突'
    : pending
      ? pending + ' 条待审'
      : edges.length === 1
        ? edges[0].kind
        : edges.length + ' 条关系';
  return btn(
    'branchEdges',
    'Waypoints',
    label,
    'childBtn edgeBtn' + (conflict || pending ? ' warn' : ''),
    b.id,
    '查看这条支线的结论关系',
  );
}
function branchNode(b, i) {
  const done = b.tasks.filter((t) => t.done).length;
  return `<article data-node="${b.id}" class="branch ${b.state}">
    <button class="nodeHead" data-act="detail" data-id="${b.id}">
      <div class="nodeMeta"><span class="bid">${ico('GitBranch', 15)}支线 ${String(i + 1).padStart(2, '0')}</span>${badge(b)}</div>
      <h3>${e(b.title)}</h3><p>${e(b.goal)}</p>
    </button>
    <div class="checks">${steps(b) || btn('detail', 'Plus', '添加步骤', 'emptyTask', b.id)}</div>
    <div class="branchBar"><button class="nodeFoot" data-act="detail" data-id="${b.id}">
      ${findingsFor(b).length ? ico('FileCheck2', 15) + findingsFor(b).length + ' 条结论' : b.thread ? ico('MessagesSquare', 15) + '查看对话' : ico('ListChecks', 16) + done + '/' + b.tasks.length + ' 已核对'}
      <span class="push"></span>${ico('ArrowRight', 16)}
    </button>${branchEdgeButton(b)}${btn('child', 'GitFork', '再分支', 'childBtn', b.id, '在这条支线下继续分支')}</div>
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
            ? `<div class="wires top"></div>${tree()}<div class="wires bottom"></div>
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
  if (!board || matchMedia('(max-width:750px)').matches) return;
  for (const el of board.querySelectorAll('.wires')) {
    const bottom = el.classList.contains('bottom');
    const w = el.offsetWidth,
      center = w / 2;
    const cards = bottom
      ? [...board.querySelectorAll('.branch')].filter((c) => !kids(c.dataset.node).length)
      : [...el.nextElementSibling.querySelectorAll(':scope > .twig > .branch')];
    const rect = el.getBoundingClientRect();
    const paths = cards
      .map((card) => {
        const r = card.getBoundingClientRect();
        const x = (r.left + r.width / 2 - rect.left) / zoom;
        const y = bottom ? (rect.bottom - r.bottom) / zoom : 56;
        const d = `M ${center} 0 C ${center} 41 ${x} 13 ${x} 56 V ${y}`;
        return `<path d="${d}" ${bottom && !find(card.dataset.node).merged ? 'stroke-dasharray="4 5"' : ''}/><circle cx="${x}" cy="${y}" r="3.4"/>`;
      })
      .join('');
    el.innerHTML = `<svg width="100%" height="56" viewBox="0 0 ${w} 56" preserveAspectRatio="none" aria-hidden="true">${paths}<circle class="junction" cx="${center}" cy="0" r="4"/></svg>`;
  }
}
function listView() {
  if (page === 'results') return findingsView();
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
  voice.reset();
  modal.className = wide ? 'wide' : '';
  modal.innerHTML = `<div class="modalTitle"><h2>${e(title)}</h2>${mini('close', 'X', '关闭')}</div>
    <div class="content">${body}</div>`;
  voice.attach();
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  modal.querySelector('[autofocus]')?.focus();
}
function field(title, name, value = '', placeholder = '', max = 60, multi = false, optional = false) {
  const attr = `name="${name}" maxlength="${max}" placeholder="${e(placeholder)}" ${optional ? '' : 'required'}`;
  return `<div class="field"><label for="edit-${name}">${title}</label>${multi ? `<textarea id="edit-${name}" ${attr}>${e(value)}</textarea>` : `<input id="edit-${name}" ${attr} value="${e(value)}">`}</div>`;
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
  if (b?.id) parentId = b.parentId;
  active = b?.id;
  const mode = anchor ? 'fork' : b ? 'editBranch' : 'add';
  popup(
    anchor ? '从这轮对话分叉' : b ? '编辑支线' : '新建支线',
    `<form data-job="${mode}">
    <div class="note">${anchor ? '分叉点　' + e(anchor.prompt) : parentId ? '上级支线　' + e(find(parentId).title) : '主线　' + e(p.goal)}</div>
    ${field('支线标题', 'title', b?.title, '例如：搜索速度会变慢吗？')}
    ${field('这条支线要弄清什么，帮你做什么决定？', 'goal', b?.goal, '例如：模拟高峰流量，看搜索能否在一秒内返回。', 280, true)}
    ${b || anchor ? '' : field('下一步（可选）', 'step', '', '先做一件具体的事', 160, false, true)}
    ${anchor ? '<p class="hint">将在 Codex 新建独立对话，继承到这一轮为止的历史。仍使用原工作目录，不会自动发消息或运行任务。</p>' : !b ? btn('chooseFork', 'GitFork', '改从历史轮次分叉', 'inline') : ''}
    ${submit(anchor ? '确认创建 Codex 分支' : b ? '保存' : '创建支线')}</form>`,
  );
}
function detail(id) {
  const b = find(id);
  active = id;
  const locked = !!b.merged;
  const subs = kids(id);
  const ctx = b.parentId ? find(b.parentId) : p;
  popup(
    '支线详情',
    `<div class="line">${badge(b)}${locked ? '' : btn('editBranch', 'Pencil', '编辑', 'inline', id)}</div>
 ${b.parentId ? btn('detail', 'CornerDownRight', ctx.title, 'inline parentLink', b.parentId) : ''}
 <h2 class="question">${e(b.title)}</h2><p>${e(b.goal)}</p>
 <div class="actions">${btn('child', 'GitFork', '再分支', 'button', id)}
 ${
   locked
     ? btn('record', 'BookOpen', '查看主线决策', 'button', b.merged)
     : `
 ${b.state !== 'active' ? btn('status', 'Play', b.state === 'todo' ? '开始推进' : '继续推进', 'button', 'active') : ''}
 ${!['done', 'paused'].includes(b.state) ? btn('status', 'Pause', '挂起', 'button', 'paused') : ''}
 ${btn('finish', 'FileCheck2', '记录结论', 'primary', id)}`
 }</div>
 ${subs.length ? `<section class="section"><h4>子支线</h4>${subs.map((x) => btn('detail', 'GitBranch', x.title, 'inline parentLink', x.id)).join('')}</section>` : ''}
 <section class="section"><h4>对话与证据</h4>
 ${b.from ? `<p class="hint">从「${e(b.from.label)}」分叉</p>` : ''}
 <div class="actions">${
   b.thread
     ? link(b.thread) +
       btn('branchHistory', 'History', '查看运行结果', 'button', id) +
       btn('copyGoal', 'Copy', '复制目标', 'button', id)
     : locked
       ? ''
       : btn('bind', 'Link2', '关联已有对话', 'button', id) +
         (b.state !== 'done' && ctx.thread
           ? btn('attach', 'GitFork', '从上级对话分叉', 'button', id)
           : '')
 }
 ${btn('importTable', 'Upload', '导入表格', 'button', id)}</div>${refsFor(b).map(sourceRow).join('')}</section>
 <section class="section"><h4>待核对的问题</h4>
 ${steps(b)}
 ${locked ? '' : `<form data-job="step" class="stepForm"><input name="text" required maxlength="160" placeholder="还需要验证什么？" aria-label="添加下一步"><button class="button" type="submit">添加</button></form>`}
 </section>
 <section class="section"><h4>结论与依据</h4>${findingsFor(b).reverse().map(findingRow).join('') || `<p>${e(b.remaining || '还没有记录结论。')}</p>`}
 ${!locked && b.state === 'done' ? btn('merge', 'GitMerge', '汇入主线', 'primary') : ''}</section>`,
    true,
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
    ${finished().some((b) => !b.merged && outdated(finding(b.currentId))) ? '<div class="note">已被覆盖或纠正的收尾结论暂不汇入，请先在原支线记录最新结论。</div>' : ''}
    ${
      ready().length
        ? `<form data-job="merge">
      ${ready()
        .map(
          (b) => `<label class="choice"><input name="cards" type="checkbox" value="${b.id}" checked>
        <span><strong>${e(b.title)}</strong><p>${e(b.finding)}</p>${related(finding(b.currentId)).some((r) => r.kind === '冲突') ? '<p class="error">有冲突或待审核的冲突建议，汇入前请核对</p>' : ''}${b.remaining ? `<small>待解决　${e(b.remaining)}</small>` : ''}</span>
      </label>`,
        )
        .join('')}
      ${field('看过这些结论后，主线下一步怎么做？', 'text', '', '写下决定和理由', 2000, true)}
      <p class="hint">汇入后会保留结论快照并锁定已选支线。可复制到主线对话，不会自动发送。</p>
      ${submit('确认汇入')}</form>`
        : '<div class="note">还没有可汇入的新结论。打开支线，选择「记录结论」并标为收尾结论即可完成支线。</div>'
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
    ${(c.refs || []).map(sourceRow).join('')}${(c.links || []).map((r) => `<p>${e(r.description)} · ${e(r.reason)}</p>`).join('')}${c.evidence ? evidence(c.evidence) : ''}${c.remaining ? `<p>待解决　${e(c.remaining)}</p>` : ''}</section>`,
      )
      .join('')}
    <div class="actions">${btn('copy', 'Copy', '复制给主线', 'primary', id)}${p.thread ? link(p.thread) : ''}</div>`,
  );
}
async function pick(type = 'threads', query = '', cursor = null, branchId = null, citation = null) {
  popup(type === 'threads' ? '关联对话' : '读取对话', `<p>正在读取本机 Codex…</p>`);
  let result;
  try {
    result = await api(type, { query, cursor, branchId, citedThreadId: citation?.id });
  } catch (err) {
    if (modal.open) popup('无法读取对话', `<p>${e(err.message)}</p>`);
    return;
  }
  if (!modal.open) return;
  picker = { type, query, cursor, branchId, citation, ...result };
  const threads = type === 'threads';
  const t = citation || (branchId ? find(branchId)?.thread : p.thread);
  popup(
    threads
      ? citation
        ? '从其他对话收录'
        : bindingId
          ? '关联支线对话'
          : '关联主线对话'
      : '对话与运行结果',
    `
    ${
      threads
        ? `<form data-job="search" class="stepForm"><input type="search" name="query" placeholder="按对话标题搜索" maxlength="120" value="${e(query)}"><button type="submit" class="button">搜索</button></form>
    <p class="hint">仅读取本机当前账号的未归档对话。${citation ? '可以引用其中的几轮，不会改变项目或支线的对话关联。' : '选择后只建立关联，不会修改原对话。'}</p>`
        : `<h3>${e(t.name)}</h3><div class="actions">${link(t)}</div><p class="hint">选择一轮查看输出和数据表，${citation ? '收录后可以在任意支线引用。' : '也可以从已完成的一轮继续分叉。'}</p>`
    }
    ${
      result.rows
        .map((r, i) =>
          threads
            ? `<button class="row" data-act="link" data-id="${i}"><strong>${e(r.name)}</strong><small>${e(r.source)} · ${e(r.cwd)}</small></button>`
            : `<div class="turnRow"><button class="row" data-act="output" data-id="${i}"><small>${r.time ? date(r.time * 1000) : ''} · ${r.status === 'completed' ? '已完成' : '未完成'}</small><strong>${e(r.prompt)}</strong><p>${e(r.reply)}</p></button>
 <div class="actions">${btn('output', 'TextSearch', '查看输出', 'button', i)}${btn('pin', 'Link2', '收录为证据', 'button', i)}
 ${!citation && r.status === 'completed' ? btn('anchor', 'GitFork', attachId ? '从这里关联' : '从这里分叉', 'button', i) : ''}</div></div>`,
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
      b.parentId ? '上级支线　' + find(b.parentId).title : '',
      b.goal,
      ...b.tasks.map(
        (t) => '- [' + (t.done ? 'x' : ' ') + '] ' + t.text + (t.basis ? '　核对依据　' + t.basis : ''),
      ),
      b.finding,
      b.evidence,
      b.remaining,
      ...(b.thread ? ['codex://threads/' + b.thread.id] : []),
    ]),
    ...p.findings.map((f) =>
      [
        '### ' + find(f.branchId).title + ' · ' + f.question,
        f.answer,
        ...find(f.branchId)
          .tasks.filter((t) => f.taskIds.includes(t.id))
          .map((t) => '对应步骤　' + t.text),
        f.evidence,
        f.remaining,
        ...p.sources
          .filter((r) => f.sourceIds.includes(r.id))
          .map(
            (r) => r.prompt + (r.threadId ? ' · codex://threads/' + r.threadId + ' · ' + r.turnId : ''),
          ),
      ]
        .filter(Boolean)
        .join('\n'),
    ),
    ...p.relations.map(
      (r) =>
        finding(r.from).answer +
        ' → ' +
        r.kind +
        ' → ' +
        finding(r.to).answer +
        '（' +
        (r.status === 'confirmed' ? '已确认' : '待审核') +
        '） ' +
        r.reason,
    ),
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
    case 'evidence':
    case 'relations':
    case 'results':
      page = a;
      showNav = false;
      render();
      $('.scroller')?.scrollTo(0, 0);
      return;
    case 'projects':
      return popup(
        '切换项目',
        `${projects.map((x) => `<button class="row line" data-act="switch" data-id="${x.id}"><strong>${e(x.name)} ${x.demo ? ' · 示例' : ''}</strong>${x.id === p.id ? ico('Check') : ''}</button>`).join('')}<div class="actions">${btn('new', 'FolderPlus', '新建项目', 'primary') + btn('sample', 'Layers', '新建证据示例', 'button')}</div>`,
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
    case 'child':
    case 'add':
      parentId = a === 'child' ? id : null;
      return branchForm();
    case 'editBranch':
      return branchForm(find(id));
    case 'close':
      return modal.close();
    case 'status':
      await save('branch.status', { branchId: active, state: id });
      return detail(active);
    case 'finish':
      return findingForm(id);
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
      <h3>对照结果核对进度</h3><p>支线右下角可继续分支。在对话中选择「查看输出」，收录相关轮次。点步骤只会打开详情，核对后填写依据再确认，可随时撤销，已汇入的快照除外。</p>
      <h3>带着结论回来</h3><p>同一条结论可以引用多轮对话、对应多个步骤。「结论关系」显示版本变化和冲突。选中「作为本支线收尾结论」后即可汇入主线，复制后由你发送到原对话。</p>
      <h3>语音输入</h3><p>点输入框右侧的麦克风说普通话，点「完成」填入光标处。选中文字可替换，按 Esc 取消听写。每次最多 60 秒，结束后可修改或撤销。Mac 独立窗口使用本机识别，浏览器可能使用在线语音服务。</p>
      <h3>快捷操作</h3><p>拖动画布平移，用底部控件缩放。按 Esc 关闭窗口。数据保存在本机，可导出 Markdown。</p>`,
      );
    case 'codex':
    case 'chooseFork':
    case 'bind':
    case 'attach':
    case 'branchHistory': {
      attachId = a === 'attach' ? id : null;
      draft = a === 'chooseFork' ? Object.fromEntries(new FormData(modal.querySelector('form'))) : null;
      bindingId =
        a === 'bind' || a === 'branchHistory'
          ? id
          : a === 'attach'
            ? find(id).parentId
            : a === 'chooseFork'
              ? parentId
              : null;
      if (!cli) return popup('连接 Codex', '<p>请安装 Codex CLI 并登录，然后重启工作台。</p>');
      if (a === 'bind' || !(bindingId ? find(bindingId) : p).thread) return pick('threads');
      return pick('turns', '', null, bindingId);
    }
    case 'first':
    case 'next':
      return pick(
        picker.type,
        picker.query,
        a === 'first' ? null : picker.nextCursor,
        picker.branchId,
        picker.citation,
      );
    case 'link':
      if (picker.citation) return pick('turns', '', null, null, picker.rows[id]);
      await save('link', { threadId: picker.rows[id].id, branchId: bindingId });
      return pick('turns', '', null, bindingId);
    case 'anchor':
      parentId = picker.branchId;
      picker.anchor = picker.rows[id];
      if (attachId) {
        const b = find(attachId);
        return popup(
          '关联已有支线',
          `<form data-job="fork"><h3>${e(b.title)}</h3><p>${e(b.goal)}</p>
        <div class="note">分叉点　${e(picker.anchor.prompt)}</div>
        <p class="hint">将保留已有步骤并创建独立的 Codex 对话，仍使用上级对话的工作目录。不会自动发消息。</p>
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
    default:
      return extraAction(a, id);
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
          ? await save('fork', {
              ...fields,
              branchId: picker.branchId,
              attachId,
              turn: picker.anchor.id,
              cursor: picker.cursor,
            })
          : await save('branch.add', {
              ...fields,
              parentId,
              tasks: fields.step?.trim() ? [fields.step] : [],
            });
      page = 'map';
      showNav = false;
      render();
      if (job === 'fork') return detail(id);
      modal.close();
      document
        .querySelector('.branch[data-node="' + id + '"]')
        ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      return;
    }
    case 'search':
      return pick('threads', fields.query, null, null, picker.citation);
    case 'editBranch':
      await save('branch.edit', { branchId: active, ...fields });
      return detail(active);
    case 'step':
      await save('task.add', { branchId: active, ...fields });
      detail(active);
      modal.querySelector('input[name=text]').focus();
      return;
    case 'merge':
      return decision(await save('merge', { ids: data.getAll('cards'), text: fields.text }));
    default:
      return extraSubmit(job, fields, data);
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

const finding = (id) => p.findings.find((f) => f.id === id);
const related = (f) => p.relations.filter((r) => r.from === f.id || r.to === f.id);
const outdated = (f) =>
  related(f).some((r) => r.to === f.id && r.status === 'confirmed' && ['纠正', '覆盖'].includes(r.kind));
const refType = (s) => (s.demo ? '示例对话' : s.table || s.localTable ? '数据表' : 'Codex');
function sourceRow(s) {
  const count = p.findings.filter((f) => f.sourceIds.includes(s.id)).length;
  return `<button class="row" data-act="source" data-id="${s.id}"><small>${refType(s)} · ${e(s.citedName || find(s.branchId)?.title || '主线')} · ${count} 条结论</small><strong>${e(s.prompt)}</strong></button>`;
}
function findingRow(f) {
  const branch = find(f.branchId),
    n = related(f).length;
  const state = outdated(f)
    ? '已被修订'
    : branch.state === 'done' && branch.currentId === f.id
      ? '收尾结论'
      : '阶段结论';
  return `<button class="row frow" data-act="finding" data-id="${f.id}">
 <small>${e(branch.title)} · ${state}</small><strong>${e(f.question)}</strong>
 <p>${e(f.answer)}</p>
 <small>${f.sourceIds.length} 个来源　${f.taskIds.length} 个步骤　${n} 条关系</small></button>`;
}
function sourcesView() {
  return `<div class="scroller"><section class="list">
 <div class="line"><h2>对话与证据</h2>${btn('importTable', 'Upload', '导入表格', 'button')}</div>
 <h4>已关联对话</h4><div class="actions">${btn('codex', 'MessagesSquare', p.thread ? '主线对话' : '关联主线对话', 'button')}${btn('cite', 'Link2', '从其他对话收录', 'button')}
 ${p.branches
   .filter((b) => b.thread)
   .map((b) => btn('branchHistory', 'MessagesSquare', b.title, 'button parentLink', b.id))
   .join('')}</div>
 <h3>已收录的来源</h3>
 ${p.sources.map(sourceRow).join('') || `<p>在对话里查看某轮输出，再选「收录为证据」。</p>${p.demo ? btn('sample', 'Layers', '新建带数据表的示例', 'inline') : ''}`}
 </section></div>`;
}
function findingsView() {
  return `<div class="scroller"><section class="list">
 <div class="line"><h2>结论库</h2>${btn('newFinding', 'Plus', '记录结论', 'primary')}</div>
 ${p.findings.slice().reverse().map(findingRow).join('') || '<p>从支线详情或证据页记录一条结论。</p>'}
 <div class="actions">${btn('relations', 'Waypoints', '查看关系', 'button')}${btn('merge', 'GitMerge', '汇入主线', 'button')}</div>
 ${history()}</section></div>`;
}
function relationRow(r) {
  const node = (f) =>
    `<button data-act="finding" data-id="${f.id}"><small>${e(find(f.branchId).title)}</small><strong>${e(f.answer)}</strong></button>`;
  return `<div class="edgeEntry">
  <div class="edgePath">${node(finding(r.from))}<span class="direction ${r.kind === '冲突' ? 'conflict' : ''}">${e(r.kind)}<b>${r.kind === '冲突' ? '↔' : '→'}</b></span>${node(finding(r.to))}</div>
  <p>${e(r.reason)}</p><div class="actions">
  ${r.status === 'proposed' ? btn('accept', 'Check', '采纳建议', 'primary', r.id) + btn('reject', 'X', '忽略', 'button', r.id) : '<small>已确认</small>' + btn('removeEdge', '', '移除关系', 'inline', r.id)}
  </div></div>`;
}
function relationsView() {
  const pending = p.relations.filter((r) => r.status === 'proposed'),
    confirmed = p.relations.filter((r) => r.status === 'confirmed');
  return `<div class="scroller"><section class="list">
 <div class="line"><h2>结论关系</h2>${btn('newEdge', 'Plus', '建立关系', 'primary')}</div>
 <div class="note line"><span>让 Codex 比较结论，找出需要核对的变化。</span>${btn('review', 'Sparkles', '用 Skill 审阅', 'button')}</div>
 ${pending.length ? '<h3>待审核</h3>' + pending.map(relationRow).join('') : ''}
 <h3>已确认 · ${confirmed.length}</h3>
 ${confirmed.map(relationRow).join('') || '<p>选择两条结论，说明哪一条纠正、覆盖或支持了另一条。</p>'}
 ${p.demo && !p.relations.length ? btn('sample', 'Layers', '新建带结论关系的示例', 'inline') : ''}
 </section></div>`;
}
function showFinding(id) {
  const f = finding(id),
    b = find(f.branchId);
  popup(
    '结论详情',
    `${btn('detail', 'GitBranch', b.title, 'inline parentLink', b.id)}
 <h2>${e(f.question)}</h2><p class="answer">${e(f.answer)}</p>
 ${f.evidence ? evidence(f.evidence) : ''}${f.remaining ? `<p>尚待解决　${e(f.remaining)}</p>` : ''}
 ${f.taskIds.length ? `<section class="section"><h4>对应步骤</h4>${steps({ ...b, tasks: b.tasks.filter((t) => f.taskIds.includes(t.id)) })}</section>` : ''}
 <section class="section"><h4>证据来源</h4>${
   p.sources
     .filter((s) => f.sourceIds.includes(s.id))
     .map(sourceRow)
     .join('') || '<p class="hint">未关联对话或表格</p>'
 }</section>
 <section class="section"><div class="line"><h4>与其他结论的关系</h4>${btn('newEdge', 'Plus', '建立关系', 'inline', id)}</div>${related(f).map(relationRow).join('')}</section>`,
    true,
  );
}
function newEdge(id) {
  if (p.findings.length < 2) return popup('建立关系', '<p>需要先记录至少两条结论。</p>');
  const options = (selected) =>
    p.findings
      .map(
        (f, i) =>
          `<option value="${f.id}" ${selected === f.id ? 'selected' : ''}>${i + 1} · ${e(f.answer.slice(0, 110))}</option>`,
      )
      .join('');
  const left = id || p.findings.at(-1).id;
  popup(
    '建立结论关系',
    `<form data-job="edge">
 <label class="field">这条结论<select name="fromId">${options(left)}</select></label>
 <label class="field">如何影响另一条结论<select name="kind">${['纠正', '覆盖', '冲突', '包含', '补充', '支持'].map((label) => `<option>${label}</option>`).join('')}</select></label>
 <label class="field">另一条结论<select name="toId">${options(p.findings.find((f) => f.id !== left).id)}</select></label>
 ${field('判断依据', 'reason', '', '两次验证哪里不同？哪个结果应该保留？', 800, true)}
 <p class="hint">确认纠正或覆盖后，旧结论仍可查阅，但不能再次作为当前结论汇入。</p>${submit('确认关系')}</form>`,
  );
}
function findingForm(id, sourceId = null, taskId = null) {
  const b = find(id);
  active = id;
  if (!b || b.merged) return chooseBranch(sourceId);
  const checkboxes = (name, items, selected) =>
    items
      .map(
        ([key, label]) =>
          `<label class="refCheck"><input type="checkbox" name="${name}" value="${key}" ${selected === key ? 'checked' : ''}>${e(label)}</label>`,
      )
      .join('');
  popup(
    '记录结论',
    `<form data-job="finding">
 ${field('解决了什么问题？', 'question', b.tasks.find((x) => x.id === taskId)?.text || b.title, '', 280)}
 ${field('得出了什么结论？', 'finding', '', '写下结论和适用条件', 3000, true)}
 ${
   b.tasks.length
     ? `<h4>对应步骤 · 可多选</h4>${checkboxes(
         'tasks',
         b.tasks.map((t) => [t.id, t.text]),
         taskId,
       )}`
     : ''
 }
 <h4>来源 · 可选多轮对话或表格</h4>
 ${
   checkboxes(
     'sources',
     p.sources.map((s) => [
       s.id,
       (s.citedName || find(s.branchId)?.title || refType(s)) + ' · ' + s.prompt.slice(0, 84),
     ]),
     sourceId,
   ) || '<p class="hint">在「对话与证据」先收录来源，也可填写下面的证据。</p>'
 }
 <details class="more"><summary>补充证据和未解决的问题</summary>
 ${field('其他证据', 'evidence', '', '实验链接或记录', 1500, false, true)}
 ${field('还有什么没解决？', 'remaining', '', '写下需要验证的限制', 1500, true, true)}</details>
 <label class="refCheck final"><input name="final" type="checkbox">作为本支线收尾结论，完成支线</label>
 <p class="hint">原有结论会保留。选择对应步骤不会替你核对完成情况。</p>
 ${submit('保存结论')}</form>`,
    true,
  );
}
function chooseBranch(sourceId = null) {
  selectedRef = sourceId;
  popup(
    '选择要记录结论的支线',
    p.branches
      .filter((b) => !b.merged)
      .map((b) => btn('whichBranch', 'GitBranch', b.title, 'row', b.id))
      .join('') || btn('add', 'Plus', '新建支线', 'primary'),
  );
}
function stepDialog(id) {
  const b = p.branches.find((x) => x.tasks.some((t) => t.id === id)),
    task = b.tasks.find((t) => t.id === id);
  taskContext = { branchId: b.id, taskId: id };
  const refs = forStep(task);
  popup(
    '核对步骤',
    `${btn('detail', 'GitBranch', b.title, 'inline parentLink', b.id)}
 <h2>${e(task.text)}</h2><div class="note">${task.done ? '已人工核对　' + e(task.basis || '未记录核对依据') : refs.length ? '已有相关结论，仍待核对' : '待核对'}</div>
 ${refs.map(findingRow).join('')}
 ${
   b.merged
     ? ''
     : `<div class="actions">${btn('stepFinding', 'Plus', '补充结论', 'button')}
 ${task.done ? btn('reopen', 'RotateCw', '撤销完成', 'button') : ''}
 ${refs.length || task.done ? '' : btn('deleteTask', 'Trash2', '删除步骤', 'inline', id)}</div>
 ${
   task.done
     ? ''
     : `<form data-job="verify">
 ${field('核对依据', 'basis', '', '你检查了什么，为什么认为这一步已完成？', 600, true)}
 ${submit('确认这一步已完成')}</form>`
 }`
 }
 ${task.history?.length ? `<details class="more"><summary>变更记录</summary>${task.history.map((h) => `<p>${date(h.time)} · ${h.done ? '核对完成　' + e(h.basis) : '撤销完成'}</p>`).join('')}</details>` : ''}`,
    true,
  );
}
async function showOutput(index, sourceId = null, cursor = null) {
  const source = p.sources.find((s) => s.id === sourceId);
  const branchId = source ? source.branchId : picker.branchId;
  const turn = source ? source.turnId : picker.rows[index].id;
  const citedThreadId = source ? (source.citedName ? source.threadId : null) : picker.citation?.id;
  const threadId = citedThreadId || (branchId ? find(branchId) : p).thread?.id;
  const saved = source || p.sources.find((s) => turn && s.turnId === turn && s.threadId === threadId);
  const prompt = source ? source.prompt : picker.rows[index].prompt;
  const extras = saved ? p.findings.filter((f) => f.sourceIds.includes(saved.id)) : [];
  popup(saved?.table ? '数据表' : '对话输出', `<p>读取中…</p>`, true);
  let body = '',
    next = null;
  if (source?.table)
    body = renderOutput(source.table, source.prompt.toLowerCase().endsWith('.tsv') ? 'tsv' : 'csv');
  else if (source?.demo)
    body = renderItem({ kind: 'answer', title: '模拟回复 · 示例数据', body: source.output });
  else {
    try {
      const response = await api('items', { branchId, turn, cursor, citedThreadId });
      body = response.items.map(renderItem).join('') || '<p>本页没有可显示的文本。</p>';
      next = response.nextCursor;
    } catch (error) {
      body = `<p class="error">${e(error.message)}</p>`;
    }
  }
  if (!modal.open) return;
  outputPage = { index, sourceId, next };
  popup(
    saved?.table ? '数据表' : '对话输出',
    `<h3>${e(prompt)}</h3>
 <div class="actions">${!source ? btn('backTurns', 'ArrowLeft', '返回轮次', 'button') : ''}
 ${saved ? btn('fromSource', 'FileCheck2', '提炼结论', 'primary', saved.id) : btn('pin', 'Link2', '收录为证据', 'primary', index)}
 ${!source && !picker.citation && picker.rows[index].status === 'completed' ? btn('anchor', 'GitFork', '从这里分叉', 'button', index) : ''}
 ${source && !extras.length ? btn('unpin', 'Trash2', '移除来源', 'inline', source.id) : ''}</div>
 ${body}${next ? btn('moreItems', 'ArrowDown', '下一页输出', 'button') : ''}
 ${cursor ? btn('firstItems', 'RotateCw', '回到开头', 'button') : ''}
 ${extras.length ? '<h4>这份证据支持的结论</h4>' + extras.map(findingRow).join('') : ''}`,
    true,
  );
}
async function extraAction(a, id) {
  switch (a) {
    case 'cite':
      if (!cli) return popup('连接 Codex', '<p>请安装 Codex CLI 并登录，然后重启工作台。</p>');
      return pick('threads', '', null, null, {});
    case 'sample': {
      const proj = await api('sample');
      page = 'map';
      zoom = 1;
      modal.close();
      return load(proj.id);
    }
    case 'output':
      return showOutput(id);
    case 'source':
      return showOutput(null, id);
    case 'moreItems':
    case 'firstItems':
      return showOutput(
        outputPage.index,
        outputPage.sourceId,
        a === 'moreItems' ? outputPage.next : null,
      );
    case 'backTurns':
      return pick('turns', '', picker.cursor, picker.branchId, picker.citation);
    case 'pin': {
      await save('pin', {
        turn: picker.rows[id].id,
        branchId: picker.branchId,
        citedThreadId: picker.citation?.id,
      });
      return showOutput(id);
    }
    case 'unpin':
      return popup(
        '移除来源',
        `<form data-job="unpin"><input type="hidden" name="sourceId" value="${id}"><p>仅从项目中移除，不会删除原始对话或文件。</p>${submit('确认移除')}</form>`,
      );
    case 'importTable':
      active = id || null;
      return popup(
        '导入数据表',
        `<form data-job="upload"><label class="field">CSV 或 TSV 文件<input type="file" name="file" required accept=".csv,.tsv"></label><p class="hint">支持 UTF-8 编码，最多 60 KB。保存一份本地副本，不会上传或跟随原文件变化。</p>${submit('导入并预览')}</form>`,
      );
    case 'stepInfo':
      return stepDialog(id);
    case 'stepFinding':
      return findingForm(taskContext.branchId, null, taskContext.taskId);
    case 'reopen':
      await save('task.edit', { ...taskContext, done: false });
      return stepDialog(taskContext.taskId);
    case 'deleteTask':
      return popup(
        '删除步骤',
        `<form data-job="removeTask"><p>确认删除这一步及其核对记录？</p>${submit('确认删除')}</form>`,
      );
    case 'newFinding':
      return chooseBranch();
    case 'whichBranch':
      return findingForm(id, selectedRef);
    case 'fromSource':
      return chooseBranch(id);
    case 'finding':
      return showFinding(id);
    case 'newEdge':
      return newEdge(id);
    case 'branchEdges':
      return popup(
        '结论关系',
        '<h3>' + e(find(id).title) + '</h3>' + branchEdges(find(id)).map(relationRow).join(''),
        true,
      );
    case 'removeEdge':
    case 'reject':
    case 'accept':
      if (a === 'removeEdge')
        return popup(
          '移除关系',
          `<form data-job="removeEdge"><input name="edgeId" type="hidden" value="${id}"><p>只移除这条关系，两条结论都会保留。</p>${submit('确认移除')}</form>`,
        );
      await save('relation.review', { edgeId: id, accept: a === 'accept' });
      modal.close();
      return;
    case 'review': {
      const prompt = `请用 $coding-branch 审阅「${p.name}」项目（ID ${p.id}）的结论。检查哪些纠正或覆盖了旧结论，哪些互相冲突、包含、补充或支持。注明范围、证据和判断依据，证据不足时标成待核对。请通过 propose_relation 把新关系作为建议提交给我审核。`;
      return popup(
        '交给 Codex 审阅',
        `<p>在已安装 CodingBranch 插件的 Codex 对话里发送这段话，之后回这里审核建议。</p><textarea readonly id="reviewPrompt">${e(prompt)}</textarea><div class="actions">${btn('copyReview', 'Copy', '复制审阅请求', 'primary')}${p.thread ? link(p.thread) : ''}</div><p class="hint">本地插件需要更新至 0.2.0。这里只复制请求，不会自动发送对话或调用模型。</p>`,
      );
    }
    case 'copyReview': {
      const field = $('#reviewPrompt');
      field.select();
      try {
        await navigator.clipboard.writeText(field.value);
        modal.close();
        tell('已复制审阅请求');
      } catch {
        field.focus();
        field.select();
      }
      return;
    }
  }
}
async function extraSubmit(job, fields, data) {
  switch (job) {
    case 'unpin':
      await save('source.remove', fields);
      break;
    case 'verify':
      await save('task.edit', { ...taskContext, done: true, basis: fields.basis });
      return stepDialog(taskContext.taskId);
    case 'removeTask':
      await save('task.remove', taskContext);
      return detail(taskContext.branchId);
    case 'upload': {
      const file = fields.file;
      if (file.size > 60000) throw Error('请选择不超过 60 KB 的表格');
      const table = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      const id = await save('source.table', { branchId: active, name: file.name, table });
      return showOutput(null, id);
    }
    case 'finding': {
      const id = await save(fields.final ? 'branch.finish' : 'finding.add', {
        branchId: active,
        ...fields,
        sourceIds: data.getAll('sources'),
        taskIds: data.getAll('tasks'),
      });
      return showFinding(id);
    }
    case 'edge':
      await save('relation.add', fields);
      modal.close();
      return act('relations');
    case 'removeEdge':
      await save('relation.review', { ...fields, accept: false });
      break;
  }
  modal.close();
}
