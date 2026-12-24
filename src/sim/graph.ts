import type { Sim } from './sim';
import { stepCost, type CellInfo } from './move';
import { batteryCap, type Kit } from './robotTypes';
import type { Leg, RobotType } from './types';

/**
 * Lanes as a graph. A vertex is a stop on one or more lanes: a place or site, a junction between
 * lanes, or the spot on a lane where a generator can charge a robot.
 */
export interface Vertex {
  id: string;
  x: number;
  y: number;
  /** charging speed in battery units a minute, 0 when there is no charger */
  charge: number;
  edges: Edge[];
}
interface Cost {
  t: number;
  d: number;
  f: number;
  block: string;
  mule: number;
}
export interface Edge {
  lane: string;
  a: string;
  b: string;
  ia: number;
  ib: number;
  /** cost cache by type, direction and load end */
  cost: (Cost | undefined)[];
  at: number;
}
export interface Attach {
  v: string;
  i: number;
}
export interface Graph {
  verts: Map<string, Vertex>;
  /** stops along each lane, sorted by sample index */
  stops: Map<string, Attach[]>;
}

export const BASE_RATE = 3.4;
export const GEN_RATE = 2.2;
export const GEN_RADIUS = 9;
export const SHELTER_RADIUS = 4;
/** A lane passing this close to a site serves it. */
export const SITE_REACH = 3.5;

const CONTACT = 0.8;

export function buildGraph(sim: Sim): Graph {
  const verts = new Map<string, Vertex>();
  const stops = new Map<string, Attach[]>();
  const lanes = sim.s.lanes.filter((l) => !l.retired);
  const vert = (id: string, x: number, y: number, charge = 0) => {
    let v = verts.get(id);
    if (!v) verts.set(id, (v = { id, x, y, charge, edges: [] }));
    return v;
  };
  const add = (lane: string, v: string, i: number) => {
    const list = stops.get(lane)!;
    if (!list.some((a) => a.v === v && Math.abs(a.i - i) < 1)) list.push({ v, i });
  };

  const places = sim.nodes().filter((n) => sim.place(n.id));
  // Finished generators stay as stops, so robots parked beside one are still on the map.
  const sites = [
    ...sim.nodes().filter((n) => !sim.place(n.id)),
    ...sim.s.structs
      .filter((s) => (s.kind === 'generator' || s.kind === 'shelter') && s.state !== 'supply')
      .map((s) => ({ id: s.id, x: s.x, y: s.y, r: SITE_REACH, charge: s.kind === 'generator' && s.state === 'done' && s.cond > 10 ? GEN_RATE : 0 })),
  ];
  for (const n of [...places, ...sites]) vert(n.id, n.x, n.y, n.charge);
  for (const l of lanes) {
    stops.set(l.id, []);
    const cnt = l.pts.length / 2;
    // Places: attach at the closest sample of each separate visit.
    for (const n of places) {
      let best = -1;
      let bd = n.r;
      for (let i = 0; i < cnt; i++) {
        const d = Math.hypot(l.pts[2 * i] - n.x, l.pts[2 * i + 1] - n.y);
        if (d < bd) {
          bd = d;
          best = i;
        } else if (best >= 0 && d > n.r + 4) {
          add(l.id, n.id, best);
          best = -1;
          bd = n.r;
        }
      }
      if (best >= 0) add(l.id, n.id, best);
    }
  }

  // Junctions: where two lanes touch or cross. Runs of shared ground get one at each end.
  const grid = new Map<number, { l: number; i: number }[]>();
  const key = (x: number, y: number) => Math.floor(y) * 1024 + Math.floor(x);
  lanes.forEach((l, li) => {
    for (let i = 0; i < l.pts.length / 2; i++) {
      const k = key(l.pts[2 * i], l.pts[2 * i + 1]);
      const c = grid.get(k);
      if (c) c.push({ l: li, i });
      else grid.set(k, [{ l: li, i }]);
    }
  });
  let jn = 0;
  lanes.forEach((l, li) => {
    const touch = new Map<number, { i: number; j: number; d: number }[]>();
    for (let i = 0; i < l.pts.length / 2; i++) {
      const x = l.pts[2 * i];
      const y = l.pts[2 * i + 1];
      const best = new Map<number, { j: number; d: number }>();
      for (let yy = -1; yy <= 1; yy++)
        for (let xx = -1; xx <= 1; xx++) {
          const c = grid.get(key(x + xx, y + yy));
          if (!c) continue;
          for (const e of c) {
            if (e.l <= li) continue;
            const o = lanes[e.l];
            const d = Math.hypot(o.pts[2 * e.i] - x, o.pts[2 * e.i + 1] - y);
            const b = best.get(e.l);
            if (d < CONTACT && (!b || d < b.d)) best.set(e.l, { j: e.i, d });
          }
        }
      for (const [o, b] of best) {
        if (!touch.has(o)) touch.set(o, []);
        touch.get(o)!.push({ i, j: b.j, d: b.d });
      }
    }
    for (const [o, list] of touch) {
      const other = lanes[o];
      let run: typeof list = [];
      const flush = () => {
        if (!run.length) return;
        const ends = run.length > 6 ? [run[0], run[run.length - 1]] : [run.reduce((m, r) => (r.d < m.d ? r : m))];
        for (const e of ends) {
          const x = l.pts[2 * e.i];
          const y = l.pts[2 * e.i + 1];
          // Reuse a place or junction already standing here.
          let v: string | undefined;
          for (const c of [...stops.get(l.id)!, ...stops.get(other.id)!]) {
            const q = verts.get(c.v)!;
            const near = stops.get(l.id)!.includes(c) ? Math.abs(c.i - e.i) < 2 : Math.abs(c.i - e.j) < 2;
            if (near || Math.hypot(q.x - x, q.y - y) < 1) v = c.v;
          }
          if (!v) v = vert(`j${jn++}`, x, y).id;
          add(l.id, v, e.i);
          add(other.id, v, e.j);
        }
        run = [];
      };
      for (const c of list) {
        if (run.length && c.i - run[run.length - 1].i > 3) flush();
        run.push(c);
      }
      flush();
    }
  });

  // Sites, generators and shelters stand beside one lane. Joined to every lane in reach they would let a robot jump
  // from one to the next. The closest lane has it, as long as robots can get to that one.
  const live = new Set<string>();
  const open = sim.bases().map((b) => b.id);
  const met = new Set(open);
  while (open.length) {
    const v = open.pop()!;
    for (const l of lanes) {
      const list = stops.get(l.id)!;
      if (l.closed || live.has(l.id) || !list.some((a) => a.v === v)) continue;
      live.add(l.id);
      for (const a of list) if (!met.has(a.v)) met.add(a.v), open.push(a.v);
    }
  }
  for (const n of sites) {
    let best: { l: string; i: number; d: number; live: boolean } | null = null;
    for (const l of lanes) {
      const on = live.has(l.id);
      if (best?.live && !on) continue;
      for (let i = 0; i < l.pts.length / 2; i++) {
        const d = Math.hypot(l.pts[2 * i] - n.x, l.pts[2 * i + 1] - n.y);
        if (d < n.r && (!best || (on && !best.live) || d < best.d)) best = { l: l.id, i, d, live: on };
      }
    }
    if (best) add(best.l, n.id, best.i);
  }

  // Generators: the closest point of each lane inside coverage becomes a charging stop.
  for (const g of sim.s.structs) {
    if (g.kind !== 'generator' || g.state !== 'done' || g.cond <= 10) continue;
    for (const l of lanes) {
      let best = -1;
      let bd = GEN_RADIUS;
      const here = stops.get(l.id)!;
      for (let i = 0; i < l.pts.length / 2; i++) {
        const d = Math.hypot(l.pts[2 * i] - g.x, l.pts[2 * i + 1] - g.y);
        if (d >= bd) continue;
        // Two stops on one spot are no distance apart, so a robot sent to the second would never arrive at it.
        // A place or junction inside the circle charges by itself; one outside it leaves the next spot along.
        const same = here.find((a) => a.i === i && !(verts.get(a.v)!.charge > 0));
        if (same) {
          const q = verts.get(same.v)!;
          if (Math.hypot(q.x - g.x, q.y - g.y) < GEN_RADIUS) q.charge = GEN_RATE;
          else continue;
        }
        bd = d;
        best = i;
      }
      if (best < 0) continue;
      const close = stops.get(l.id)!.find((a) => Math.abs(a.i - best) < 2 && verts.get(a.v)!.charge > 0);
      if (close) continue;
      const id = `${g.id}@${l.id}`;
      vert(id, l.pts[2 * best], l.pts[2 * best + 1], GEN_RATE);
      add(l.id, id, best);
    }
  }

  for (const l of lanes) {
    const list = stops.get(l.id)!.sort((a, b) => a.i - b.i);
    if (l.closed) continue;
    for (let k = 1; k < list.length; k++) {
      const p = list[k - 1];
      const q = list[k];
      if (p.v === q.v || p.i === q.i) {
        if (p.v === q.v) continue;
      }
      const e: Edge = { lane: l.id, a: p.v, b: q.v, ia: p.i, ib: q.i, cost: [], at: -1e9 };
      verts.get(p.v)!.edges.push(e);
      verts.get(q.v)!.edges.push(e);
    }
  }
  return { verts, stops };
}

const info: CellInfo = { ground: 0, slope: 0, grade: 0, trail: 0, road: 0, bridge: false, rain: 0 };

export function cellInfo(sim: Sim, cell: number, grade: number, rain = true): CellInfo {
  info.ground = sim.terrain.ground[cell];
  info.slope = sim.terrain.slope[cell];
  info.grade = grade;
  info.trail = sim.trail[cell];
  info.road = sim.road[cell];
  info.bridge = sim.bridge[cell] > 0;
  info.rain = rain ? sim.rainAt(cell) : 0;
  return info;
}

/** Cost of running part of a lane from sample ia to ib. */
export function spanCost(sim: Sim, laneId: string, ia: number, ib: number, type: RobotType, load: number, cond = 90): Cost {
  const lane = sim.lane(laneId)!;
  const geo = sim.geo(lane);
  const dir = ib >= ia ? 1 : -1;
  const c: Cost = { t: 0, d: 0, f: 0, block: '', mule: 0 };
  for (let i = ia; i !== ib; i += dir) {
    const gi = dir > 0 ? i : i - 1;
    const st = stepCost(type, cellInfo(sim, geo.cell[i], geo.grade[gi] * dir), load, cond);
    if (st.v <= 0) {
      c.block = 'blocked';
      c.t = Infinity;
      return c;
    }
    c.t += lane.step / st.v;
    c.d += st.drain * lane.step;
    c.f += st.fall * lane.step;
    c.mule += sim.muleAt(geo.cell[i]) * lane.step;
  }
  return c;
}

const CACHE_MIN = 90;
function edgeCost(sim: Sim, e: Edge, from: string, type: RobotType, load: number): Cost {
  const now = sim.min;
  if (now - e.at > CACHE_MIN || now < e.at) {
    e.cost.length = 0;
    e.at = now;
  }
  const fwd = e.a === from;
  const k = (type === 'light' ? 0 : type === 'heavy' ? 4 : 8) + (fwd ? 2 : 0);
  const a = (e.cost[k] ??= spanCost(sim, e.lane, fwd ? e.ia : e.ib, fwd ? e.ib : e.ia, type, 0));
  if (load <= 0.001 || a.block) return a;
  const b = (e.cost[k + 1] ??= spanCost(sim, e.lane, fwd ? e.ia : e.ib, fwd ? e.ib : e.ia, type, 1));
  if (b.block) return b;
  return {
    t: a.t + (b.t - a.t) * load,
    d: a.d + (b.d - a.d) * load,
    f: a.f + (b.f - a.f) * load,
    block: '',
    mule: a.mule,
  };
}

export interface PathResult {
  legs: Leg[];
  verts: string[];
  /** travel and charging minutes */
  t: number;
  charge: number;
  battery: number;
  fall: number;
  mule: number;
  /** lowest battery seen on the way */
  low: number;
  stops: { v: string; to: number }[];
}
interface Label {
  v: string;
  t: number;
  /** time plus risk weighting, the value minimised */
  w: number;
  b: number;
  c: number;
  f: number;
  m: number;
  low: number;
  prev: Label | null;
  leg: Leg | null;
  charged: number;
  dead: boolean;
}

export type Start = { at: string } | { lane: string; s: number };
/** Extra minutes the planner will spend to avoid a certain loss. */
export const CAUTION = { fast: 40, balanced: 260, safe: 1200 };

/**
 * Best route for a robot, with charging stops chosen so the battery lasts. Keeps several labels per
 * vertex, trading time against battery left. Returns null when no route works.
 */
export function findPath(
  sim: Sim,
  kit: Kit,
  start: Start,
  goal: string,
  battery: number,
  load: number,
  opts: { caution?: number; ignoreBattery?: boolean; reserve?: number } = {},
): PathResult | null {
  const g = sim.graph();
  if (!g.verts.has(goal) || ('at' in start && !g.verts.has(start.at))) return null;
  const cap = batteryCap(kit);
  const caution = opts.caution ?? CAUTION.balanced;
  const margin = 1.08;
  const labels = new Map<string, Label[]>();
  const heap: Label[] = [];
  const push = (l: Label) => {
    const list = labels.get(l.v) ?? [];
    for (const o of list) if (!o.dead && o.w <= l.w + 1e-6 && o.b >= l.b - 1e-6) return;
    for (const o of list) if (l.w <= o.w && l.b >= o.b) o.dead = true;
    const keep = list.filter((o) => !o.dead);
    if (keep.length > 10) return;
    keep.push(l);
    labels.set(l.v, keep);
    let i = heap.push(l) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[i].w >= heap[p].w) break;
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
        let m = i;
        if (l < heap.length && heap[l].w < heap[m].w) m = l;
        if (l + 1 < heap.length && heap[l + 1].w < heap[m].w) m = l + 1;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  const mk = (v: string, prev: Label | null, leg: Leg | null, t: number, d: number, f: number, m: number): Label | null => {
    const b = (prev ? prev.b : battery) - d * margin;
    if (!opts.ignoreBattery && b < 0) return null;
    return {
      v, prev, leg, b,
      t: (prev?.t ?? 0) + t,
      w: (prev?.w ?? 0) + t + caution * (f * 0.5 + m),
      c: prev?.c ?? 0,
      f: (prev?.f ?? 0) + f,
      m: (prev?.m ?? 0) + m,
      low: Math.min(prev?.low ?? battery, b),
      charged: 0,
      dead: false,
    };
  };
  if ('at' in start) {
    const l = mk(start.at, null, null, 0, 0, 0, 0);
    if (l) push(l);
  } else {
    const st = g.stops.get(start.lane);
    if (st) {
      const lane = sim.lane(start.lane)!;
      const pos = start.s / lane.step;
      const here = Math.min(lane.pts.length / 2 - 1, Math.max(0, Math.round(pos)));
      const lo = [...st].reverse().find((a) => a.i <= pos + 0.01);
      const hi = st.find((a) => a.i >= pos - 0.01);
      for (const a of [lo, hi]) {
        if (!a) continue;
        const c = spanCost(sim, start.lane, here, a.i, kit.type, load);
        if (c.block) continue;
        const l = mk(a.v, null, { lane: start.lane, a: pos, b: a.i }, c.t, c.d, c.f, c.mule);
        if (l) push(l);
      }
    }
  }
  while (heap.length) {
    const l = pop();
    if (l.dead) continue;
    if (l.v === goal && l.b >= (opts.reserve ?? 0) - (opts.ignoreBattery ? 1e9 : 0)) {
      const legs: Leg[] = [];
      const verts: string[] = [];
      const stops: { v: string; to: number }[] = [];
      for (let k: Label | null = l; k; k = k.prev) {
        if (k.charged) stops.unshift({ v: k.v, to: k.charged });
        else verts.unshift(k.v);
        if (k.leg) legs.unshift(k.leg);
      }
      return { legs: mergeLegs(legs), verts, t: l.t, charge: l.c, battery: l.b, fall: 1 - Math.exp(-l.f), mule: 1 - Math.exp(-l.m), low: l.low, stops };
    }
    const v = g.verts.get(l.v)!;
    if (v.charge > 0 && !l.charged && l.b < cap * 0.95 && !opts.ignoreBattery) {
      const t = (cap - l.b) / v.charge + 1;
      push({ ...l, b: cap, t: l.t + t, w: l.w + t, c: l.c + t, prev: l, leg: null, charged: cap });
    }
    for (const e of v.edges) {
      const c = edgeCost(sim, e, l.v, kit.type, load);
      if (c.block) continue;
      const fwd = e.a === l.v;
      const n = mk(fwd ? e.b : e.a, l, { lane: e.lane, a: fwd ? e.ia : e.ib, b: fwd ? e.ib : e.ia }, c.t, c.d, c.f, c.mule);
      if (n) push(n);
    }
  }
  return null;
}

function mergeLegs(legs: Leg[]): Leg[] {
  const out: Leg[] = [];
  for (const l of legs) {
    if (l.a === l.b) continue;
    const p = out[out.length - 1];
    if (p && p.lane === l.lane && p.b === l.a && Math.sign(p.b - p.a) === Math.sign(l.b - l.a)) p.b = l.b;
    else out.push({ ...l });
  }
  return out;
}

/** Battery needed to get from a node to the closest charger. 0 at a charger. */
/** Spare charge a plan keeps over what the way to the next charger should take. */
export const RESERVE = 1.3;

export function toCharger(sim: Sim, kit: Kit, from: string): number {
  const g = sim.graph();
  const seen = new Map<string, number>([[from, 0]]);
  const open: [number, string][] = [[0, from]];
  while (open.length) {
    open.sort((a, b) => b[0] - a[0]);
    const [d, v] = open.pop()!;
    const vv = g.verts.get(v);
    if (!vv || seen.get(v)! < d) continue;
    if (vv.charge > 0) return d;
    for (const e of vv.edges) {
      const c = edgeCost(sim, e, v, kit.type, 0);
      if (c.block) continue;
      const o = e.a === v ? e.b : e.a;
      const nd = d + c.d;
      if (nd < (seen.get(o) ?? Infinity)) {
        seen.set(o, nd);
        open.push([nd, o]);
      }
    }
  }
  return Infinity;
}
