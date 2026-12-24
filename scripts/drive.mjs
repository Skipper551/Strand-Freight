// Keeps one Chrome open on the built game and runs snippets sent to it, for playtesting by script.
//   node scripts/drive.mjs 9333 &
//   curl -s localhost:9333 -d 'await page.click("text=New network"); return await page.title()'
// In a snippet: page (Playwright), shot(name), at(id) for screen position, line([ids or [x,y]]) to click points in turn.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const port = +(process.argv[2] ?? 9333);
const web = port + 1000;
const srv = spawn('npx', ['vite', 'preview', '--port', String(web), '--strictPort', '--bypass-lock', ...(process.env.OUT ? ['--outDir', process.env.OUT] : [])], { stdio: 'ignore', detached: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await b.newPage({ viewport: { width: 1440, height: 860 } });
const errs = [];
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
page.on('pageerror', (e) => errs.push(String(e)));
for (let i = 0; i < 40; i++) {
  try { await page.goto(`http://localhost:${web}/`); break; } catch { await new Promise((r) => setTimeout(r, 150)); }
}
const shot = async (n) => { await page.screenshot({ path: `shots/${n}.png` }); return `shots/${n}.png`; };
const at = (q) => page.evaluate((v) => { const l = Array.isArray(v) ? { x: v[0], y: v[1] } : game.locate(v); return [view.sx(l.x), view.sy(l.y)]; }, q);
// Clicks each place id or map cell in turn. They must be on screen.
const line = async (pts) => {
  for (const q of pts) {
    const [x, y] = await at(q);
    await page.mouse.move(x, y, { steps: 3 });
    await page.waitForTimeout(150);
    await page.mouse.click(x, y);
  }
};
const AF = Object.getPrototypeOf(async () => {}).constructor;
http.createServer((q, r) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', async () => {
    if (body.trim() === 'quit') { r.end('bye\n'); await b.close(); process.kill(-srv.pid); process.exit(0); }
    try {
      const v = await new AF('page', 'shot', 'at', 'line', body)(page, shot, at, line);
      r.end((typeof v === 'string' ? v : JSON.stringify(v) ?? 'ok') + (errs.length ? `\nPAGE ERRORS: ${errs.splice(0).slice(0, 3).join(' | ')}` : '') + '\n');
    } catch (e) { r.end(`ERR ${String(e).slice(0, 400)}\n`); }
  });
}).listen(port, () => console.log('ready'));
