// node preview/shot.js <page relative to repo root> <out.png> <w> <h>
const http = require('http'), path = require('path'), fs = require('fs');
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node-tools/node_modules/playwright')); }
const ROOT = path.resolve(__dirname, '../..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };
(async () => {
  const [page, out, w, h] = process.argv.slice(2);
  const srv = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); }).listen(0);
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: +w, height: +h } });
  pg.on('pageerror', e => { console.error('PAGE ERROR', e.message); process.exitCode = 2; });
  pg.on('console', m => m.type() === 'error' && console.error('console:', m.text()));
  await pg.goto(`http://127.0.0.1:${srv.address().port}/${page}`); await pg.waitForFunction(() => window.done, null, { timeout: 30000 });
  await pg.screenshot({ path: out }); await b.close(); srv.close();
})();
