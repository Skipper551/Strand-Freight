// Runs whole games without a screen. The player in them is the same bot that can play in the browser.
import { total } from '../src/sim/centre';
import { STRUCTS } from '../src/sim/build';
import { batteryCap } from '../src/sim/robotTypes';
import { findPath } from '../src/sim/graph';
import { newGame, type Sim } from '../src/sim/sim';
export { Builder, drawLane, layRail, powerLane, powerRail } from '../src/sim/bot';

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
    day: +(sim.min / 1440).toFixed(1), joined: s.places.filter((p) => p.joined && !p.dc).length, centre: s.places.filter((p) => p.dc).map((p) => `${p.received}:${Math.round(total(p.stock))}`).join(' '), robots: s.robots.length, cap: sim.fleetCap(),
    roads: s.structs.filter((q) => q.kind === 'road' && q.state === 'done').length, rails: s.rails.map((r) => sim.s.structs.filter((q) => q.rail === r.id).map((q) => Math.round(q.progress * 100)).join('/')).join(' '),
    trains: s.trains.map((t) => t.moved).join(' '), wear: Math.round(s.structs.filter((q) => q.state === 'done' && q.kind !== 'rail').reduce((a, q, _, l) => a + q.cond / l.length, 0)), broken: s.structs.filter((q) => q.state === 'done' && q.cond <= 10).length, fixing: s.structs.filter((q) => q.fix).length,
    camps: s.wild.camps.map((c) => `${c.str.toFixed(1)}:${c.taken}`).join(' '), events: s.wild.events.map((e) => e.kind + (e.on ? '!' : '?')).join(' '), delivered: s.stats.delivered, km: Math.round(s.robots.reduce((n, r) => n + r.odo, 0) / 10), lost: s.stats.lost, falls: s.stats.falls, stranded: st('stranded'), idle: st('idle'),
    size: s.places.map((p) => p.size.toFixed(1)).join(' '), sat: s.places.map((p) => Math.round(p.sat * 100)).join(' '), trust: s.places.map((p) => Math.round(p.trust)).join(' '),
  };
}
export { newGame, findPath, batteryCap, STRUCTS };
