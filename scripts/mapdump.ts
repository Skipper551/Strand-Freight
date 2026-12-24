// Dumps a hillshaded PPM of the terrain, to look at map generation without a browser.
import { writeFileSync } from 'node:fs';
import { generateTerrain, W, H } from '../src/sim/terrain';
import { PLACE_DEFS } from '../src/sim/places';
const out = process.argv[2] ?? '/tmp';
for (const seed of (process.argv[3] ?? '1,2').split(',').map(Number)) {
  const t0 = Date.now();
  const t = generateTerrain(seed);
  const ms = Date.now() - t0;
  const buf = Buffer.alloc(W * H * 3 * 4);
  const col = [[60, 80, 70], [40, 90, 50], [110, 100, 95], [110, 70, 110], [50, 100, 190], [30, 60, 230]];
  for (let y = 0; y < H * 2; y++)
    for (let x = 0; x < W * 2; x++) {
      const i = (y >> 1) * W + (x >> 1);
      let c = col[t.ground[i]].map((v) => v * (0.5 + t.h[i] / 700));
      if (t.ground[i] < 4 && Math.floor(t.h[i] / 25) !== Math.floor(t.h[Math.min(t.h.length - 1, i + 1)] / 25)) c = c.map((v) => v * 1.5);
      for (const s of t.sites) if (Math.hypot(s.x * 2 - x, s.y * 2 - y) < 6) c = [255, 200, 60];
      for (const s of t.pass) if (Math.hypot(s.x * 2 - x, s.y * 2 - y) < 1.2) c = [255, 60, 60];
      const o = (y * W * 2 + x) * 3;
      c.forEach((v, k) => (buf[o + k] = Math.min(255, v)));
    }
  writeFileSync(`${out}/map${seed}.ppm`, Buffer.concat([Buffer.from(`P6 ${W * 2} ${H * 2} 255\n`), buf]));
  const cnt = [0, 0, 0, 0, 0, 0];
  t.ground.forEach((g) => cnt[g]++);
  console.log(seed, ms + 'ms', 'maxH', t.maxH.toFixed(0), 'ground%', cnt.map((c) => ((c / t.h.length) * 100).toFixed(1)).join(' '), t.sites.map((s, i) => `${PLACE_DEFS[i].key}@${s.x | 0},${s.y | 0}/${t.h[(s.y | 0) * W + (s.x | 0)].toFixed(0)}m`).join(' '));
}
