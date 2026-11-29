import { chromium } from '/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright/index.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const root = path.dirname(fileURLToPath(import.meta.url));
const pngDir = path.join(root, 'png'); fs.mkdirSync(pngDir, { recursive: true });
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const dest = path.join(root, path.normalize(u.pathname).replace(/^\/+/, '') || 'app.html');
  if (!dest.startsWith(root) || !fs.existsSync(dest) || fs.statSync(dest).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': mime[path.extname(dest)] || 'application/octet-stream' }); fs.createReadStream(dest).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars'] });
const shots = [['clubs', '1-clubs-overzicht'], ['nieuw', '2-club-aanmaken'], ['features', '3-club-features'], ['betalingen', '4-betalingen'], ['ai', '5-platform-ai'], ['dash', '6-dashboard-tegels']];
for (const [s, f] of shots) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  await p.goto(`${base}/app.html?screen=${s}`, { waitUntil: 'networkidle' });
  await p.evaluate(async () => { document.documentElement.setAttribute('data-shot', '1'); await document.fonts.ready; });
  await p.waitForTimeout(150);
  await p.locator('.app').screenshot({ path: path.join(pngDir, f + '.png') });
  console.log('wrote', f); await p.close();
}
const o = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
await o.goto(`${base}/overzicht.html`, { waitUntil: 'networkidle' }); await o.waitForTimeout(300);
await o.screenshot({ path: path.join(pngDir, 'overzicht.png'), fullPage: true }); console.log('wrote overzicht');
await browser.close(); server.close();
