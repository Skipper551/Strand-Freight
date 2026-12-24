import { extend, limits, placeCentre, total } from '../src/sim/centre';
// Headless players. They use the same commands and the same router as the interface.
import { addGroup, addLane, addStanding, removeLane, removeStanding, assemble, buildAt, knows, sendHaul, setGroup, snapTo } from '../src/sim/commands';
import { pack, planTrip } from '../src/sim/dispatch';
import { pave, planPave, STRUCTS } from '../src/sim/build';
import { addRail, buildTrain, feed, isOpen, railBed, railCost } from '../src/sim/rail';
import { laneAccess } from '../src/sim/explain';
import { resample } from '../src/sim/lanes';
import { batteryCap } from '../src/sim/robotTypes';
import { robotCost, routeThrough } from '../src/sim/route';
import { findPath } from '../src/sim/graph';
import { newGame, type Sim } from '../src/sim/sim';
import { W } from '../src/sim/terrain';
import type { Lane, Place, RobotType } from '../src/sim/types';

export function drawLane(sim: Sim, a: { x: number; y: number }, b: { x: number; y: number }, type: RobotType = 'light'): Lane | null {
  let p: ReturnType<typeof routeThrough> = null;
  // On the hardest ground a finished line can end up just over the limit, so ask for more room there.
  for (const keep of [0.9, 0.8, 0.7]) {
    const q = routeThrough(sim, [a, b], robotCost(sim, type, 0.6, keep));
    if (!q) break;
    p = q;
    if (!laneAccess(sim, resample([a, ...q, b], 0))[type]) break;
  }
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

/** Lays track between two bases, with generators beside it wherever it would be dark. */
export function layRail(sim: Sim, a: Place, b: Place) {
  const p = routeThrough(sim, [a, b], railCost(sim), railBed(sim.terrain));
  if (!p) return `no line to ${b.name}`;
  const l = addRail(sim, resample(p, 2).pts.reduce<{ x: number; y: number }[]>((o, v, i, s) => (i % 2 ? o : (o.push({ x: v, y: s[i + 1] }), o)), []), a.id, b.id);
  if (typeof l === 'string') return l;
  return l;
}
/** Marks a generator at the middle of each dark stretch, reached by a spur lane. */
export function powerRail(sim: Sim, l: { pts: number[] }) {
  const lit = feed(sim, l.pts, true);
  let from = -1;
  for (let i = 0; i <= lit.length; i++) {
    const dark = i < lit.length && !lit[i];
    if (dark && from < 0) from = i;
    if (!dark && from >= 0) {
      for (let k = from + 34; k < i + 30; k += 66) {
        const j = Math.min(i - 1, k);
        const x = l.pts[2 * j];
        const y = l.pts[2 * j + 1];
        const near = sim.s.lanes.filter((q) => !q.retired).flatMap((q) => q.pts.flatMap((v, n) => (n % 2 ? [] : [{ x: v, y: q.pts[n + 1] }]))).reduce((m, q) => (Math.hypot(q.x - x, q.y - y) < Math.hypot(m.x - x, m.y - y) ? q : m));
        if (!buildAt(sim, 'generator', x, y) && Math.hypot(near.x - x, near.y - y) > 3) drawLane(sim, near, { x, y });
      }
      from = -1;
    }
  }
}

/** A competent player: links places outward, builds power, adds robots and leaves standing orders. */
export class Builder {
  linked = new Set<string>(['p0']);
  lit = new Set<string>();
  build = true;
  /** whether it builds distribution centres */
  centres = true;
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
      g.cover = true;
      g.build = true;
      this.group = g.id;
    }
    // Each centre gets a crew of its own, sized by how many places it looks after. The rest work out of the cities.
    const crews = s.places.filter((c) => c.dc).map((c) => {
      let q = s.groups.find((x) => x.home === c.id);
      if (!q) {
        q = addGroup(sim, c.name);
        Object.assign(q, { home: c.id, cover: true, build: false });
      }
      return q;
    });
    const crewOf = (id: string) => crews.find((q) => q.home === id)?.id ?? this.group;
    for (const q of crews) {
      const have = s.robots.filter((r) => r.group === q.id).length;
      const spare = s.robots.filter((r) => (!r.group || r.group === this.group) && !r.job && r.at);
      if (have < s.robots.length * 0.28 && spare.length) setGroup(sim, [spare[0].id], q.id);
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
    if (this.build && this.centres && !s.structs.some((q) => q.kind === 'dc')) this.centre();
    const close = (c: Place, q: Place) => Math.hypot(c.x - q.x, c.y - q.y) < 48;
    const hub = (q: Place) => (q.dc || q.kind === 'city' ? q : (s.places.find((c) => c.dc && close(c, q)) ?? sim.cities().find((c) => close(c, q)) ?? q));
    // Bases joined by running trains leave the long haul to them.
    const railed = (a: string, b: string) => {
      const seen = [a];
      for (let i = 0; i < seen.length; i++)
        for (const l of s.rails) {
          const o = l.a === seen[i] ? l.b : l.b === seen[i] ? l.a : '';
          if (o && !seen.includes(o) && isOpen(sim, l) && s.trains.some((t) => t.line === l.id && t.state !== 'assembly')) seen.push(o);
        }
      return seen.includes(b);
    };
    const pair = (a: Place, b: Place) => hub(a) === b || hub(b) === a || (hub(a) === a && hub(b) === b && !railed(a.id, b.id));
    for (const o of s.standing.filter((q) => !pair(sim.place(q.a)!, sim.place(q.b)!))) removeStanding(sim, o.id);
    for (const c of s.places) {
      if (!c.dc || this.lit.has(c.id)) continue;
      // From here on its neighbours trade through the centre instead of with everyone.
      this.lit.add(c.id);
      const by = s.places.filter((q) => q !== c && hub(q) === c).map((q) => q.id);
      this.say(`${c.name} opened for ${by.map((q) => sim.nameOf(q)).join(' and ')}`);
    }
    for (const a of s.places)
      for (const b of s.places)
        if (a.id < b.id && this.linked.has(a.id) && this.linked.has(b.id) && knows(sim, a.id) && knows(sim, b.id) && pair(a, b)) addStanding(sim, a.id, b.id, crewOf(a.dc ? a.id : b.id));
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
    // Add whatever a centre says it is short of.
    for (const c of s.places) if (c.dc && !c.dc.works) for (const l of limits(sim, c).slice(0, 1)) if (!extend(sim, c, l.mod) && !this.lit.has(`${c.id}${l.mod}`)) {
      this.lit.add(`${c.id}${l.mod}`);
      this.say(`${c.name}: ${l.text}`);
    }
    // Lay a way around every new MULE camp, once.
    for (const c of s.wild.camps) {
      const k = `${c.id}${Math.round(c.x)}`;
      if (this.lit.has(k)) continue;
      this.lit.add(k);
      for (const l of s.lanes.filter((q) => !q.retired)) {
        let risk = 0;
        for (let i = 0; i < l.pts.length; i += 2) risk += sim.muleAt(Math.floor(l.pts[i + 1]) * 480 + Math.floor(l.pts[i])) * l.step;
        const m = l.pts.length;
        if (risk <= 0.03) continue;
        const n = drawLane(sim, { x: l.pts[0], y: l.pts[1] }, { x: l.pts[m - 2], y: l.pts[m - 1] });
        let left = 0;
        if (n) for (let i = 0; i < n.pts.length; i += 2) left += sim.muleAt(Math.floor(n.pts[i + 1]) * 480 + Math.floor(n.pts[i])) * n.step;
        // A camp right beside a place cannot be walked around.
        if (n && left > risk * 0.5) removeLane(sim, n.id);
        else if (n) this.say(`bypass for ${l.name}`);
      }
    }
    // Pave what is linked once ceramics pile up, one lane at a time.
    const kiln = s.places.find((p) => p.key === 'kiln')!;
    if (this.build && kiln.joined && (kiln.stock.ceramics ?? 0) > 60 && !s.structs.some((q) => q.kind === 'road' && q.state !== 'done')) {
      const l = s.lanes.filter((q) => !q.retired).map((q) => ({ q, plan: planPave(sim, q, 0, q.pts.length / 2 - 1) })).filter((q) => q.plan.parts.length).sort((a, b) => a.plan.km - b.plan.km)[0];
      if (l && !pave(sim, l.q.id, 0, l.q.pts.length / 2 - 1)) this.say(`paving ${l.q.name}, ${l.plan.km.toFixed(1)} km`);
    }
    // Track grows outward from home, each new base joining on at the closest one that already has it.
    const base = [...sim.cities(), ...s.places.filter((p) => p.dc)];
    if (this.build && base.length > 1 && !s.rails.some((r) => !isOpen(sim, r))) {
      const on = base.filter((b) => b.id === 'p0' || s.rails.some((r) => r.a === b.id || r.b === b.id));
      const pairs = base.filter((b) => !on.includes(b)).flatMap((b) => on.map((q) => ({ q, b, d: Math.hypot(q.x - b.x, q.y - b.y) }))).sort((q, r) => q.d - r.d);
      for (const { q, b } of pairs) {
        const l = layRail(sim, q, b);
        this.say(typeof l === 'string' ? l : `laying track to ${b.name}, ${(l.pts.length / 20).toFixed(1)} km`);
        if (typeof l !== 'string') break;
      }
    }
    for (const r of s.rails) {
      if (!isOpen(sim, r)) continue;
      if (!this.lit.has(r.id)) {
        this.lit.add(r.id);
        powerRail(sim, r);
        this.say(`track open: ${r.name}`);
      }
      if (s.trains.filter((t) => t.line === r.id).length < 2 && !buildTrain(sim, r.id, r.a)) this.say(`train on ${r.name}`);
    }
    const mix: RobotType[] = ['light', 'heavy', 'light', 'heavy', 'heavy'];
    if (s.robots.length < sim.fleetCap()) {
      const t = mix[s.robots.length % mix.length];
      for (const b of sim.cities()) if (!b.yard.length && (b.stock.parts ?? 0) > 8 && !assemble(sim, b.id, t)) break;
    }
  }
  /** Marks a centre between two settlements that are close to each other and far from any city. */
  centre() {
    const sim = this.sim;
    const far = sim.s.places.filter((q) => q.joined && q.kind === 'settlement' && !q.dc && !sim.s.places.some((c) => (c.kind === 'city' && Math.hypot(c.x - q.x, c.y - q.y) < 60) || (c.dc && Math.hypot(c.x - q.x, c.y - q.y) < 48)));
    for (const a of far)
      for (const b of far) {
        if (a.id >= b.id || Math.hypot(a.x - b.x, a.y - b.y) > 60) continue;
        const spots = sim.s.lanes
          .filter((l) => !l.retired)
          .flatMap((l) => l.pts.flatMap((x, i) => (i % 2 ? [] : [{ x, y: l.pts[i + 1], d: Math.max(Math.hypot(x - a.x, l.pts[i + 1] - a.y), Math.hypot(x - b.x, l.pts[i + 1] - b.y)) }])))
          .sort((p, q) => p.d - q.d);
        for (const q of spots.slice(0, 60)) {
          const c = placeCentre(sim, q.x, q.y, { docks: 6, bays: 6, benches: 1, store: 6 });
          if (typeof c === 'string') continue;
          this.linked.add(c.id);
          return this.say(`${c.name} marked between ${a.name} and ${b.name}`);
        }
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
    day: +(sim.min / 1440).toFixed(1), joined: s.places.filter((p) => p.joined && !p.dc).length, centre: s.places.filter((p) => p.dc).map((p) => `${p.received}:${Math.round(total(p.stock))}`).join(' '), robots: s.robots.length, cap: sim.fleetCap(),
    roads: s.structs.filter((q) => q.kind === 'road' && q.state === 'done').length, rails: s.rails.map((r) => sim.s.structs.filter((q) => q.rail === r.id).map((q) => Math.round(q.progress * 100)).join('/')).join(' '),
    trains: s.trains.map((t) => t.moved).join(' '), wear: Math.round(s.structs.filter((q) => q.state === 'done' && q.kind !== 'rail').reduce((a, q, _, l) => a + q.cond / l.length, 0)), broken: s.structs.filter((q) => q.state === 'done' && q.cond <= 10).length, fixing: s.structs.filter((q) => q.fix).length,
    camps: s.wild.camps.map((c) => `${c.str.toFixed(1)}:${c.taken}`).join(' '), events: s.wild.events.map((e) => e.kind + (e.on ? '!' : '?')).join(' '), delivered: s.stats.delivered, km: Math.round(s.robots.reduce((n, r) => n + r.odo, 0) / 10), lost: s.stats.lost, falls: s.stats.falls, stranded: st('stranded'), idle: st('idle'),
    size: s.places.map((p) => p.size.toFixed(1)).join(' '), sat: s.places.map((p) => Math.round(p.sat * 100)).join(' '), trust: s.places.map((p) => Math.round(p.trust)).join(' '),
  };
}
export { newGame, findPath, batteryCap, STRUCTS };
