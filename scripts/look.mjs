// Opens a saved game in Chrome and takes screenshots.  node scripts/look.mjs <save.json> <prefix> "<snippet>"
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [file, prefix, code] = process.argv.slice(2);
const port = 11000 + Math.floor(process.pid % 900);
const srv = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--bypass-lock', ...(process.env.OUT ? ['--outDir', process.env.OUT] : [])], { stdio: 'ignore', detached: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await b.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const errs = [];
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
page.on('pageerror', (e) => errs.push(String(e)));
for (let i = 0; i < 120; i++) {
  try { await page.goto(`http://localhost:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 150)); }
}
if (file !== '-') {
  await page.evaluate(([t]) => localStorage.setItem('strand-freight-2.save', t), [readFileSync(file, 'utf8')]);
  await page.reload();
}
await page.waitForTimeout(900);
const shot = (n) => page.screenshot({ path: `shots/${prefix}-${n}.png` });
const AF = Object.getPrototypeOf(async () => {}).constructor;
try {
  const v = await new AF('page', 'shot', code)(page, shot);
  if (v !== undefined) console.log(typeof v === 'string' ? v : JSON.stringify(v));
} catch (e) { console.log('ERR', String(e).slice(0, 600)); }
console.log('errors:', errs.length ? errs.slice(0, 5).join('\n') : 'none');
await b.close();
process.kill(-srv.pid);
