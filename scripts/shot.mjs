// Drives the built game in Chrome through the first delivery. Usage: node scripts/shot.mjs [seed]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const seed = process.argv[2] ?? '1';
const port = 4100 + Math.floor(Math.random() * 800);
const srv = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--bypass-lock', ...(process.env.OUT ? ['--outDir', process.env.OUT] : [])], { stdio: 'ignore', detached: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
  const errs = [];
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  p.on('pageerror', (e) => errs.push(String(e)));
  for (let i = 0; i < 40; i++) {
    try { await p.goto(`http://localhost:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  await p.waitForSelector('.title');
  await p.waitForTimeout(700);
  await p.screenshot({ path: 'shots/1-title.png' });
  await p.fill('.seed input', seed);
  await p.click('text=New network');
  await p.waitForTimeout(3200);
  await p.screenshot({ path: 'shots/2-start.png' });
  // The order above the first settlement, clicked on the map.
  const tag = await p.evaluate(() => view.tags.map((t) => [t.x + 11, t.y + 11])[0]);
  await p.mouse.click(...tag);
  await p.waitForTimeout(1200);
  const at = (id) => p.evaluate((q) => { const l = game.locate(q); return [view.sx(l.x), view.sy(l.y)]; }, id);
  const [x0, y0] = await at(await p.evaluate(() => game.draft.src));
  const [x1, y1] = await at(await p.evaluate(() => game.draft.dst));
  // One waypoint off to the side, then the destination.
  await p.mouse.click(x0 + (x1 - x0) * 0.5 + 10, y0 + (y1 - y0) * 0.5 - 70);
  await p.mouse.move(x1 - 60, y1 - 30, { steps: 4 });
  await p.waitForTimeout(400);
  await p.screenshot({ path: 'shots/3-draw.png' });
  await p.mouse.move(x1, y1, { steps: 3 });
  await p.mouse.click(x1, y1);
  await p.waitForTimeout(500);
  await p.screenshot({ path: 'shots/4-plan.png' });
  await p.keyboard.press('Enter');
  await p.waitForTimeout(6000);
  await p.screenshot({ path: 'shots/5-moving.png' });
  await p.keyboard.press('4');
  await p.waitForFunction(() => game.sim.s.stats.delivered > 0, null, { timeout: 60000 });
  await p.waitForTimeout(900);
  await p.screenshot({ path: 'shots/6-first.png' });
  console.log(await p.evaluate(() => JSON.stringify({ min: game.sim.min - 480, delivered: game.sim.s.stats.delivered, trust: game.sim.s.places[1].trust, log: game.sim.s.log.map((l) => l.text) })));
  console.log('errors:', errs.length ? errs.slice(0, 4) : 'none');
} finally {
  await b.close();
  process.kill(-srv.pid);
}
