import { makeNoise, Rng } from './rng';
import { FIRST_LAYOUT, PLACE_DEFS } from './places';

export const W = 480;
export const H = 300;
export const N = W * H;
/** metres per cell */
export const CELL_M = 100;

export const enum Ground {
  Open = 0,
  Forest = 1,
  Scree = 2,
  Ruins = 3,
  Shallow = 4,
  Deep = 5,
}
export const GROUND_NAMES = ['Open ground', 'Forest', 'Scree', 'Ruins', 'Shallow water', 'Deep river'];

export interface Terrain {
  seed: number;
  h: Float32Array;
  ground: Uint8Array;
  /** steepness in percent, direction independent */
  slope: Float32Array;
  /** river size 0..1 */
  river: Float32Array;
  /** smoothed river courses for drawing: x, y, size, repeated */
  courses: number[][];
  sites: { x: number; y: number }[];
  pass: { x: number; y: number }[];
  maxH: number;
}

export const idx = (x: number, y: number) => y * W + x;
export const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
export const cellAt = (x: number, y: number) =>
  Math.min(H - 1, Math.max(0, Math.floor(y))) * W + Math.min(W - 1, Math.max(0, Math.floor(x)));

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Bilinear height, for smooth grades along a lane. Cell centres sit at +0.5. */
export function heightAt(t: { h: Float32Array }, x: number, y: number): number {
  const fx = Math.min(W - 1.001, Math.max(0, x - 0.5));
  const fy = Math.min(H - 1.001, Math.max(0, y - 0.5));
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const u = fx - ix;
  const v = fy - iy;
  const i = iy * W + ix;
  const a = t.h[i] + (t.h[i + 1] - t.h[i]) * u;
  const b = t.h[i + W] + (t.h[i + W + 1] - t.h[i + W]) * u;
  return a + (b - a) * v;
}

/** `layout` 1 is how regions were laid out before settlements were spread into clusters. */
export function generateTerrain(seed: number, layout = 2): Terrain {
  const rng = new Rng(seed ^ 0x5f3759df);
  const n1 = makeNoise(seed + 11);
  const n2 = makeNoise(seed + 23);
  const n3 = makeNoise(seed + 37);
  const h = new Float32Array(N);

  // The mountain city sits in a high basin near the top of the map.
  const mc = { x: rng.range(268, 312), y: rng.range(64, 76) };
  const ringN = makeNoise(seed + 51);

  // The pass spirals out of the basin and opens to the south, so its floor stays gentle.
  const side = rng.chance(0.5) ? 1 : -1;
  const a1 = Math.PI / 2 + rng.range(-0.25, 0.25);
  const a0 = a1 - side * rng.range(1.9, 2.3);
  const pass: { x: number; y: number }[] = [];
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = 6 + 82 * Math.pow(t, 0.92);
    const a = a0 + (a1 - a0) * smooth(0, 0.85, t) + 0.1 * Math.sin(t * 9);
    pass.push({ x: mc.x + Math.cos(a) * r, y: mc.y + Math.sin(a) * r * 0.92 });
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      // Region tilts from the north down to the south, so rivers cross east-west traffic.
      let v = 250 - (y / H) * 170;
      v += 72 * n1(x / 92, y / 92, 2) + 26 * n2(x / 34, y / 34, 2) + 3.5 * n3(x / 9, y / 9, 2);
      // Hill country: patches of rough high ground away from the plains.
      const rough = smooth(0.12, 0.6, n2(x / 75 + 40, y / 75 + 9, 2) + (0.35 * (H / 2 - y)) / H);
      v += rough * (60 + 130 * Math.abs(n3(x / 22 + 5, y / 22 + 5, 3)));
      // Northern range on either side of the mountain city.
      const dx = x - mc.x;
      const dy = (y - mc.y) / 0.92;
      const north = smooth(66, 8, y + 14 * n1(x / 40, 3.3)) * smooth(230, 120, Math.abs(dx));
      const ridged = 1 - Math.abs(n3(x / 26, y / 26, 3));
      v += north * 420 * (0.35 + 0.65 * ridged);
      // The ring around the basin.
      const r0 = Math.hypot(dx, dy);
      const r = r0 + 5 * ringN(x / 18, y / 18, 2);
      const outer = r0 + 30 * ringN(x / 44 + 7, y / 44 + 2, 2) + 9 * ringN(x / 13, y / 13 + 4, 2);
      const ring = smooth(17, 32, r) * smooth(84, 38, outer);
      v += ring * 640 * (0.62 + 0.5 * ridged);
      v = v + (430 - v) * smooth(27, 15, r);
      h[i] = v;
    }
  }

  carvePass(h, pass);
  for (let k = 0; k < 2; k++) blur(h, 0.35);

  const sites = placeSites(h, mc, rng, layout);

  const { acc, parent } = drain(h, seed);
  const ground = new Uint8Array(N);
  const river = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = acc[i];
    if (a > 420) {
      const x = i % W;
      const y = (i / W) | 0;
      const deep = a > 4200;
      river[i] = Math.max(river[i], Math.min(1, 0.3 + Math.log2(a / 420) / 7));
      ground[i] = Math.max(ground[i], deep ? Ground.Deep : Ground.Shallow);
      const rad = a > 14000 ? 1 : 0;
      if (deep) {
        for (let yy = -1; yy <= 1; yy++)
          for (let xx = -1; xx <= 1; xx++) {
            if (!inMap(x + xx, y + yy) || (xx === 0 && yy === 0)) continue;
            const j = i + yy * W + xx;
            const g = rad && xx * yy === 0 ? Ground.Deep : Ground.Shallow;
            ground[j] = Math.max(ground[j], g);
            river[j] = Math.max(river[j], g === Ground.Deep ? river[i] * 0.95 : river[i] * 0.5);
          }
      }
    }
  }
  // Streams run in culverts under the places themselves.
  sites.forEach((q, k) => {
    const r = PLACE_DEFS[k].kind === 'city' ? 4.5 : 3;
    for (let y = Math.floor(q.y - r); y <= q.y + r; y++)
      for (let x = Math.floor(q.x - r); x <= q.x + r; x++)
        if (inMap(x, y) && Math.hypot(x + 0.5 - q.x, y + 0.5 - q.y) <= r) {
          ground[idx(x, y)] = Ground.Open;
          river[idx(x, y)] = 0;
        }
  });
  // Rivers cut slightly into the land.
  for (let i = 0; i < N; i++) if (river[i] > 0) h[i] -= 1.5 + 4 * river[i];

  const slope = new Float32Array(N);
  let maxH = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      const xa = Math.max(0, x - 1);
      const xb = Math.min(W - 1, x + 1);
      const ya = Math.max(0, y - 1);
      const yb = Math.min(H - 1, y + 1);
      const gx = (h[idx(xb, y)] - h[idx(xa, y)]) / (xb - xa);
      const gy = (h[idx(x, yb)] - h[idx(x, ya)]) / (yb - ya);
      slope[i] = Math.hypot(gx, gy);
      if (h[i] > maxH) maxH = h[i];
    }

  const g1 = makeNoise(seed + 71);
  const g2 = makeNoise(seed + 83);
  const passD = distToPath(pass, 9);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (ground[i] >= Ground.Shallow) continue;
      let near = 1e9;
      for (const q of sites) near = Math.min(near, Math.hypot(q.x - x, q.y - y));
      const s = slope[i];
      const inPass = passD[i] < 6;
      if (!inPass && (s > 17 + 9 * g1(x / 14, y / 14, 2) || (h[i] > 330 && g1(x / 20 + 9, y / 20, 2) > 0.15)))
        ground[i] = Ground.Scree;
      else if (near > 5 && near < 26 && g2(x / 6, y / 6, 2) > 0.34) ground[i] = Ground.Ruins;
      else if (near > 6 && g1(x / 60 + 3, y / 60 + 7, 2) > 0.42 && g2(x / 5, y / 5, 2) > 0.05) ground[i] = Ground.Ruins;
      else if (near > 5 && !inPass && g2(x / 42 + 31, y / 42 + 13, 3) > 0.08 + s / 90) ground[i] = Ground.Forest;
    }

  return { seed, h, ground, slope, river, courses: traceRivers(acc, parent), sites, pass, maxH };
}

/** Follows each stream down to where it joins another, then rounds off the grid corners. */
function traceRivers(acc: Float32Array, parent: Int32Array): number[][] {
  const fed = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (acc[i] > 420 && parent[i] >= 0) fed[parent[i]] = 1;
  const heads: number[] = [];
  for (let i = 0; i < N; i++) if (acc[i] > 420 && !fed[i]) heads.push(i);
  // Longest rivers first, so tributaries end at the main stream.
  const run = (i: number) => {
    let n = 0;
    for (let c = i; c >= 0; c = parent[c]) n++;
    return n;
  };
  heads.sort((a, b) => run(b) - run(a) || a - b);
  const seen = new Uint8Array(N);
  const out: number[][] = [];
  for (const start of heads) {
    const c: number[] = [];
    for (let i = start; i >= 0; i = parent[i]) {
      c.push((i % W) + 0.5, ((i / W) | 0) + 0.5, Math.min(1, 0.3 + Math.log2(Math.max(1, acc[i] / 420)) / 7));
      if (seen[i]) break;
      seen[i] = 1;
    }
    if (c.length < 9) continue;
    for (let k = 0; k < 4; k++)
      for (let j = 3; j < c.length - 3; j++) if (j % 3 !== 2) c[j] = (c[j - 3] + 2 * c[j] + c[j + 3]) / 4;
    out.push(c);
  }
  return out;
}

function distToPath(path: { x: number; y: number }[], max: number) {
  const d = new Float32Array(N).fill(1e9);
  for (const p of path)
    for (let y = Math.max(0, Math.floor(p.y - max)); y <= Math.min(H - 1, p.y + max); y++)
      for (let x = Math.max(0, Math.floor(p.x - max)); x <= Math.min(W - 1, p.x + max); x++) {
        const i = idx(x, y);
        d[i] = Math.min(d[i], Math.hypot(p.x - x, p.y - y));
      }
  return d;
}

function carvePass(h: Float32Array, pass: { x: number; y: number }[]) {
  const last = pass[pass.length - 1];
  const start = 428;
  const endI = cellAt(last.x, last.y);
  const end = Math.min(h[endI], 235);
  const len: number[] = [0];
  for (let i = 1; i < pass.length; i++) len.push(len[i - 1] + Math.hypot(pass[i].x - pass[i - 1].x, pass[i].y - pass[i - 1].y));
  const L = len[len.length - 1];
  const best = new Float32Array(N).fill(1e9);
  const target = new Float32Array(N);
  const R = 13;
  for (let k = 0; k < pass.length; k++) {
    const p = pass[k];
    const q = pass[Math.min(pass.length - 1, k + 1)];
    const o = pass[Math.max(0, k - 1)];
    const tx = q.x - o.x;
    const ty = q.y - o.y;
    const tl = Math.hypot(tx, ty) || 1;
    const base = start + (end - start) * (len[k] / L);
    for (let y = Math.max(0, Math.floor(p.y - R)); y <= Math.min(H - 1, p.y + R); y++)
      for (let x = Math.max(0, Math.floor(p.x - R)); x <= Math.min(W - 1, p.x + R); x++) {
        const d = Math.hypot(x - p.x, y - p.y);
        const i = idx(x, y);
        if (d < best[i]) {
          best[i] = d;
          // Floor tilts to one side, so the stream leaves room for track beside it.
          const off = ((x - p.x) * -ty + (y - p.y) * tx) / tl;
          target[i] = base + 1.1 * off;
        }
      }
  }
  for (let i = 0; i < N; i++) if (best[i] < R) h[i] += (target[i] - h[i]) * smooth(R, 5, best[i]);
}

function blur(h: Float32Array, k: number) {
  const o = h.slice();
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = idx(x, y);
      h[i] = o[i] * (1 - k) + ((o[i - 1] + o[i + 1] + o[i - W] + o[i + W]) / 4) * k;
    }
}

/** Finds a calm, dry spot near each place's target position and levels it. */
function placeSites(h: Float32Array, mc: { x: number; y: number }, rng: Rng, layout: number) {
  const out: { x: number; y: number }[] = [];
  const home = { x: rng.range(52, 72), y: rng.range(168, 205) };
  for (const d of PLACE_DEFS) {
    let tx: number;
    let ty: number;
    if (d.key === 'cairn') {
      tx = mc.x;
      ty = mc.y;
    } else if (d.key === 'harrow') {
      tx = home.x;
      ty = home.y;
    } else if (d.key === 'selwyn') {
      tx = rng.range(410, 432);
      ty = rng.range(150, 215);
    } else {
      const spot = layout < 2 ? FIRST_LAYOUT[d.key] : d;
      const from = spot.near ? out[PLACE_DEFS.findIndex((q) => q.key === spot.near)] : home;
      const a = rng.range(spot.angle[0], spot.angle[1]);
      const r = rng.range(spot.dist[0], spot.dist[1]);
      tx = from.x + Math.cos(a) * r;
      ty = from.y + Math.sin(a) * r;
    }
    const search = d.kind === 'city' ? 8 : 9;
    let bx = tx;
    let by = ty;
    let bs = 1e9;
    for (let y = Math.floor(ty - search); y <= ty + search; y += 2)
      for (let x = Math.floor(tx - search); x <= tx + search; x += 2) {
        if (x < 14 || y < 14 || x > W - 14 || y > H - 14) continue;
        if (out.some((o) => Math.hypot(o.x - x, o.y - y) < 18)) continue;
        let lo = 1e9;
        let hi = -1e9;
        let sum = 0;
        for (let yy = -4; yy <= 4; yy += 2)
          for (let xx = -4; xx <= 4; xx += 2) {
            const v = h[idx(x + xx, y + yy)];
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
            sum += v;
          }
        // Prefer level ground that stands a little proud, away from water lines.
        const score = hi - lo - 0.8 * (h[idx(x, y)] - sum / 25) + 0.25 * Math.hypot(x - tx, y - ty);
        if (score < bs) {
          bs = score;
          bx = x;
          by = y;
        }
      }
    const R = d.kind === 'city' ? 8 : 5;
    const c = h[idx(bx | 0, by | 0)] + 4;
    for (let y = Math.floor(by - R - 5); y <= by + R + 5; y++)
      for (let x = Math.floor(bx - R - 5); x <= bx + R + 5; x++) {
        if (!inMap(x, y)) continue;
        const dd = Math.hypot(x - bx, y - by);
        h[idx(x, y)] += (c - dd * 0.25 - h[idx(x, y)]) * smooth(R + 5, R - 3, dd);
      }
    out.push({ x: Math.floor(bx) + 0.5, y: Math.floor(by) + 0.5 });
  }
  return out;
}

/** Fills pits so everything drains to the map edge, then counts upstream cells. */
function drain(h: Float32Array, seed: number) {
  const jitter = new Rng(seed + 97);
  const filled = h.slice();
  const done = new Uint8Array(N);
  const parent = new Int32Array(N).fill(-1);
  const order = new Int32Array(N);
  let on = 0;
  // Binary heap of cell indices keyed by filled height.
  const heap: number[] = [];
  const less = (a: number, b: number) => filled[a] < filled[b] || (filled[a] === filled[b] && a < b);
  const push = (v: number) => {
    let i = heap.push(v) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(heap[i], heap[p])) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) if (!done[idx(x, y)]) (done[idx(x, y)] = 1), push(idx(x, y));
  for (let y = 0; y < H; y++) for (const x of [0, W - 1]) if (!done[idx(x, y)]) (done[idx(x, y)] = 1), push(idx(x, y));
  while (heap.length) {
    const c = pop();
    order[on++] = c;
    const x = c % W;
    const y = (c / W) | 0;
    for (let yy = -1; yy <= 1; yy++)
      for (let xx = -1; xx <= 1; xx++) {
        if (!inMap(x + xx, y + yy)) continue;
        const j = c + yy * W + xx;
        if (done[j]) continue;
        done[j] = 1;
        parent[j] = c;
        if (filled[j] <= filled[c]) filled[j] = filled[c] + 0.002 + 0.05 * jitter.next() ** 3;
        push(j);
      }
  }
  const acc = new Float32Array(N).fill(1);
  for (let k = on - 1; k >= 0; k--) {
    const c = order[k];
    if (parent[c] >= 0) acc[parent[c]] += acc[c];
  }
  // Keep the filled surface where pits were shallow, so river beds run downhill.
  for (let i = 0; i < N; i++) h[i] = filled[i];
  return { acc, parent };
}
