// Headless players. They use the same commands as the interface, plus A* to stand in for a hand drawing lines.
import { addGroup, addLane, addStanding, assemble, buildAt, setGroup, snapTo } from '../src/sim/commands';
import { STRUCTS } from '../src/sim/build';
import { batteryCap, ROBOTS } from '../src/sim/robotTypes';
import { stepCost, type CellInfo } from '../src/sim/move';
import { findPath } from '../src/sim/graph';
import { newGame, type Sim } from '../src/sim/sim';
import { H, N, W, type Terrain } from '../src/sim/terrain';
import type { Lane, Place, RobotType } from '../src/sim/types';

export function astar(t: Terrain, a: { x: number; y: number }, b: { x: number; y: number }, type: RobotType, extra?: (cell: number) => number): { x: number; y: number }[] | null {
  const A = Math.floor(a.y) * W + Math.floor(a.x);
  const B = Math.floor(b.y) * W + Math.floor(b.x);
  const g = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const heap: [number, number][] = [];
  const push = (f: number, c: number) => {
    let i = heap.push([f, c]) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[i][0] >= heap[p][0]) break;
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
        let m = i;
        const l = 2 * i + 1;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (l + 1 < heap.length && heap[l + 1][0] < heap[m][0]) m = l + 1;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  g[A] = 0;
  push(0, A);
  const info: CellInfo = { ground: 0, slope: 0, grade: 0, trail: 0, road: 0, bridge: false, rain: 0 };
  const bx = B % W;
  const by = Math.floor(B / W);
  const vmax = ROBOTS[type].speed * 1.15;
  while (heap.length) {
    const [f, c] = pop();
    if (c === B) break;
    const x = c % W;
    const y = (c / W) | 0;
    if (f > g[c] + Math.hypot(bx - x, by - y) / vmax + 1e-3) continue;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 1 || ny < 1 || nx >= W - 1 || ny >= H - 1) continue;
        const n = ny * W + nx;
        const d = Math.hypot(dx, dy);
        info.ground = t.ground[n];
        info.slope = t.slope[n];
        info.grade = (t.h[n] - t.h[c]) / d;
        const st = stepCost(type, info, 0.7, 95);
        if (st.v <= 0) continue;
        const ng = g[c] + d * (1 / st.v + st.fall * 260 + (extra?.(n) ?? 0));
        if (ng < g[n] - 1e-4) {
          g[n] = ng;
          from[n] = c;
          push(ng + Math.hypot(bx - nx, by - ny) / vmax, n);
        }
      }
  }
  if (g[B] === Infinity) return null;
  const path = [];
  for (let c = B; c >= 0; c = from[c]) path.push({ x: (c % W) + 0.5, y: ((c / W) | 0) + 0.5 });
  return path.reverse();
}

export function drawLane(sim: Sim, a: { x: number; y: number }, b: { x: number; y: number }, type: RobotType = 'light'): Lane | null {
  const p = astar(sim.terrain, a, b, type);
  if (!p) return null;
  const f = snapTo(sim, a.x, a.y, 2);
  const t = snapTo(sim, b.x, b.y, 2);
  if (!f || !t) return null;
  return addLane(sim, p, f, t);
}

/** Puts generators along a lane so that no stretch without power is longer than `gap` cells. */
export function powerLane(sim: Sim, lane: Lane, gap: number) {
  const n = lane.pts.length / 2;
  // A settlement has no charger of its own, so the first generator goes right outside it.
  let since = sim.power[Math.floor(lane.pts[1]) * W + Math.floor(lane.pts[0])] ? 0 : gap - 4;
  for (let i = 0; i < n; i++) {
    const x = lane.pts[2 * i];
    const y = lane.pts[2 * i + 1];
    const c = Math.floor(y) * W + Math.floor(x);
    const planned = sim.s.structs.some((s) => s.kind === 'generator' && Math.hypot(s.x - x, s.y - y) < 9);
    if (sim.power[c] || planned) since = 0;
    else since += lane.step;
    if (since >= gap && !buildAt(sim, 'generator', x, y)) since = 0;
  }
}

/** A competent player: links places outward, builds power, adds robots and leaves standing orders. */
export class Builder {
  linked = new Set<string>(['p0']);
  group = '';
  log: string[] = [];
  constructor(public sim: Sim, public verbose = false) {}
  say(t: string) {
    this.log.push(`d${(this.sim.min / 1440).toFixed(1)} ${t}`);
    if (this.verbose) console.log(this.log[this.log.length - 1]);
  }
  /** Call every 30 game minutes. */
  act() {
    const sim = this.sim;
    const s = sim.s;
    if (!this.group) {
      const g = addGroup(sim, 'Main');
      g.build = true;
      this.group = g.id;
    }
    setGroup(sim, s.robots.filter((r) => !r.group).map((r) => r.id), this.group);
    // Extend to the next place once the last one has joined and its building sites are done.
    const open = s.structs.filter((q) => q.state !== 'done').length;
    const waiting = s.places.filter((p) => this.linked.has(p.id) && !p.joined).length;
    if (open === 0 && waiting === 0) {
      const next = s.places
        .filter((p) => !this.linked.has(p.id))
        .sort((a, b) => this.near(a).d - this.near(b).d)[0];
      if (next) {
        const from = this.near(next).p;
        const l = drawLane(sim, from, next);
        this.linked.add(next.id);
        if (l) {
          powerLane(sim, l, 42);
          addStanding(sim, from.id, next.id, this.group);
          for (const p of s.places) if (p.joined && p !== from) addStanding(sim, p.id, next.id, this.group);
          this.say(`linked ${next.name}, lane ${(l.pts.length / 20).toFixed(1)} km, sites ${s.structs.filter((q) => q.state !== 'done').length}`);
        } else this.say(`no way to ${next.name}`);
      }
    }
    const mix: RobotType[] = ['light', 'heavy', 'light', 'heavy', 'heavy'];
    if (s.robots.length < sim.fleetCap()) {
      const t = mix[s.robots.length % mix.length];
      for (const b of sim.bases()) if (!b.yard.length && (b.stock.parts ?? 0) > 8 && !assemble(sim, b.id, t)) break;
    }
  }
  near(q: Place) {
    let best = { p: this.sim.s.places[0], d: Infinity };
    for (const p of this.sim.s.places) {
      if (!this.linked.has(p.id)) continue;
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < best.d) best = { p, d };
    }
    return best;
  }
}

export function run(sim: Sim, days: number, act?: () => void, every = 30) {
  const end = sim.s.tick + days * 14400;
  while (sim.s.tick < end) {
    sim.step();
    if (act && sim.s.tick % (every * 10) === 0) act();
  }
}

export function summary(sim: Sim) {
  const s = sim.s;
  const st = (id: string) => s.robots.filter((r) => r.state === id).length;
  return {
    day: +(sim.min / 1440).toFixed(1), joined: s.places.filter((p) => p.joined).length, robots: s.robots.length, cap: sim.fleetCap(),
    delivered: s.stats.delivered, lost: s.stats.lost, falls: s.stats.falls, stranded: st('stranded'), idle: st('idle'),
    size: s.places.map((p) => p.size.toFixed(1)).join(' '), sat: s.places.map((p) => Math.round(p.sat * 100)).join(' '), trust: s.places.map((p) => Math.round(p.trust)).join(' '),
  };
}
export { newGame, findPath, batteryCap, STRUCTS };
