import { deliverTo } from './economy';
import { GOOD_IDS, GOODS, kgOf, type GoodId, type Stock } from './goods';
import { resample } from './lanes';
import type { Pt, StepCost } from './route';
import type { Sim } from './sim';
import { cellAt, Ground, H, heightAt, N, W, type Terrain } from './terrain';
import type { Place, RailLine, Struct, Train } from './types';
import { TICKS_PER_MIN } from './const';
import { trainRaid } from './wild';

/** Steepest track a train can climb, percent. */
export const RAIL_GRADE = 5;
/** Samples of track one power source feeds in each direction. */
export const RAIL_FEED = 36;
/** Samples in one stretch of track, the unit that wears and gets repaired. */
export const SECTION = 12;
export const TRAIN_KG = 800;
export const TRAIN_COST: Stock = { metals: 40, parts: 12, cells: 8, electronics: 5 };
export const TRAIN_BUILD = 480;
export const TRAINS_PER_LINE = 3;
/** Cells a train keeps between itself and the one ahead. */
const APART = 8;
const FAST = 3;
const CRAWL = 1.2;
const DT = 1 / TICKS_PER_MIN;

const beds = new WeakMap<Terrain, { h: Float32Array }>();
/** Height of the track bed: the land evened out by shallow cuttings and banks. */
export function railBed(t: Terrain): { h: Float32Array } {
  let b = beds.get(t);
  if (b) return b;
  let a = t.h;
  const R = 3;
  for (let pass = 0; pass < 2; pass++) {
    const mid = new Float32Array(N);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let s = 0;
        let n = 0;
        for (let k = -R; k <= R; k++) if (x + k >= 0 && x + k < W) (s += a[y * W + x + k]), n++;
        mid[y * W + x] = s / n;
      }
    const out = new Float32Array(N);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let s = 0;
        let n = 0;
        for (let k = -R; k <= R; k++) if (y + k >= 0 && y + k < H) (s += mid[(y + k) * W + x]), n++;
        out[y * W + x] = s / n;
      }
    a = out;
  }
  beds.set(t, (b = { h: a }));
  return b;
}

/** What laying track minds about ground: grade first, then digging, rivers and rubble. */
export function railCost(sim: Sim): StepCost {
  const t = sim.terrain;
  const bed = railBed(t).h;
  const g = t.ground;
  return (cell, grade, d) => {
    const s = Math.abs(grade);
    if (s > RAIL_GRADE * 0.94) return Infinity;
    const cut = Math.abs(bed[cell] - t.h[cell]);
    const k = g[cell] === Ground.Deep ? 7 : g[cell] === Ground.Shallow ? 3 : g[cell] === Ground.Ruins ? 0.5 : g[cell] === Ground.Scree ? 0.4 : 0;
    return d * (1 + 0.13 * s * s + Math.min(3, cut / 10) + k);
  };
}

export interface RailPlan {
  km: number;
  /** steepest stretch, percent */
  grade: number;
  /** km that need digging */
  dug: number;
  rivers: number;
  /** km without power as things stand */
  dark: number;
  need: Stock;
}

/**
 * Height of the finished track along a line. Starts from the evened-out land and cuts or fills until no
 * stretch is steeper than the limit. The average of the highest and lowest such profiles moves the least earth.
 */
export function profile(sim: Sim, pts: number[], step: number): Float32Array {
  const bed = railBed(sim.terrain);
  const n = pts.length / 2;
  const lo = new Float32Array(n);
  const hi = new Float32Array(n);
  for (let i = 0; i < n; i++) lo[i] = hi[i] = heightAt(bed, pts[2 * i], pts[2 * i + 1]);
  const d = RAIL_GRADE * step;
  for (let i = 1; i < n; i++) {
    lo[i] = Math.min(lo[i], lo[i - 1] + d);
    hi[i] = Math.max(hi[i], hi[i - 1] - d);
  }
  for (let i = n - 2; i >= 0; i--) {
    lo[i] = Math.min(lo[i], lo[i + 1] + d);
    hi[i] = Math.max(hi[i], hi[i + 1] - d);
  }
  for (let i = 0; i < n; i++) lo[i] = (lo[i] + hi[i]) / 2;
  return lo;
}

function needFor(sim: Sim, pts: number[], step: number, from: number, to: number, bed = profile(sim, pts, step)): Stock {
  const t = sim.terrain;
  let m = 0;
  let c = 0;
  let r = 0;
  for (let i = from; i < to; i++) {
    const k = cellAt(pts[2 * i], pts[2 * i + 1]);
    const dig = 1 + Math.min(2.5, Math.abs(bed[i] - heightAt(t, pts[2 * i], pts[2 * i + 1])) / 9);
    m += 0.8 * step * (1 + (dig - 1) * 0.35);
    c += 0.32 * step * dig;
    r += 0.14 * step;
    if (t.ground[k] >= Ground.Shallow) {
      m += 2.2 * step;
      r += 0.8 * step;
    }
  }
  return { metals: Math.ceil(m), ceramics: Math.ceil(c), resins: Math.ceil(r) };
}

export function planRail(sim: Sim, line: { pts: number[]; step: number }): RailPlan {
  const t = sim.terrain;
  const bed = profile(sim, line.pts, line.step);
  const n = line.pts.length / 2;
  const out: RailPlan = { km: ((n - 1) * line.step) / 10, grade: 0, dug: 0, rivers: 0, dark: 0, need: needFor(sim, line.pts, line.step, 0, n, bed) };
  const lit = feed(sim, line.pts, true);
  let wet = false;
  for (let i = 0; i < n; i++) {
    const k = cellAt(line.pts[2 * i], line.pts[2 * i + 1]);
    if (i > 0) out.grade = Math.max(out.grade, Math.abs(bed[i] - bed[i - 1]) / line.step);
    if (Math.abs(bed[i] - heightAt(t, line.pts[2 * i], line.pts[2 * i + 1])) > 9) out.dug += line.step / 10;
    const w = t.ground[k] >= Ground.Shallow;
    if (w && !wet) out.rivers++;
    wet = w;
    if (!lit[i]) out.dark += line.step / 10;
  }
  return out;
}

/** Which samples of a line have power: near a station, or near a running generator beside the track. */
export function feed(sim: Sim, pts: number[], ends: boolean): Uint8Array {
  const n = pts.length / 2;
  const on = new Uint8Array(n);
  const light = (i: number) => on.fill(1, Math.max(0, i - RAIL_FEED), Math.min(n, i + RAIL_FEED + 1));
  if (ends) {
    light(0);
    light(n - 1);
  }
  for (const g of sim.s.structs) {
    if (g.kind !== 'generator' || g.state !== 'done' || g.cond <= 10) continue;
    let best = -1;
    let bd = 9;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(pts[2 * i] - g.x, pts[2 * i + 1] - g.y);
      if (d < bd) (bd = d), (best = i);
    }
    if (best >= 0) light(best);
  }
  return on;
}

export const isStation = (p: Place) => p.joined && (p.kind === 'city' || p.kind === 'dc' || p.bays > 0);

/** What one end of a line took to build. */
export const railNeed = (sim: Sim, l: RailLine, side: 0 | 1) => {
  const n = l.pts.length / 2;
  return side ? needFor(sim, l.pts, l.step, n >> 1, n) : needFor(sim, l.pts, l.step, 0, n >> 1);
};

/** Marks out a line. Track is laid outward from a depot at each end as materials reach it. */
export function addRail(sim: Sim, raw: Pt[], a: string, b: string): RailLine | string {
  const pa = sim.place(a);
  const pb = sim.place(b);
  if (!pa || !pb || a === b || !isStation(pa) || !isStation(pb)) return 'Track runs between bases that are on the network';
  if (sim.s.rails.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return `${pa.name} and ${pb.name} already have a line`;
  const { pts, step } = resample([{ x: pa.x, y: pa.y }, ...raw, { x: pb.x, y: pb.y }], 2);
  const n = pts.length / 2;
  const mid = n >> 1;
  const id = sim.id('w');
  const depot = (side: 0 | 1): Struct => {
    const p = side ? pb : pa;
    const i = side ? Math.max(0, n - 5) : Math.min(n - 1, 4);
    const s: Struct = {
      id: sim.id('s'), kind: 'rail', name: `${p.name.replace(/ .*/, '')} track depot`, x: pts[2 * i], y: pts[2 * i + 1], state: 'supply',
      need: side ? needFor(sim, pts, step, mid, n) : needFor(sim, pts, step, 0, mid), got: {}, progress: 0, cond: 100, born: sim.min, rail: id, side,
    };
    sim.s.structs.push(s);
    return s;
  };
  const line: RailLine = { id, name: `${pa.name} to ${pb.name}`, a, b, pts, step, depots: [depot(0).id, depot(1).id], cond: new Array(Math.ceil(n / SECTION)).fill(100) };
  sim.s.rails.push(line);
  sim.refresh();
  return line;
}

export function removeRail(sim: Sim, id: string) {
  const l = sim.rail(id);
  if (!l) return;
  sim.s.rails = sim.s.rails.filter((q) => q !== l);
  sim.s.trains = sim.s.trains.filter((t) => t.line !== id);
  sim.s.structs = sim.s.structs.filter((s) => s.rail !== id);
  sim.refresh();
}

/** Samples laid from each end so far. */
export function laid(sim: Sim, l: RailLine): [number, number] {
  const n = l.pts.length / 2;
  const mid = n >> 1;
  const [a, b] = l.depots.map((d) => sim.struct(d)?.progress ?? 0);
  return [Math.floor(mid * a), Math.floor((n - mid) * b)];
}
export const isOpen = (sim: Sim, l: RailLine) => l.depots.every((d) => (sim.struct(d)?.progress ?? 0) >= 1);

/** Crews at a depot lay as much track as they have materials for. */
export function layTrack(sim: Sim, s: Struct, minutes: number): boolean {
  const l = sim.rail(s.rail!);
  if (!l) return false;
  const n = l.pts.length / 2;
  const mid = n >> 1;
  const half = s.side ? n - mid : mid;
  let share = 1;
  for (const g of Object.keys(s.need) as GoodId[]) if (s.need[g]) share = Math.min(share, (s.got[g] ?? 0) / s.need[g]!);
  if (share >= 1 && s.state === 'supply') {
    s.state = 'build';
    sim.refresh();
  }
  if (s.halted) return false;
  if (s.progress < share) s.progress = Math.min(share, s.progress + (minutes * 0.2) / Math.max(1, half));
  if (s.progress >= 1 && s.state !== 'done') {
    s.state = 'done';
    s.progress = 1;
    if (isOpen(sim, l)) {
      sim.log('good', `The line from ${l.name} is open`, { ref: l.id });
      if (!sim.s.milestones.rail) sim.s.milestones.rail = sim.min;
    }
    return true;
  }
  return false;
}
/** Where the crew of a depot is working. */
export function railhead(sim: Sim, s: Struct): Pt | null {
  const l = sim.rail(s.rail!);
  if (!l) return null;
  const n = l.pts.length / 2;
  const [a, b] = laid(sim, l);
  const i = Math.min(n - 1, Math.max(0, s.side ? n - 1 - b : a));
  return { x: l.pts[2 * i], y: l.pts[2 * i + 1] };
}

// Trains -----------------------------------------------------------------------------------------

/** The closest city along open track that has the parts for a train, or why there is none. */
export function trainYard(sim: Sim, l: RailLine, at: string): Place | string {
  const list = [at];
  let why = '';
  for (let i = 0; i < list.length; i++) {
    const p = sim.place(list[i])!;
    if (p.kind === 'city') {
      const g = (Object.keys(TRAIN_COST) as GoodId[]).find((k) => (p.stock[k] ?? 0) < TRAIN_COST[k]!);
      if (!g) return p;
      why ||= `${p.name} is short of ${GOODS[g].name.toLowerCase()} for a train (${Math.floor(p.stock[g] ?? 0)} of ${TRAIN_COST[g]})`;
    }
    for (const r of sim.s.rails) {
      const o = r.a === list[i] ? r.b : r.b === list[i] ? r.a : '';
      if (o && !list.includes(o) && (r === l || isOpen(sim, r))) list.push(o);
    }
  }
  return why || 'Trains are assembled in cities, and no city has track to this line';
}

export function buildTrain(sim: Sim, lineId: string, at: string): string {
  const l = sim.rail(lineId);
  if (!l || !sim.place(at)) return 'No such line';
  if (!isOpen(sim, l)) return 'The line has to be finished first';
  if (sim.s.trains.filter((t) => t.line === l.id).length >= TRAINS_PER_LINE) return `${TRAINS_PER_LINE} trains are all one line can hold`;
  const p = trainYard(sim, l, at);
  if (typeof p === 'string') return p;
  for (const g of Object.keys(TRAIN_COST) as GoodId[]) p.stock[g]! -= TRAIN_COST[g]!;
  const num = sim.s.trains.reduce((m, t) => Math.max(m, +t.name.slice(3)), 0) + 1;
  const side = l.a === at ? 0 : 1;
  const s = side ? l.pts.length / 2 - 1 : 0;
  sim.s.trains.push({
    id: sim.id('t'), name: `TR-${num}`, line: l.id, state: 'assembly', timer: TRAIN_BUILD, at, dir: side ? -1 : 1, s, v: 0, cargo: [], quality: 1,
    rule: 'full', every: 12, nextAt: 0, since: sim.min, wait: '', moved: 0, x: l.pts[2 * s], y: l.pts[2 * s + 1],
  });
  return '';
}

const other = (l: RailLine, at: string) => (l.a === at ? l.b : l.a);

/** Kilograms at one station that the other end is asking for. */
function waiting(sim: Sim, from: string, to: string): number {
  let kg = 0;
  for (const g of GOOD_IDS) kg += Math.min(sim.give(from, to, g), sim.want(to, g, from)) * GOODS[g].kg;
  return kg;
}

/** Something on board is about to run out at the far end. */
const urgent = (sim: Sim, t: Train, to: string) => t.cargo.some((c) => c.qty >= 4 && (sim.place(to)!.stock[c.good] ?? 0) < sim.target(sim.place(to)!, c.good) * 0.25);

/** Puts whatever the far end lacks most on board, up to capacity. */
function loadTrain(sim: Sim, t: Train, p: Place, to: string) {
  const list = GOOD_IDS.map((g) => ({ g, q: Math.floor(Math.min(sim.give(p.id, to, g), sim.want(to, g, p.id))) }))
    .filter((c) => c.q >= 1)
    .sort((a, b) => sim.want(to, b.g, p.id) / sim.target(sim.place(to)!, b.g) - sim.want(to, a.g, p.id) / sim.target(sim.place(to)!, a.g));
  let room = TRAIN_KG - kgOf(t.cargo);
  for (const c of list) {
    const q = Math.min(c.q, Math.floor(room / GOODS[c.g].kg));
    if (q < 1) continue;
    p.stock[c.g]! -= q;
    room -= q * GOODS[c.g].kg;
    const have = t.cargo.find((i) => i.good === c.g);
    if (have) have.qty += q;
    else t.cargo.push({ good: c.g, qty: q });
  }
  if (list.length) sim.recount();
}

export function minuteTrains(sim: Sim) {
  for (const t of sim.s.trains) {
    const l = sim.rail(t.line);
    if (!l) continue;
    if (t.state === 'assembly') {
      t.timer--;
      if (t.timer <= 0) {
        t.state = 'dock';
        t.since = sim.min;
        t.timer = 0;
        t.nextAt = sim.min + 60;
        sim.log('good', `${t.name} is ready at ${sim.nameOf(t.at!)}`, { ref: t.id });
      }
      continue;
    }
    if (t.state !== 'dock' || !t.at) continue;
    const p = sim.place(t.at)!;
    if (t.timer > 0) {
      t.timer--;
      t.wait = '';
      if (t.timer > 0) continue;
      if (t.cargo.length) {
        const n = t.cargo.reduce((s, i) => s + i.qty, 0);
        t.moved += n;
        deliverTo(sim, p, t.cargo, t.quality, t.name);
        t.cargo = [];
        t.quality = 1;
        sim.recount();
      }
      t.since = sim.min;
    }
    if (Math.floor(sim.min) % 5) continue;
    const to = other(l, t.at);
    if (!isOpen(sim, l)) {
      t.wait = 'The track is being rebuilt';
      continue;
    }
    loadTrain(sim, t, p, to);
    const share = kgOf(t.cargo) / TRAIN_KG;
    const waited = sim.min - t.since;
    let go = false;
    if (t.rule === 'timed') {
      go = sim.min >= t.nextAt && waited >= 20;
      t.wait = go ? '' : `${Math.round(share * 100)}% loaded, leaves in ${Math.max(1, Math.round((t.nextAt - sim.min) / 60))}h`;
    } else {
      go = waited >= 20 && (share >= 0.8 || (waited >= 90 && waiting(sim, to, t.at) > TRAIN_KG * 0.5) || (waited >= 60 && urgent(sim, t, to)) || (waited >= 240 && share >= 0.25) || (waited >= 720 && share > 0.05));
      t.wait = go ? '' : share >= 0.8 ? 'Loaded, and about to leave' : `Waiting to fill up, ${Math.round(share * 100)}% loaded`;
    }
    if (!go) continue;
    const ahead = sim.s.trains.find((o) => o !== t && o.line === t.line && o.state === 'run' && o.dir === (to === l.b ? 1 : -1) && Math.abs(o.s - (to === l.b ? 0 : l.pts.length / 2 - 1)) * l.step < APART * 2);
    if (ahead) {
      t.wait = `Leaves once ${ahead.name} is clear`;
      continue;
    }
    if (t.rule === 'timed') t.nextAt = sim.min + t.every * 60;
    t.state = 'run';
    t.at = null;
    t.dir = to === l.b ? 1 : -1;
    t.wait = '';
  }
}

/** Minutes for a train to run between two samples, at the pace the track allows now. */
export function railTime(sim: Sim, l: RailLine, from: number, to: number): number {
  const lit = sim.railFeed(l);
  let t = 0;
  for (let i = Math.max(0, Math.floor(Math.min(from, to))); i < Math.min(l.pts.length / 2 - 1, Math.max(from, to)); i++) {
    const c = l.cond[Math.min(l.cond.length - 1, Math.floor(i / SECTION))];
    t += l.step / ((lit[i] ? FAST : CRAWL) * (c < 45 ? 0.45 : 1));
  }
  return t;
}

/** Sites beside finished track that a line's own crew can supply from either base. */
export const railSide = (sim: Sim, s: Struct): RailLine | null => {
  if (s.kind === 'rail') return null;
  for (const l of sim.s.rails) {
    const n = l.pts.length / 2;
    const [a, b] = laid(sim, l);
    for (let i = 0; i < n; i++) if ((i <= a || i >= n - 1 - b) && Math.hypot(l.pts[2 * i] - s.x, l.pts[2 * i + 1] - s.y) < 9) return l;
  }
  return null;
};
/** Every ten minutes a crew brings a crate of each thing a trackside site lacks. */
export function supplyByRail(sim: Sim) {
  if (!sim.s.rails.length) return;
  for (const s of sim.s.structs) {
    if (s.kind === 'rail' || (s.state !== 'supply' && !s.fix)) continue;
    const l = railSide(sim, s);
    if (!l) continue;
    for (const g of Object.keys(s.need) as GoodId[]) {
      if (sim.want(s.id, g) < 1) continue;
      const from = [l.a, l.b].find((p) => sim.spare(p, g) >= 1);
      if (!from) continue;
      sim.place(from)!.stock[g]! -= 1;
      s.got[g] = (s.got[g] ?? 0) + 1;
    }
  }
}

export function stepTrain(sim: Sim, t: Train) {
  if (t.state !== 'run') {
    t.px = t.x;
    t.py = t.y;
    return;
  }
  const l = sim.rail(t.line);
  if (!l) return;
  const n = l.pts.length / 2;
  const i = Math.min(n - 1, Math.max(0, Math.round(t.s)));
  const lit = sim.railFeed(l);
  const cond = l.cond[Math.min(l.cond.length - 1, Math.floor(i / SECTION))];
  t.px = t.x;
  t.py = t.y;
  if (cond <= 5) {
    t.v = 0;
    if (!t.wait) sim.log('bad', `${t.name} is held by broken track`, { ref: t.id });
    t.wait = 'The track ahead is broken';
    return;
  }
  t.wait = lit[i] ? (cond < 45 ? 'Slow over worn track' : '') : 'No power on this stretch, so it crawls';
  const goal = (lit[i] ? FAST : CRAWL) * (cond < 45 ? 0.45 : 1);
  // Trains going opposite ways pass each other, but none runs into the one ahead of it.
  let gap = 1e9;
  for (const o of sim.s.trains) {
    if (o === t || o.line !== t.line || o.state !== 'run' || o.dir !== t.dir) continue;
    const q = (o.s - t.s) * t.dir * l.step;
    if ((q > 0 || (q === 0 && o.id < t.id)) && q < gap) gap = q;
  }
  if (gap < APART) t.wait = 'Keeps its distance from the train ahead';
  t.v += ((gap < APART ? 0 : goal) - t.v) * (gap < APART ? 0.3 : 0.05);
  t.s += (t.dir * t.v * DT) / l.step;
  if (Math.round(t.s) !== i) trainRaid(sim, t, cellAt(l.pts[2 * i], l.pts[2 * i + 1]), l.step);
  const done = t.dir > 0 ? t.s >= n - 1 : t.s <= 0;
  if (done) {
    t.s = t.dir > 0 ? n - 1 : 0;
    t.at = t.dir > 0 ? l.b : l.a;
    t.state = 'dock';
    t.v = 0;
    t.wait = '';
    t.timer = 15 + Math.round(kgOf(t.cargo) / 200);
    t.since = sim.min;
  }
  const a = Math.min(n - 1, Math.floor(t.s));
  const b = Math.min(n - 1, a + 1);
  t.x = l.pts[2 * a] + (l.pts[2 * b] - l.pts[2 * a]) * (t.s - a);
  t.y = l.pts[2 * a + 1] + (l.pts[2 * b + 1] - l.pts[2 * a + 1]) * (t.s - a);
}
