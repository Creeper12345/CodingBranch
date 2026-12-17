import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { openStore, check } from '../plugins/coding-branch/store.mjs';
import { version, codexAction } from './codex.js';
import { pathToFileURL } from 'node:url';

const assets = new Map([
  ['/', 'text/html'],
  ['/voice.js', 'text/javascript'],
  ['/output.js', 'text/javascript'],
  ['/extra.css', 'text/css'],
  ['/app.js', 'text/javascript'],
  ['/icons.js', 'text/javascript'],
  ['/style.css', 'text/css'],
  ['/mark.svg', 'image/svg+xml'],
]);

async function payload(req) {
  check(
    req.headers['x-codingbranch'] === '1' && req.headers['content-type'] === 'application/json',
    '请求无效',
    403,
  );
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    check(body.length < 180000, '请求过大', 413);
  }
  let a;
  try {
    a = JSON.parse(body);
  } catch {
    check(false, 'JSON 格式错误');
  }
  check(a && typeof a.type === 'string', '缺少操作类型');
  return a;
}

export function server(store = openStore()) {
  const cli = version();
  const app = http.createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      const host = req.headers.host;
      check(
        ['127.0.0.1', 'localhost'].some((h) => host === h + ':' + req.socket.localPort),
        '仅限本机访问',
        403,
      );
      check(!req.headers.origin || req.headers.origin === 'http://' + host, '来源无效', 403);
      if (req.method === 'GET' && assets.has(req.url)) {
        res.setHeader('Content-Type', assets.get(req.url) + '; charset=utf-8');
        return res.end(
          await readFile(
            new URL('../public' + (req.url === '/' ? '/index.html' : req.url), import.meta.url),
          ),
        );
      }
      check(req.method === 'POST' && req.url === '/api', '找不到资源', 404);
      const a = await payload(req);
      if (a.type === 'list') return json({ projects: store.list(), cli });
      if (a.type === 'get') return json(store.read(a.id));
      if (a.type === 'sample') return json(store.sample());
      if (a.type === 'new') return json(store.create(a));
      if (['threads', 'turns', 'link', 'fork', 'items', 'pin'].includes(a.type))
        return json(await codexAction(store, a));
      check(
        !a.from && !['project.link', 'branch.link', 'source.pin'].includes(a.type),
        '请通过对话选择器关联',
      );
      return json(store.edit(a.id, a.revision, a));
    } catch (e) {
      const msg = e.message.includes('active writer')
        ? '该对话正在另一端打开。请在原窗口继续，或等它释放后再重试。'
        : e.message;
      json({ error: msg }, e.status || 500);
    }
  });
  app.on('close', () => store.close());
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = server();
  app.listen(Number(process.env.PORT || 4317), '127.0.0.1', () => {
    console.log('CodingBranch  http://127.0.0.1:' + app.address().port);
  });
}

if (process.env.CODINGBRANCH_WINDOW === '1') {
  process.stdin.resume();
  process.stdin.once('end', () => process.exit(0));
}
