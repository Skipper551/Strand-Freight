import { cellInfo } from './graph';
import { resample } from './lanes';
import { steepness, stepCost } from './move';
import { ROBOTS } from './robotTypes';
import type { Sim } from './sim';
import { cellAt, H, heightAt, N, W } from './terrain';
import type { RobotType } from './types';

export interface Pt {
  x: number;
  y: number;
}
/** Cost of stepping into a cell, given the climb in percent. Infinity where it cannot go. */
export type StepCost = (cell: number, grade: number, dist: number) => number;

/** What a robot minds about ground: time, and the risk of a fall or an ambush priced in minutes. */
export function robotCost(sim: Sim, type: RobotType, load = 0.6, keep = 0.9): StepCost {
  const max = ROBOTS[type].maxSteep * keep;
  return (cell, grade, d) => {
    const c = cellInfo(sim, cell, grade, false);
    // Keep a little clear of the limit, because the finished line is smoothed.
    if (steepness(c) > max) return Infinity;
    const st = stepCost(type, c, load, 95);
    return st.v > 0 ? d * (1 / st.v + st.fall * 260 + sim.muleAt(cell) * 260) : Infinity;
  };
}

/** For a load that should arrive in one piece: battery and the risk of a fall weigh far more than time. */
export function gentleCost(sim: Sim, type: RobotType, load = 0.6): StepCost {
  const max = ROBOTS[type].maxSteep * 0.9;
  return (cell, grade, d) => {
    const c = cellInfo(sim, cell, grade, false);
    if (steepness(c) > max) return Infinity;
    const st = stepCost(type, c, load, 95);
    return st.v > 0 ? d * (0.35 / st.v + st.drain * 1.1 + st.fall * 2600 + sim.muleAt(cell) * 260) : Infinity;
  };
}

/**
 * Cheapest way from one point to everywhere, spreading outward. It can be grown a little each frame,
 * so a preview under the cursor is there at once and costs nothing to move.
 */
export class RouteField {
  readonly from: Pt;
  readonly origin: number;
  done = false;
  private g = new Float32Array(N).fill(Infinity);
  private prev = new Int32Array(N).fill(-1);
  private fixed = new Uint8Array(N);
  private seen = new Uint8Array(N);
  private keys: number[] = [];
  private vals: number[] = [];

  /** `land` is the surface grades are measured on: the ground itself, or a track bed. */
  constructor(sim: Sim, from: Pt, private cost: StepCost, private land: { h: Float32Array } = sim.terrain) {
    this.from = { x: from.x, y: from.y };
    this.origin = cellAt(from.x, from.y);
    this.g[this.origin] = 0;
    this.push(0, this.origin);
  }
  /** Ground that cannot be crossed even on the level. Looked up once per cell. */
  private shut(c: number): boolean {
    if (!this.seen[c]) this.seen[c] = this.cost(c, 0, 1) === Infinity ? 2 : 1;
    return this.seen[c] === 2;
  }
  private push(k: number, v: number) {
    const { keys, vals } = this;
    let i = keys.length;
    keys.push(k);
    vals.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= k) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = k;
    vals[i] = v;
  }
  private pop(): number {
    const { keys, vals } = this;
    const top = vals[0];
    const k = keys.pop()!;
    const v = vals.pop()!;
    const n = keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let m = 2 * i + 1;
        if (m >= n) break;
        if (m + 1 < n && keys[m + 1] < keys[m]) m++;
        if (keys[m] >= k) break;
        keys[i] = keys[m];
        vals[i] = vals[m];
        i = m;
      }
      keys[i] = k;
      vals[i] = v;
    }
    return top;
  }
  /** Settles up to `count` cells, stopping early once `goal` is settled. */
  grow(count: number, goal = -1) {
    const { g, prev, fixed, cost } = this;
    const h = this.land.h;
    while (count > 0) {
      if (!this.keys.length) {
        this.done = true;
        return;
      }
      if (goal >= 0 && fixed[goal]) return;
      const c = this.pop();
      if (fixed[c]) continue;
      fixed[c] = 1;
      count--;
      const x = c % W;
      const y = (c / W) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 1 || ny < 1 || nx >= W - 1 || ny >= H - 1) continue;
          const n = c + dy * W + dx;
          if (fixed[n]) continue;
          const d = dx && dy ? Math.SQRT2 : 1;
          // Never squeeze diagonally past ground it cannot cross: the finished line would clip the corner.
          if (dx && dy && (this.shut(c + dx) || this.shut(c + dy * W))) continue;
          const k = g[c] + cost(n, (h[n] - h[c]) / d, d);
          if (k < g[n]) {
            g[n] = k;
            prev[n] = c;
            this.push(k, n);
          }
        }
    }
  }
  /** 'wait' while the search has not got there yet, null when there is no way at all. */
  state(to: Pt): 'ok' | 'wait' | null {
    if (this.fixed[cellAt(to.x, to.y)]) return 'ok';
    return this.done ? null : 'wait';
  }
  /** The way to a point. With `finish` it searches as far as it has to. */
  path(to: Pt, finish = false): Pt[] | null {
    const goal = cellAt(to.x, to.y);
    if (finish) this.grow(N * 2, goal);
    if (!this.fixed[goal]) return null;
    const out: Pt[] = [{ x: to.x, y: to.y }];
    for (let c = this.prev[goal]; c >= 0 && c !== this.origin; c = this.prev[c]) out.push({ x: (c % W) + 0.5, y: ((c / W) | 0) + 0.5 });
    out.push(this.from);
    return this.straighten(out.reverse());
  }
  /** Swaps runs of grid steps for direct lines wherever the direct line costs no more. */
  private straighten(p: Pt[]): Pt[] {
    const out = [p[0]];
    let i = 0;
    while (i < p.length - 1) {
      let to = i + 1;
      for (const k of [96, 64, 40, 24, 14, 8, 5, 3, 2]) {
        const j = Math.min(p.length - 1, i + k);
        if (j <= i + 1) break;
        const have = this.g[cellAt(p[j].x, p[j].y)] - this.g[cellAt(p[i].x, p[i].y)];
        if (this.direct(p[i], p[j], have * 1.004 + 0.01)) {
          to = j;
          break;
        }
      }
      // Leave points along the way, so later smoothing has something to hold.
      const n = Math.max(1, Math.round(Math.hypot(p[to].x - p[i].x, p[to].y - p[i].y)));
      for (let k = 1; k <= n; k++) out.push({ x: p[i].x + ((p[to].x - p[i].x) * k) / n, y: p[i].y + ((p[to].y - p[i].y) * k) / n });
      i = to;
    }
    return out;
  }
  private direct(a: Pt, b: Pt, limit: number): boolean {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(len));
    const d = len / n;
    let was = heightAt(this.land, a.x, a.y);
    let sum = 0;
    for (let k = 1; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n;
      const y = a.y + ((b.y - a.y) * k) / n;
      const h = heightAt(this.land, x, y);
      sum += this.cost(cellAt(x, y), (h - was) / d, d);
      if (sum > limit) return false;
      was = h;
    }
    return true;
  }
}

/** Stretches of a finished line that the cost says cannot be walked, counting the climb both ways. */
function tooHard(sim: Sim, line: Pt[], cost: StepCost, land: { h: Float32Array }): number {
  // A lane is resampled once more when it is saved, so look at that line.
  const { pts, step } = resample(line, 0);
  const n = pts.length / 2;
  const h: number[] = [];
  for (let i = 0; i < n; i++) h.push(heightAt(land, pts[2 * i], pts[2 * i + 1]));
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const c = cellAt(pts[2 * i], pts[2 * i + 1]);
    const up = i < n - 1 ? (h[i + 1] - h[i]) / step : 0;
    const back = i ? (h[i - 1] - h[i]) / step : 0;
    // Ground that cannot be crossed at all matters far more than a step that is a little too steep.
    if (cost(c, 0, 1) === Infinity) bad += 1000;
    else if (cost(c, up, 1) === Infinity || cost(c, back, 1) === Infinity) bad++;
  }
  return bad;
}

/** Rounds off the grid corners as far as it can without pushing the line onto ground it should avoid. */
export function smoothRoute(sim: Sim, pts: Pt[], cost: StepCost, land: { h: Float32Array } = sim.terrain): Pt[] {
  let best: Pt[] = pts;
  let least = Infinity;
  for (const k of [5, 3, 2, 1, 0]) {
    const r = resample(pts, k).pts;
    const line: Pt[] = [];
    for (let i = 0; i < r.length; i += 2) line.push({ x: r[i], y: r[i + 1] });
    const bad = tooHard(sim, line, cost, land);
    if (bad < least) {
      least = bad;
      best = line;
    }
    if (!bad) break;
  }
  return best;
}

/** One finished route through a list of points, or null when some stretch has no way through. */
export function routeThrough(sim: Sim, ways: Pt[], cost: StepCost, land?: { h: Float32Array }): Pt[] | null {
  const out: Pt[] = [ways[0]];
  for (let i = 1; i < ways.length; i++) {
    const p = new RouteField(sim, ways[i - 1], cost, land).path(ways[i], true);
    if (!p) return null;
    out.push(...p.slice(1));
  }
  return smoothRoute(sim, out, cost, land);
}
