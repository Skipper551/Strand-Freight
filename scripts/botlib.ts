// Headless players. They use the same commands and the same router as the interface.
import { addGroup, addLane, addStanding, assemble, buildAt, knows, sendHaul, setGroup, snapTo } from '../src/sim/commands';
import { pack, planTrip } from '../src/sim/dispatch';
import { STRUCTS } from '../src/sim/build';
import { batteryCap } from '../src/sim/robotTypes';
import { robotCost, routeThrough } from '../src/sim/route';
import { findPath } from '../src/sim/graph';
import { newGame, type Sim } from '../src/sim/sim';
import { W } from '../src/sim/terrain';
import type { Lane, Place, RobotType } from '../src/sim/types';

export function drawLane(sim: Sim, a: { x: number; y: number }, b: { x: number; y: number }, type: RobotType = 'light'): Lane | null {
  const p = routeThrough(sim, [a, b], robotCost(sim, type));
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
          this.say(`linked ${next.name}, lane ${(l.pts.length / 20).toFixed(1)} km, sites ${s.structs.filter((q) => q.state !== 'done').length}`);
        } else this.say(`no way to ${next.name}`);
      }
    }
    // Everything known gets a standing order with every other place. New places are supplied by hand first.
    for (const a of s.places)
      for (const b of s.places) if (a.id < b.id && this.linked.has(a.id) && this.linked.has(b.id) && knows(sim, a.id) && knows(sim, b.id)) addStanding(sim, a.id, b.id, this.group);
    for (const p of s.places) {
      if (!this.linked.has(p.id) || p.joined || s.standing.some((q) => q.a === p.id || q.b === p.id)) continue;
      let sent = s.robots.filter((r) => r.job?.dst === p.id).length;
      for (const r of s.robots) {
        if (sent >= 3) break;
        if (!r.at || r.job || !sim.place(r.at)?.joined) continue;
        for (const src of s.places) {
          if (!src.joined) continue;
          const { items } = pack(sim, r, src.id, p.id, null);
          if (items.length && planTrip(sim, r, src.id, p.id, items).ok && !sendHaul(sim, r.id, src.id, p.id, items)) {
            sent++;
            break;
          }
        }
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
