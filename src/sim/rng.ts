/** Small deterministic random source. State is one integer, so it saves with the game. */
export class Rng {
  constructor(public s: number) {
    this.s = s >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number) {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.min(xs.length - 1, Math.floor(this.next() * xs.length))];
  }
  chance(p: number) {
    return this.next() < p;
  }
}

/** Seeded gradient-free value noise with smooth interpolation, in -1..1. */
export function makeNoise(seed: number) {
  const r = new Rng(seed);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = r.int(0, i);
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) vals[i] = r.next() * 2 - 1;
  const v = (ix: number, iy: number) => vals[perm[(perm[ix & 255] + iy) & 255]];
  const f = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const n2 = (x: number, y: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const u = f(x - ix);
    const w = f(y - iy);
    const a = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * u;
    const b = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * u;
    return a + (b - a) * w;
  };
  return (x: number, y: number, oct = 1) => {
    let s = 0;
    let amp = 1;
    let tot = 0;
    for (let o = 0; o < oct; o++) {
      s += amp * n2(x + o * 17.3, y + o * 9.1);
      tot += amp;
      amp *= 0.5;
      x *= 2;
      y *= 2;
    }
    return s / tot;
  };
}
