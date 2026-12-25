import type { GoodId } from './goods';
import { PLACE_DEFS } from './places';
import { cellInfo, findPath } from './graph';
import { laneGeo, type LaneGeo } from './lanes';
import { blockReason, steepness, stepCost } from './move';
import { batteryCap, ROBOT_TYPES, ROBOTS, type Kit } from './robotTypes';
import type { Sim } from './sim';
import { Ground, GROUND_NAMES } from './terrain';
import type { Span } from './section';
import type { Lane, RobotType } from './types';

export interface Reason {
  text: string;
  tone: 'good' | 'plain' | 'warn' | 'bad';
}
export interface Survey {
  km: number;
  climb: number;
  /** minutes under way */
  t: number;
  battery: number;
  fall: number;
  mule: number;
  /** sample ranges it cannot cross */
  blocks: { from: number; to: number; why: string }[];
  reasons: Reason[];
}

const WHY = { scree: 'Scree', deep: 'Deep river', steep: 'Too steep', '': '' };

type Tally = { cells: number; t: number; base: number; d: number; f: number };

/** Walks a stretch and explains what it costs a robot, by kind of ground. */
export function survey(sim: Sim, kit: Kit, spans: { lane: Pick<Lane, 'pts' | 'step'>; geo: LaneGeo; a: number; b: number; load?: number }[], load: number, cond = 95): Survey {
  const out: Survey = { km: 0, climb: 0, t: 0, battery: 0, fall: 0, mule: 0, blocks: [], reasons: [] };
  const tally = new Map<string, Tally>();
  const spec = ROBOTS[kit.type];
  let f = 0;
  let mule = 0;
  let rain = 0;
  let n = 0;
  for (const sp of spans) {
    const a = Math.round(sp.a);
    const b = Math.round(sp.b);
    const dir = b >= a ? 1 : -1;
    const full = sp.load ?? load;
    for (let i = a; i !== b; i += dir) {
      const gi = dir > 0 ? i : i - 1;
      const c = cellInfo(sim, sp.geo.cell[i], sp.geo.grade[gi] * dir);
      const len = sp.lane.step;
      n += len;
      const why = blockReason(kit.type, c);
      const steep = steepness(c) / spec.maxSteep;
      const paved = c.bridge || (c.road > 0 && c.ground !== Ground.Deep);
      if (c.grade > 0) out.climb += c.grade * len;
      if (why) {
        const last = out.blocks[out.blocks.length - 1];
        if (last && Math.abs(last.to - i) <= 2 && last.why === WHY[why]) last.to = i;
        else out.blocks.push({ from: i, to: i, why: WHY[why] });
        continue;
      }
      const st = stepCost(kit.type, c, full, cond);
      out.t += len / st.v;
      out.battery += st.drain * len;
      f += st.fall * len;
      mule += sim.muleAt(sp.geo.cell[i]) * len;
      rain += c.rain * len;
      const key = paved ? 'Road' : steep > 0.42 && c.ground < Ground.Shallow ? 'Steep ground' : c.ground === Ground.Open && c.trail > 0.35 ? 'Worn trail' : GROUND_NAMES[c.ground];
      let t = tally.get(key);
      if (!t) tally.set(key, (t = { cells: 0, t: 0, base: 0, d: 0, f: 0 }));
      t.cells += len;
      t.t += len / st.v;
      t.base += len / (spec.speed * (1 - 0.22 * full));
      t.d += st.drain * len - spec.drain * (1 + 0.7 * full) * len;
      t.f += st.fall * len;
    }
  }
  out.km = n / 10;
  out.fall = 1 - Math.exp(-f);
  out.mule = 1 - Math.exp(-mule);
  const cap = batteryCap(kit);
  const list = [...tally.entries()].filter(([k]) => k !== 'Open ground').sort((p, q) => q[1].t - q[1].base + q[1].f * 200 - (p[1].t - p[1].base + p[1].f * 200));
  for (const [k, t] of list.slice(0, 5)) {
    const km = (t.cells / 10).toFixed(1);
    const slow = Math.round((1 - t.base / t.t) * 100);
    const bits: string[] = [];
    if (slow >= 8) bits.push(`${slow}% slower`);
    if (slow <= -5) bits.push(`${-slow}% faster`);
    if (t.d / cap > 0.03) bits.push(`${Math.round((t.d / cap) * 100)}% more battery`);
    if (t.f > 0.008) bits.push(`${pct(t.f)} fall risk`);
    out.reasons.push({ text: `${k}, ${km} km${bits.length ? `: ${bits.join(', ')}` : ''}`, tone: slow <= -5 || k === 'Road' ? 'good' : t.f > 0.06 ? 'bad' : t.f > 0.02 || slow > 35 ? 'warn' : 'plain' });
  }
  if (load > 0.75) out.reasons.push({ text: `Heavy load: slower, and falls hurt more`, tone: 'plain' });
  if (rain / Math.max(1, n) > 0.08) out.reasons.push({ text: 'Timefall on the way: slower, and it eats at cargo', tone: 'warn' });
  if (out.mule > 0.003) out.reasons.unshift({ text: `Passes a MULE camp: ${pct(out.mule)} chance of losing cargo`, tone: 'bad' });
  return out;
}

export const pct = (f: number) => (f > 0 && f < 0.01 ? '<1%' : `${Math.round(f * 100)}%`);

export function surveySpans(sim: Sim, kit: Kit, spans: Span[], load: number): Survey {
  return survey(sim, kit, spans.map((l) => {
    const lane = sim.lane(l.lane!)!;
    return { lane, geo: sim.geo(lane), a: l.a, b: l.b, load: l.load };
  }), load);
}

/** Checks a line that is still being drawn. */
export function surveyLine(sim: Sim, kit: Kit, line: Pick<Lane, 'pts' | 'step'>, load: number): Survey {
  const geo = laneGeo(sim.terrain, line);
  return survey(sim, kit, [{ lane: line, geo, a: 0, b: geo.n - 1 }], load);
}

/** Which robot types can use a lane from end to end. */
export function laneAccess(sim: Sim, line: Pick<Lane, 'pts' | 'step'>): Record<RobotType, string> {
  const out = {} as Record<RobotType, string>;
  for (const t of ROBOT_TYPES) {
    const s = surveyLine(sim, { type: t, spare: false, cover: false }, line, 0.5);
    out[t] = s.blocks[0]?.why ?? '';
  }
  return out;
}

/** Where more of a good could come from, for when nobody has any to spare. */
export function whereFrom(sim: Sim, g: GoodId): string {
  const by = PLACE_DEFS.filter((d) => d.makes[g]).sort((a, b) => b.makes[g]! - a.makes[g]!).map((d) => sim.s.places.find((p) => p.key === d.key)!);
  const on = by.filter((p) => p.joined);
  const off = by.filter((p) => !p.joined);
  if (!on.length) return `${off[0].name} makes it, but is not connected yet`;
  const names = on.map((p) => p.name).join(' and ');
  if (off.length) return `${names} cannot make enough. ${off[0].name} makes it too, once connected`;
  return `All of it is spoken for. ${names} would make more if supplied better`;
}

/** Which lanes a trip would need, ignoring closures and battery. */
function joined(sim: Sim, a: string, b: string, closedToo: boolean): string[] | null {
  const g = sim.graph();
  const from = new Map<string, { v: string; lane: string } | null>([[a, null]]);
  const q = [a];
  while (q.length) {
    const v = q.shift()!;
    if (v === b) {
      const out: string[] = [];
      for (let p = from.get(v); p; p = from.get(p.v)) out.push(p.lane);
      return out;
    }
    for (const [id, stops] of g.stops) {
      if (!stops.some((s) => s.v === v) || (!closedToo && sim.lane(id)?.closed)) continue;
      for (const s of stops) if (!from.has(s.v)) from.set(s.v, { v, lane: id }), q.push(s.v);
    }
  }
  return null;
}
/** Says in plain words why a robot has no way between two places. */
export function whyNoRoute(sim: Sim, kit: Kit, a: string, b: string): string {
  // Asked again and again by orders that wait for a route. The answer only changes with the lanes.
  const key = `${kit.type}${a}>${b}`;
  let t = sim.whyCache.get(key);
  if (t === undefined) sim.whyCache.set(key, (t = noRoute(sim, kit, a, b)));
  return t;
}
function noRoute(sim: Sim, kit: Kit, a: string, b: string): string {
  const na = sim.nameOf(a);
  const nb = sim.nameOf(b);
  if (!joined(sim, a, b, false)) {
    const all = joined(sim, a, b, true);
    if (!all) return `No lane joins ${na} and ${nb}`;
    const shut = all.map((id) => sim.lane(id)!).find((l) => l.closed);
    return `The lane ${shut?.name ?? ''} is closed, and there is no other way`;
  }
  if (findPath(sim, kit, { at: a }, b, 1e6, 0.6, { ignoreBattery: true })) return `Out of battery range from ${na} to ${nb}. A generator beside the lane would fix it`;
  return `A ${ROBOTS[kit.type].name} cannot cross the ground between ${na} and ${nb}`;
}

export interface Trouble {
  /** samples the trouble starts and ends at */
  from: number;
  to: number;
  kind: 'block' | 'mule';
  why: string;
}
/** The worst stretch of a lane: ground a robot type cannot cross, or else MULE ground. */
export function laneTrouble(sim: Sim, l: Lane, type: RobotType = 'light'): Trouble | null {
  const b = surveyLine(sim, { type, spare: false, cover: false }, l, 0.5).blocks;
  if (b.length) return { from: b[0].from, to: b[b.length - 1].to, kind: 'block', why: b[0].why };
  const cell = sim.geo(l).cell;
  let from = -1;
  let to = -1;
  for (let i = 0; i < cell.length; i++) if (sim.muleAt(cell[i]) > 0.0002) (from = from < 0 ? i : from), (to = i);
  return from < 0 ? null : { from, to, kind: 'mule', why: 'MULE camp' };
}

/** The lane that keeps every robot from a site, when changing it would help. */
export function blockedLane(sim: Sim, id: string): Lane | null {
  const near = (sim.graph().verts.get(id)?.edges ?? []).map((e) => sim.lane(e.lane)).filter((l): l is Lane => !!l && !l.retired);
  return [...near, ...sim.s.lanes.filter((l) => !l.retired && !near.includes(l))].find((l) => laneTrouble(sim, l)?.kind === 'block') ?? null;
}

/** Whether robots could get past the trouble on a lane by other lanes. */
export function hasBypass(sim: Sim, l: Lane): boolean {
  const t = laneTrouble(sim, l);
  const stops = sim.graph().stops.get(l.id) ?? [];
  if (!t) return true;
  const seen = new Set(stops.filter((s) => s.i <= t.from).map((s) => s.v));
  const goal = new Set(stops.filter((s) => s.i >= t.to).map((s) => s.v));
  const todo = [...seen];
  while (todo.length) {
    const v = todo.pop()!;
    if (goal.has(v)) return true;
    for (const e of sim.graph().verts.get(v)?.edges ?? []) {
      const n = e.a === v ? e.b : e.a;
      if (e.lane !== l.id && !seen.has(n)) seen.add(n), todo.push(n);
    }
  }
  return false;
}

/** The busiest lane past a camp. */
export function campLane(sim: Sim, c: { x: number; y: number }): Lane | null {
  let best: Lane | null = null;
  let top = 0;
  for (const l of sim.s.lanes) {
    if (l.retired || l.closed) continue;
    const { cell } = sim.geo(l);
    let risk = 0;
    for (let i = 0; i < cell.length; i++) if (Math.hypot(l.pts[2 * i] - c.x, l.pts[2 * i + 1] - c.y) < 18) risk += sim.muleAt(cell[i]);
    risk *= 1 + sim.s.robots.filter((r) => r.legs.some((g) => g.lane === l.id)).length;
    if (risk > top) (top = risk), (best = l);
  }
  return best;
}
