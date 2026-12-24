import { covered } from './build';
import { CAUTION, findPath, RESERVE, toCharger, type PathResult } from './graph';
import { GOOD_IDS, GOODS, kgOf, type GoodId } from './goods';
import { defOf, isBase } from './places';
import { giveJob, isFree, sendHome, sendRepair, startRescue } from './robots';
import { batteryCap, payload, ROBOT_TYPES, ROBOTS, type Kit } from './robotTypes';
import { whyNoRoute } from './explain';
import type { Sim } from './sim';
import type { Group, Item, Job, Robot, Standing } from './types';

export const cautionName = (sim: Sim, r: { group?: string | null }) => (r.group ? sim.s.groups.find((q) => q.id === r.group)?.caution : null) ?? 'balanced';
export function cautionOf(sim: Sim, r: { group?: string | null }) {
  const g = r.group ? sim.s.groups.find((q) => q.id === r.group) : null;
  return CAUTION[g?.caution ?? 'balanced'];
}

export interface TripPlan {
  ok: boolean;
  /** why it cannot go, or what to watch for */
  why: string;
  toSrc: PathResult | null;
  toDst: PathResult | null;
  /** minutes until the goods are handed over */
  time: number;
  /** battery left at the destination, in units */
  left: number;
  cap: number;
  fall: number;
  mule: number;
  /** battery needed from the destination to the closest charger */
  home: number;
  stops: number;
  /** something worth knowing that does not stand in the way */
  note?: string;
}

const loadMin = (kg: number) => 4 + kg / 28;

/** Works out a full trip before anything is sent: collect, deliver, and still reach a charger. */
export function planTrip(sim: Sim, r: Robot, src: string, dst: string, items: Item[], battery = r.battery): TripPlan {
  const cap = batteryCap(r);
  const kg = kgOf(items);
  const load = kg / payload(r);
  const res: TripPlan = { ok: false, why: '', toSrc: null, toDst: null, time: 0, left: 0, cap, fall: 0, mule: 0, home: 0, stops: 0 };
  const caution = cautionOf(sim, r);
  if (!r.at) {
    res.why = 'Robot is out on a job';
    return res;
  }
  if (load > 1.001) {
    res.why = `Too heavy: ${Math.round(kg)} kg, it can take ${Math.round(payload(r))} kg`;
    return res;
  }
  const nm = (id: string) => sim.nameOf(id);
  let b = battery;
  if (r.at !== src) {
    res.toSrc = findPath(sim, r, { at: r.at }, src, b, 0, { caution });
    if (!res.toSrc) {
      const any = findPath(sim, r, { at: r.at }, src, 1e6, 0, { ignoreBattery: true });
      res.why = any ? `Not enough battery to reach ${nm(src)}. It needs a charger on the way` : whyNoRoute(sim, r, r.at, src);
      return res;
    }
    b = res.toSrc.battery;
    res.time += res.toSrc.t;
  }
  res.time += loadMin(kg);
  // The last parts of a generator make a charger of the place they go to.
  const site = sim.struct(dst);
  const gen = site?.kind === 'generator' && site.state === 'supply' ? site : null;
  const opens = !!gen && covered(sim, gen, items);
  const home = opens ? 0 : toCharger(sim, r, dst) * RESERVE;
  res.home = home;
  // A robot that runs low on the way charges at the first chance, so a plan that arrives almost empty is the second choice.
  res.toDst = findPath(sim, r, { at: src }, dst, b, load, { caution, reserve: Math.max(home, cap * 0.15) }) ?? findPath(sim, r, { at: src }, dst, b, load, { caution, reserve: home });
  if (!res.toDst) {
    const loose = findPath(sim, r, { at: src }, dst, b, load, { caution });
    if (loose) {
      res.toDst = loose;
      const pct = Math.round((loose.battery / cap) * 100);
      res.why = gen ? `It would arrive with ${pct}% battery and wait there for the rest of the materials, because the generator is not finished with this load` : `It would arrive with ${pct}% battery and not make it back to a charger`;
      res.left = loose.battery;
    } else {
      const any = findPath(sim, r, { at: src }, dst, 1e6, load, { ignoreBattery: true });
      res.why = any
        ? gen
          ? `Battery runs out before ${nm(dst)}. It stands too far out, so place one closer to a base first`
          : `Battery runs out before ${nm(dst)}. Build a generator on the way, or lighten the load`
        : whyNoRoute(sim, r, src, dst);
      return res;
    }
  } else {
    res.ok = true;
    if (opens && res.toDst.battery < toCharger(sim, r, dst) * RESERVE) res.note = 'It waits there until the generator runs, charges, and comes back';
  }
  res.time += res.toDst.t + loadMin(kg);
  res.left = res.toDst.battery;
  res.stops = res.toDst.stops.length + (res.toSrc?.stops.length ?? 0);
  res.fall = 1 - (1 - res.toDst.fall) * (1 - (res.toSrc?.fall ?? 0));
  res.mule = res.toDst.mule;
  return res;
}

/** A load for a robot to carry on its way out to fetch another. */
export interface Along {
  dst: string;
  items: Item[];
}
/** What a robot could take along from where it stands: for the place it is going to, or for one that is hardly out of the way. */
export function alongs(sim: Sim, r: Robot, src: string): Along[] {
  if (!r.at || r.at === src || !sim.place(r.at)?.joined) return [];
  const straight = tripTime(sim, r, r.at, src, 0);
  if (!Number.isFinite(straight)) return [];
  const out: { a: Along; s: number }[] = [];
  for (const n of [...sim.s.places, ...sim.s.structs.filter((q) => q.state === 'supply')]) {
    if (n.id === r.at) continue;
    const more = n.id === src ? 0 : tripTime(sim, r, r.at, n.id, 1) + tripTime(sim, r, n.id, src, 0) - straight;
    if (more > straight * 0.25 + 15) continue;
    const p = pack(sim, r, r.at, n.id, null);
    if (p.items.length) out.push({ a: { dst: n.id, items: p.items }, s: (n.id === src ? 1 : 0) + p.urgency });
  }
  return out.sort((a, b) => b.s - a.s).slice(0, 5).map((q) => q.a);
}
/** Plans the way out with something for `along`, and then the real load from there. */
export function planBoth(sim: Sim, r: Robot, along: Along, src: string, dst: string, items: Item[]): TripPlan & { first: TripPlan } {
  const first = planTrip(sim, r, r.at!, along.dst, along.items);
  const then = planTrip(sim, { ...r, at: along.dst }, src, dst, items, first.toDst ? first.left : r.battery);
  return {
    ...then, first, ok: first.ok && then.ok, why: first.why || then.why, note: first.note ?? then.note, toDst: first.toDst && then.toDst, time: first.time + then.time,
    fall: 1 - (1 - first.fall) * (1 - then.fall), mule: 1 - (1 - first.mule) * (1 - then.mule), stops: first.stops + then.stops,
  };
}

export function haul(sim: Sim, r: Robot, src: string, dst: string, items: Item[], due: number, so?: string, along?: Along): boolean {
  const copy = (list: Item[]) => list.map((i) => ({ ...i }));
  const job: Job = { kind: 'haul', src, dst, items: copy(items), phase: 'toSrc', due, so, started: sim.min };
  const ok = giveJob(sim, r, along ? { kind: 'haul', src: r.at!, dst: along.dst, items: copy(along.items), phase: 'toSrc', due: 1e12, started: sim.min, next: job } : job);
  if (ok) sim.recount();
  return ok;
}

/** Trip minutes between two nodes for a kind of robot on a full battery. Cached until the map changes. */
export function tripTime(sim: Sim, kit: Kit, from: string, to: string, load: number): number {
  if (from === to) return 0;
  const k = `${kit.type}${+kit.spare}${from}>${to}${load > 0.5 ? 1 : 0}`;
  let t = sim.pathCache.get(k);
  if (t === undefined) {
    const res = Math.min(toCharger(sim, kit, to) * RESERVE, 1e5);
    const p = findPath(sim, kit, { at: from }, to, batteryCap(kit), load > 0.5 ? 0.9 : 0, { reserve: res });
    t = p ? p.t : Infinity;
    sim.pathCache.set(k, t);
  }
  return t;
}

/** Why no robot can bring anything to a site from anywhere on the network, or an empty string when one can. */
export function cutOff(sim: Sim, st: { id: string; x: number; y: number }): string {
  const from = sim.s.places.filter((p) => p.joined).sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y));
  for (const type of ROBOT_TYPES) for (const p of from) if (Number.isFinite(tripTime(sim, { type, spare: true, cover: false }, p.id, st.id, 0))) return '';
  const kit: Kit = { type: 'light', spare: true, cover: false };
  for (const p of from) if (findPath(sim, kit, { at: p.id }, st.id, 1e6, 0, { ignoreBattery: true })) return `Too far from power. The way from ${p.name} needs a generator, or a robot would not get back`;
  const why = whyNoRoute(sim, kit, from[0].id, st.id);
  return /cannot cross/.test(why) ? `${why}. Open the lane there and change that part of it` : why;
}

/** Who should supply a node: quickest round for a robot from the closest base, among those with enough to spare. */
export function rankSources(sim: Sim, dst: string, g: GoodId | null, qty: number): string[] {
  const d = sim.node(dst);
  if (!d) return [];
  const kit: Kit = { type: 'light', spare: true, cover: false };
  const leg = (a: { id: string; x: number; y: number }, b: { id: string; x: number; y: number }) => {
    const t = tripTime(sim, kit, a.id, b.id, 0);
    return Number.isFinite(t) ? t : Math.hypot(a.x - b.x, a.y - b.y) * 2.5 + 60;
  };
  const score = (p: { id: string; x: number; y: number }) => {
    const base = Math.min(...sim.bases().map((b) => leg(b, p)));
    const have = g ? sim.spare(p.id, g) : GOOD_IDS.reduce((n, k) => n + Math.min(sim.give(p.id, dst, k), sim.want(dst, k, p.id)), 0);
    return (base + leg(p, d)) * (1 + 1.5 * Math.max(0, 1 - have / Math.max(1, qty)));
  };
  return sim.s.places
    .filter((p) => p.id !== dst && p.joined && (g ? sim.spare(p.id, g) >= 1 : GOOD_IDS.some((k) => sim.give(p.id, dst, k) >= 1 && sim.want(dst, k, p.id) >= 1)))
    .map((p) => ({ id: p.id, s: score(p) }))
    .sort((a, b) => a.s - b.s)
    .map((p) => p.id);
}

/** Share of a node's need for something still uncovered, 0..1. */
export function shortage(sim: Sim, node: string, g: GoodId, from = ''): number {
  const p = sim.place(node);
  if (p) return Math.min(1, sim.want(node, g, from) / sim.target(p, g));
  const s = sim.struct(node);
  return s?.need[g] ? Math.min(1, sim.want(node, g) / s.need[g]!) : 0;
}

/** Fills a robot with what the destination misses most and the source can spare. */
export function pack(sim: Sim, r: Kit, src: string, dst: string, only: GoodId | null, level = 1): { items: Item[]; urgency: number } {
  const cap = payload(r);
  const p = sim.place(dst);
  const takes = p ? (p.dc ? null : p.plan ? { ...defOf(p.key).uses, ...p.plan.need } : defOf(p.key).uses) : (sim.struct(dst)?.need ?? {});
  const list = (only ? [only] : GOOD_IDS)
    .filter((g) => !takes || takes[g])
    .map((g) => {
      const cut = p ? sim.target(p, g) * (1 - level) : 0;
      return { g, want: Math.floor(sim.want(dst, g, src) - cut + 0.5), spare: sim.give(src, dst, g), u: shortage(sim, dst, g, src) };
    })
    .filter((c) => c.want >= 1 && c.spare >= 1)
    .sort((a, b) => b.u - a.u);
  const items: Item[] = [];
  let kg = 0;
  let us = 0;
  for (const c of list.slice(0, 4)) {
    const q = Math.min(c.want, c.spare, Math.floor((cap - kg) / GOODS[c.g].kg));
    if (q < 1) continue;
    items.push({ good: c.g, qty: q });
    kg += q * GOODS[c.g].kg;
    us += c.u * q * GOODS[c.g].kg;
  }
  return { items, urgency: kg ? us / kg : 0 };
}

/** Sites waiting for materials. A long road is supplied a few parts at a time, in order. */
function openSites(sim: Sim) {
  const seen = new Map<string, number>();
  return sim.s.structs.filter((st) => {
    if (st.state !== 'supply') return !!st.fix;
    if (!st.project) return true;
    const n = seen.get(st.project) ?? 0;
    seen.set(st.project, n + 1);
    return n < 4;
  });
}

const PRIO = { 1: 0.45, 2: 1, 3: 2.4 };

const TURNS = 3;
/** Gives work to free robots that belong to a group. */
export function autoDispatch(sim: Sim) {
  const s = sim.s;
  if (!s.groups.length) return;
  const free = s.robots.filter((r) => r.group && isFree(r));
  if (!free.length) return;
  // A few each minute, taking turns, so that no moment has to do the thinking for a whole fleet. Derived from the
  // clock so replays match.
  const cursor = Math.floor(sim.min) * TURNS;
  const idle = new Set<string>();
  for (let k = 0; k < Math.min(free.length, TURNS); k++) {
    const r = free[(cursor + k) % free.length];
    // Robots of one kind standing together have the same choices, so one empty search speaks for all of them.
    const like = `${r.type}${r.at}${r.group}${+r.spare}${+r.cover}`;
    if (idle.has(like)) continue;
    if (!assign(sim, r, s.groups.find((g) => g.id === r.group)!)) idle.add(like);
  }
}

/** Why a standing order has nothing to carry: what its ends lack most, and why the other end does not give it. */
function nothing(sim: Sim, o: Standing): string {
  let top = 0.35;
  let out = 'Both ends are well stocked';
  for (const [a, b] of o.both ? [[o.a, o.b], [o.b, o.a]] : [[o.a, o.b]])
    for (const g of o.good ? [o.good] : GOOD_IDS) {
      const need = sim.want(b, g, a) >= 1 ? shortage(sim, b, g, a) : 0;
      if (need <= top) continue;
      top = need;
      const have = Math.floor(sim.place(a)?.stock[g] ?? 0);
      const good = GOODS[g].name.toLowerCase();
      out = `${sim.nameOf(b)} is short of ${good}. ${have < 1 ? `${sim.nameOf(a)} has none` : sim.spare(a, g) < 1 ? `${sim.nameOf(a)} needs what it has` : `${sim.nameOf(a)} has only ${have}, for everyone it supplies`}`;
    }
  return out;
}

/** Gives a free robot the most worthwhile thing to do. False when there was nothing at all. */
function assign(sim: Sim, r: Robot, g: Group): boolean {
  const s = sim.s;
  if (!g) return false;
  const here = sim.place(r.at!);
  const base = !!here && isBase(here);
  if (r.cond < 45) {
    if (!base) sendHome(sim, r);
    else if (!here.benches) sendRepair(sim, r);
    return true;
  }
  if (base && (r.spare !== g.spare || r.cover !== g.cover)) {
    r.spare = g.spare;
    r.cover = g.cover;
    r.battery = Math.min(r.battery, batteryCap(r));
  }
  if (g.rescue) {
    let near: Robot | null = null;
    let nd = Infinity;
    for (const t of s.robots) {
      if (t.state !== 'stranded' || (t.rescuer && sim.robot(t.rescuer)?.job?.kind === 'rescue')) continue;
      const d = Math.hypot(t.x - r.x, t.y - r.y);
      if (d < nd) {
        nd = d;
        near = t;
      }
    }
    if (near && startRescue(sim, r, near)) return true;
  }
  interface Cand { src: string; dst: string; items: Item[]; so?: string; score: number }
  const cands: Cand[] = [];
  const consider = (src: string, dst: string, only: GoodId | null, weight: number, level: number, so?: string) => {
    const p = pack(sim, r, src, dst, only, level);
    if (!p.items.length) return 'nothing';
    const lead = tripTime(sim, r, r.at!, src, 0);
    if (lead === Infinity) return 'unreachable';
    const load = kgOf(p.items) / payload(r);
    const small = load < 0.35 && p.urgency < 0.75 && !sim.struct(dst);
    if (small) return 'small';
    const trip = tripTime(sim, r, src, dst, load);
    if (trip === Infinity) return 'range';
    const score = (weight * (0.25 + p.urgency) * (0.3 + load) * 100) / (lead + trip + 25);
    cands.push({ src, dst, items: p.items, so, score });
    return 'ok';
  };
  for (const o of s.standing) {
    if (o.group !== g.id || o.paused) continue;
    const res = [consider(o.a, o.b, o.good, PRIO[o.priority], o.level, o.id)];
    if (o.both) res.push(consider(o.b, o.a, o.good, PRIO[o.priority], o.level, o.id));
    // This robot cannot get to the start. That says nothing about the order itself.
    if (res.includes('unreachable') && !res.includes('ok') && !res.includes('range')) continue;
    o.note = res.includes('ok')
      ? ''
      : res.includes('range')
        ? whyNoRoute(sim, r, o.a, o.b)
        : res.includes('small')
          ? 'Waiting for a load worth sending'
          : nothing(sim, o);
  }
  if (g.build)
    for (const st of openSites(sim)) {
      for (const p of s.places) if (p.joined) consider(p.id, st.id, null, st.fix ? 1.2 : 1.6, 1);
    }
  cands.sort((p, q) => q.score - p.score);
  for (const c of cands.slice(0, 4)) {
    // The scores assume a full battery. Check the whole trip with the charge it really has.
    const plan = planTrip(sim, r, c.src, c.dst, c.items);
    if (plan.ok && haul(sim, r, c.src, c.dst, c.items, 1e12, c.so)) return true;
    // With a full battery this is the real answer, not just a robot that needs to charge first.
    const so = c.so && r.battery > batteryCap(r) * 0.9 ? s.standing.find((q) => q.id === c.so) : null;
    if (so && plan.why) so.note = `${ROBOTS[r.type].name}s: ${plan.why}${/enerator|charger on/.test(plan.why) ? '' : '. A generator on the way would help'}`;
  }
  if (cands.length && !base) {
    sendHome(sim, r);
    return true;
  }
  // Nothing to do: wait at the group's base if it has one, or at the closest.
  if (!base || (g.home && r.at !== g.home && sim.min - r.waitSince > 60)) sendHome(sim, r);
  return cands.length > 0;
}
