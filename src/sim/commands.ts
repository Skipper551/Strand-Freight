import { placeStruct } from './build';
import { haul, type Along } from './dispatch';
import { resample } from './lanes';
import { cancelJob, isFree, resume, sendHome, startRescue } from './robots';
import { batteryCap, ROBOTS } from './robotTypes';
import { isBase } from './places';
import { canAfford, type Sim } from './sim';
import { Ground, inMap } from './terrain';
import type { Group, Item, Lane, Robot, RobotType, Standing } from './types';
import type { GoodId } from './goods';

/** Everything the player, or a bot, can do. Each returns an error message, or an empty string. */

export interface Snap {
  /** node id, or null when it is a point on a lane */
  node: string | null;
  lane: string | null;
  x: number;
  y: number;
}

/** Finds the place, site or lane a line end can join. */
export function snapTo(sim: Sim, x: number, y: number, reach: number): Snap | null {
  let best: Snap | null = null;
  let bd = Infinity;
  for (const n of sim.nodes()) {
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < Math.max(reach, n.r) && d < bd) {
      bd = d;
      best = { node: n.id, lane: null, x: n.x, y: n.y };
    }
  }
  if (best) return best;
  for (const l of sim.s.lanes) {
    if (l.retired) continue;
    for (let i = 0; i < l.pts.length; i += 2) {
      const d = Math.hypot(l.pts[i] - x, l.pts[i + 1] - y);
      if (d < reach && d < bd) {
        bd = d;
        best = { node: null, lane: l.id, x: l.pts[i], y: l.pts[i + 1] };
      }
    }
  }
  return best;
}

const endName = (sim: Sim, s: Snap) => (s.node ? sim.nameOf(s.node) : (sim.lane(s.lane!)?.name.split(' to ')[0] ?? 'junction') + ' road');

export function addLane(sim: Sim, raw: { x: number; y: number }[], from: Snap, to: Snap): Lane {
  const line = [{ x: from.x, y: from.y }, ...raw, { x: to.x, y: to.y }];
  const { pts, step } = resample(line, 0);
  const l: Lane = { id: sim.id('l'), name: `${endName(sim, from)} to ${endName(sim, to)}`, pts, step, closed: false, retired: false };
  sim.s.lanes.push(l);
  sim.refresh();
  rerouteAll(sim);
  return l;
}

/** Replaces the part of a lane between two points on it with a new line. */
export function spliceLane(sim: Sim, id: string, raw: { x: number; y: number }[], ia: number, ib: number): Lane | null {
  const old = sim.lane(id);
  if (!old || old.retired) return null;
  let line = raw;
  if (ia > ib) {
    [ia, ib] = [ib, ia];
    line = [...raw].reverse();
  }
  const at = (i: number) => ({ x: old.pts[2 * i], y: old.pts[2 * i + 1] });
  const n = old.pts.length / 2;
  const full = [];
  for (let i = 0; i <= ia; i++) full.push(at(i));
  full.push(...line);
  for (let i = ib; i < n; i++) full.push(at(i));
  const { pts, step } = resample(full, 0);
  const l: Lane = { ...old, id: sim.id('l'), pts, step };
  old.retired = true;
  sim.s.lanes.push(l);
  sim.refresh();
  rerouteAll(sim);
  return l;
}

/** Puts a lane back the way it was, in place of whatever it was changed into. */
export function restoreLane(sim: Sim, was: Lane, now?: string): Lane {
  const n = now ? sim.lane(now) : null;
  if (n) n.retired = true;
  const l: Lane = { ...was, pts: [...was.pts], id: sim.id('l'), retired: false };
  sim.s.lanes.push(l);
  sim.refresh();
  rerouteAll(sim);
  return l;
}

export function closeLane(sim: Sim, id: string, closed: boolean) {
  const l = sim.lane(id);
  if (!l) return;
  l.closed = closed;
  sim.refresh();
  rerouteAll(sim);
}

export function removeLane(sim: Sim, id: string) {
  const l = sim.lane(id);
  if (!l) return;
  l.retired = true;
  sim.refresh();
  rerouteAll(sim);
}

/** Robots under way look for a better or still open route. */
export function rerouteAll(sim: Sim) {
  for (const r of sim.s.robots) if (r.job && r.state === 'move') resume(sim, r);
}

export function sendHaul(sim: Sim, rid: string, src: string, dst: string, items: Item[], due = 1e12, along?: Along): string {
  const r = sim.robot(rid);
  if (!r || !isFree(r)) return 'That robot is busy';
  if (!sim.place(src)?.joined) return `${sim.nameOf(src)} is not on the network yet, so nothing can be collected there`;
  return haul(sim, r, src, dst, items, due, undefined, along) ? '' : 'No route it can take';
}

/** What still helps a robot nobody can reach. */
const HOPE = 'A generator within reach of it lets it charge, or a recovery crew carries it home after a day and a half';
export function recall(sim: Sim, rid: string): string {
  const r = sim.robot(rid);
  if (!r) return 'No such robot';
  if (r.state === 'stranded') return `It is stranded. ${HOPE}`;
  if (r.job) cancelJob(sim, r);
  else sendHome(sim, r);
  return '';
}

/** Sends the closest free robot that can manage it to a stranded one. */
export function rescue(sim: Sim, tid: string): string {
  const t = sim.robot(tid);
  if (!t || t.state !== 'stranded') return 'It does not need help';
  const free = sim.s.robots.filter(isFree).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y));
  if (!free.length) return `No robot is free to go. ${HOPE}`;
  for (const r of free) if (startRescue(sim, r, t)) return '';
  return `No free robot can get there and back. ${HOPE}`;
}

export function setKit(sim: Sim, rid: string, spare: boolean, cover: boolean): string {
  const r = sim.robot(rid);
  if (!r) return 'No such robot';
  const p = r.at ? sim.place(r.at) : null;
  if (!p || !isBase(p) || r.job) return 'Loadouts change at a base';
  r.spare = spare;
  r.cover = cover;
  r.battery = Math.min(r.battery, batteryCap(r));
  return '';
}

export function assemble(sim: Sim, place: string, type: RobotType, group: string | null = null): string {
  const p = sim.place(place);
  if (!p || p.kind !== 'city' || !p.joined) return 'Robots are built in cities';
  const queued = sim.s.places.reduce((n, q) => n + q.yard.length, 0);
  if (sim.s.robots.length + queued >= sim.fleetCap()) return `Fleet allowance is full (${sim.fleetCap()}). Connect places and deliver more to raise it`;
  const cost = ROBOTS[type].cost;
  if (!canAfford(p, cost)) return `Not enough materials in stock at ${p.name}`;
  for (const g of Object.keys(cost) as GoodId[]) p.stock[g]! -= cost[g]!;
  p.yard.push({ type, done: 0, total: ROBOTS[type].build, group });
  return '';
}

export function buildAt(sim: Sim, kind: 'generator' | 'shelter', x: number, y: number): string {
  if (!inMap(x, y)) return 'Outside the scanned region';
  const c = Math.floor(y) * 480 + Math.floor(x);
  if (sim.terrain.ground[c] >= Ground.Shallow) return 'Cannot build in a river';
  if (sim.s.structs.some((s) => s.kind === kind && Math.hypot(s.x - x, s.y - y) < 5)) return `Too close to another ${kind}`;
  const near = sim.s.places.find((p) => Math.hypot(p.x - x, p.y - y) < 3);
  if (near) return `Too close to ${near.name}`;
  placeStruct(sim, kind, x, y);
  return '';
}

export function removeStruct(sim: Sim, id: string) {
  const s = sim.struct(id);
  if (!s) return;
  sim.s.structs = sim.s.structs.filter((q) => q !== s);
  sim.refresh();
  for (const r of sim.s.robots) if (r.job?.dst === id) cancelJob(sim, r);
}

const COLORS = ['#ffb454', '#6ee7c8', '#c7a6ff', '#ff8f8f', '#8fc7ff', '#e8e27a', '#ff9fd6', '#9fe08a'];
/** Free robots that no working group would miss. */
export const spareCrew = (sim: Sim, group: string) =>
  sim.s.robots.filter((r) => {
    if (r.group === group || !isFree(r)) return false;
    const q = sim.s.groups.find((c) => c.id === r.group);
    return !q || (!q.build && !sim.s.standing.some((o) => o.group === q.id && !o.paused));
  });
/** Puts them to work in a group and says how many that was. */
export function staff(sim: Sim, group: string) {
  const crew = spareCrew(sim, group);
  for (const r of crew) r.group = group;
  return crew.length;
}
export const staffLabel = (n: number) => (n === 1 ? 'Add the idle robot' : `Add the ${n} idle robots`);
export function addGroup(sim: Sim, name = ''): Group {
  const n = sim.s.groups.length;
  const g: Group = {
    id: sim.id('g'), name: name || `Group ${String.fromCharCode(65 + (n % 26))}`, color: COLORS[n % COLORS.length], home: '',
    build: false, rescue: true, caution: 'balanced', spare: false, cover: false,
  };
  sim.s.groups.push(g);
  return g;
}
export function setGroup(sim: Sim, rids: string[], gid: string | null) {
  for (const id of rids) {
    const r = sim.robot(id);
    if (r) r.group = gid;
  }
}
export function removeGroup(sim: Sim, gid: string) {
  sim.s.groups = sim.s.groups.filter((g) => g.id !== gid);
  sim.s.standing = sim.s.standing.filter((s) => s.group !== gid);
  for (const r of sim.s.robots) if (r.group === gid) r.group = null;
}
/** Crates a place must have taken by hand before it accepts regular traffic. */
export const KNOWN_AT = 20;
export const knows = (sim: Sim, id: string) => {
  const p = sim.place(id);
  return !!p && (p.joined || p.received >= KNOWN_AT);
};
export const standingOpen = (sim: Sim) => sim.s.places.filter((p) => p.joined).length > 1;

export function addStanding(sim: Sim, a: string, b: string, group: string, good: GoodId | null = null, both = true): Standing | string {
  if (!standingOpen(sim)) return 'Standing orders open up once a first settlement joins the network';
  if (a === b) return 'Pick two different places';
  for (const id of [a, b]) if (!knows(sim, id)) return `${sim.nameOf(id)} takes regular traffic after ${KNOWN_AT} crates delivered by hand (now ${Math.floor(sim.place(id)?.received ?? 0)})`;
  if (sim.s.standing.some((q) => q.group === group && q.good === good && ((q.a === a && q.b === b) || (q.both && both && q.a === b && q.b === a)))) return 'That standing order already exists';
  const s: Standing = { id: sim.id('q'), a, b, good, both, group, priority: 2, level: 1, paused: false, moved: 0, note: 'Waiting for a free robot' };
  sim.s.standing.push(s);
  sim.links();
  return s;
}
export function removeStanding(sim: Sim, id: string) {
  sim.s.standing = sim.s.standing.filter((q) => q.id !== id);
  sim.links();
}
export type { Robot };
