// Render only text, fenced code and tabular data. Never evaluate markup from a conversation.
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
export function parseGrid(source, separator = ',') {
  const rows = [];
  let row = [],
    value = '',
    quoted = false;
  source = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"' && quoted && source[i + 1] === '"') {
      value += '"';
      i++;
    } else if (c === '"' && (quoted || value === '')) quoted = !quoted;
    else if (!quoted && (c === separator || c === '\n')) {
      row.push(value);
      value = '';
      if (c === '\n') {
        rows.push(row);
        row = [];
      }
    } else value += c;
  }
  if (value || row.length) rows.push([...row, value]);
  return rows;
}
function table(rows) {
  if (!rows.length) return '';
  const columns = Math.max(...rows.slice(0, 201).map((r) => r.length));
  const row = (r, tag) =>
    '<tr>' +
    r
      .slice(0, 40)
      .map((x) => '<' + tag + '>' + esc(x) + '</' + tag + '>')
      .join('') +
    '</tr>';
  return `<div class="gridPreview"><table><thead>${row(rows[0], 'th')}</thead><tbody>${rows
    .slice(1, 201)
    .map((r) => row(r, 'td'))
    .join(
      '',
    )}</tbody></table></div>${rows.length > 201 || columns > 40 ? '<small>预览最多显示 200 行和 40 列</small>' : ''}`;
}
const cells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((x) => x.trim().replaceAll('\\|', '|'));
export function renderOutput(value, mode = '') {
  if (mode === 'csv' || mode === 'tsv') return table(parseGrid(value, mode === 'csv' ? ',' : '\t'));
  const lines = value.replace(/\r\n?/g, '\n').split('\n');
  let out = '',
    plain = [];
  function flush() {
    if (plain.length)
      out +=
        '<div class="prose">' +
        esc(plain.join('\n')).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>') +
        '</div>';
    plain = [];
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const fence = l.trim().match(/^```(\w*)/);
    if (fence) {
      flush();
      const body = [];
      while (++i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i]);
      const type = fence[1].toLowerCase();
      out += ['csv', 'tsv'].includes(type)
        ? renderOutput(body.join('\n'), type)
        : '<pre>' + esc(body.join('\n')) + '</pre>';
    } else if (
      l.includes('|') &&
      lines[i + 1]?.includes('|') &&
      cells(lines[i + 1]).every((x) => /^:?-{2,}:?$/.test(x))
    ) {
      flush();
      const rows = [cells(l)];
      i++;
      while (lines[i + 1]?.includes('|')) rows.push(cells(lines[++i]));
      out += table(rows);
    } else if (l.includes('\t') && lines[i + 1]?.includes('\t')) {
      flush();
      const rows = [l.split('\t')];
      while (lines[i + 1]?.includes('\t')) rows.push(lines[++i].split('\t'));
      out += table(rows);
    } else plain.push(l);
  }
  flush();
  return out;
}
export function renderItem(it) {
  if (it.kind === 'answer' || it.kind === 'user')
    return `<section class="outputItem"><b>${esc(it.title)}</b>${renderOutput(it.body)}</section>`;
  return `<details class="toolOutput"><summary>${esc(it.title)}</summary>${it.command ? '<pre>' + esc(it.command) + '</pre>' : ''}${renderOutput(it.body)}</details>`;
}
