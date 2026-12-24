import { siteName } from './build';
import { bulk, useMul } from './economy';
import { makesOf, planLack } from './growth';
import { GOOD_IDS, GOODS, type GoodId, type Stock } from './goods';
import { defOf } from './places';
import type { Sim } from './sim';
import { Ground, inMap, W } from './terrain';
import type { Group, Item, Mods, Place, Struct } from './types';
import { addGroup, removeGroup, setGroup } from './commands';

export type Mod = keyof Mods;
export const MODS: Record<Mod, { name: string; many: string; blurb: string; cost: Stock; min: number; max: number }> = {
  docks: { name: 'Loading dock', many: 'loading docks', blurb: 'One more robot loads or unloads at a time.', cost: { metals: 2, ceramics: 1 }, min: 2, max: 16 },
  bays: { name: 'Charging bay', many: 'charging bays', blurb: 'One more robot charges at a time, half as fast again as at a generator.', cost: { cells: 2, metals: 1 }, min: 0, max: 16 },
  benches: { name: 'Repair bench', many: 'repair benches', blurb: 'One more robot is repaired at a time. Uses machine parts.', cost: { parts: 3, metals: 2 }, min: 0, max: 6 },
  store: { name: 'Storage block', many: 'storage blocks', blurb: 'Room for 120 more crates.', cost: { ceramics: 4, resins: 3 }, min: 1, max: 15 },
};
export const MOD_IDS = Object.keys(MODS) as Mod[];
export const STORE_BLOCK = 120;
const SHELL: Stock = { ceramics: 8, metals: 8, resins: 4 };
export const FIRST: Mods = { docks: 4, bays: 4, benches: 1, store: 4 };

export function centreCost(m: Partial<Mods>, shell = true): Stock {
  const out: Stock = shell ? { ...SHELL } : {};
  for (const k of MOD_IDS) for (const g of Object.keys(MODS[k].cost) as GoodId[]) if (m[k]) out[g] = (out[g] ?? 0) + MODS[k].cost[g]! * m[k]!;
  return out;
}

export function centreSpot(sim: Sim, x: number, y: number): string {
  if (!inMap(x, y)) return 'Outside the scanned region';
  const c = Math.floor(y) * W + Math.floor(x);
  if (sim.terrain.ground[c] >= Ground.Shallow) return 'Cannot build in a river';
  if (sim.terrain.slope[c] > 24) return 'Too steep to build on';
  const near = [...sim.s.places, ...sim.s.structs.filter((s) => s.kind === 'dc')].find((p) => Math.hypot(p.x - x, p.y - y) < 14);
  if (near) return `Too close to ${near.name}. Leave at least 1.4 km`;
  // Two sites on one spot would hide each other.
  const site = sim.s.structs.find((s) => !s.pts && Math.hypot(s.x - x, s.y - y) < 2);
  return site ? `${site.name} is in the way` : '';
}

/** Marks a site. The centre opens once everything has been delivered and the crew is done. */
export function placeCentre(sim: Sim, x: number, y: number, mods: Mods): Struct | string {
  const err = centreSpot(sim, x, y);
  if (err) return err;
  const s: Struct = {
    id: sim.id('s'), kind: 'dc', name: siteName(sim, 'Centre'), x, y, state: 'supply', need: centreCost(mods), got: {}, progress: 0, cond: 100, born: sim.min, mods: { ...mods },
  };
  sim.s.structs.push(s);
  sim.refresh();
  return s;
}
export const centreCrew = (m: Mods) => 240 + 15 * (m.docks + m.bays + m.benches + m.store);

/** A finished site becomes a place under the same id, so lanes and robots on their way still find it. */
export function openCentre(sim: Sim, s: Struct) {
  const m = s.mods!;
  sim.s.structs = sim.s.structs.filter((q) => q !== s);
  sim.s.places.push({
    id: s.id, key: 'dc', name: s.name, kind: 'dc', x: s.x, y: s.y, size: 1, trust: 100, joined: true, stock: {}, fill: {}, sat: 1, effects: [],
    docks: m.docks, bays: m.bays, benches: m.benches, yard: [], auto: null, received: 0, sizeHist: [], dc: { store: m.store, hold: null, works: null },
  });
  sim.log('good', `${s.name} is open. Give it a standing order or a line to fill it`, { ref: s.id });
  if (!sim.s.milestones.centre) sim.s.milestones.centre = sim.min;
}

export const total = (s: Stock) => GOOD_IDS.reduce((n, g) => n + (s[g] ?? 0), 0);
export const capacity = (p: Place) => p.dc!.store * STORE_BLOCK;

/** Places joined to this one by a standing order or by track. */
export function partners(sim: Sim, id: string): string[] {
  let out = sim.linkCache.get(id);
  if (out) return out;
  out = [];
  for (const o of [...sim.s.standing, ...sim.s.rails]) {
    const q = o.a === id ? o.b : o.b === id ? o.a : '';
    if (q && !out.includes(q)) out.push(q);
  }
  sim.linkCache.set(id, out);
  return out;
}

/** Places a centre passes goods to and from, by standing order or by rail, straight or through other centres. */
export function serves(sim: Sim, id: string, not = ''): Place[] {
  const key = `${id}|${not}`;
  let out = sim.serveCache.get(key);
  if (out) return out;
  const seen = new Set([id, not]);
  const list = [id];
  out = [];
  for (let k = 0; k < list.length; k++)
    for (const o of partners(sim, list[k])) {
      if (seen.has(o)) continue;
      seen.add(o);
      const p = sim.place(o);
      if (p?.dc) list.push(o);
      else if (p?.joined) out.push(p);
    }
  sim.serveCache.set(key, out);
  return out;
}

/** What a centre keeps: the player's pick, or whatever places beyond it need more of than they make. */
export function holds(sim: Sim, p: Place): GoodId[] {
  if (p.dc!.hold) return p.dc!.hold;
  const key = `h${p.id}`;
  let out = sim.holdCache.get(key);
  if (!out) {
    const all = serves(sim, p.id);
    out = GOOD_IDS.filter((g) => all.some((q) => (defOf(q.key).uses[g] ?? 0) > makesOf(q, g) || q.plan?.need[g]));
    sim.holdCache.set(key, out);
  }
  return out;
}

/**
 * How much a place leans on its centres for one good: fully, unless it trades directly with somewhere that makes it.
 * Without this a centre would fill its shelves for a city that is supplied from next door.
 */
function lean(sim: Sim, q: Place, g: GoodId): number {
  const makes = (id: string) => {
    const p = sim.place(id);
    return !!p && !p.dc && p.joined && makesOf(p, g) > (defOf(p.key).uses[g] ?? 0);
  };
  for (const o of sim.s.standing) if ((o.a === q.id && makes(o.b)) || (o.b === q.id && makes(o.a))) return 0.15;
  for (const l of sim.s.rails) if ((l.a === q.id && makes(l.b)) || (l.b === q.id && makes(l.a))) return 0.15;
  return 1;
}

/** Whether a good can reach a place from someone who makes it without passing through a given centre. */
export function otherWay(sim: Sim, p: Place, g: GoodId, not: string): boolean {
  const key = `?${p.id}|${g}|${not}`;
  const had = sim.steady.get(key);
  if (had !== undefined) return had > 0;
  const list = [p.id];
  let found = false;
  for (let k = 0; k < list.length && !found; k++)
    for (const id of partners(sim, list[k])) {
      const q = id === not || list.includes(id) ? undefined : sim.place(id);
      if (!q?.joined && !q?.dc) continue;
      if (!q.dc && makesOf(q, g) > (defOf(q.key).uses[g] ?? 0)) found = true;
      list.push(id);
    }
  sim.steady.set(key, found ? 1 : 0);
  return found;
}

/** Crates a day that places beyond a centre need brought in, leaving out the one asking. */
export function through(sim: Sim, p: Place, g: GoodId, not: string): number {
  const key = `${p.id}|${g}|${not}`;
  let n = sim.steady.get(key);
  if (n !== undefined) return n;
  n = 0;
  for (const q of serves(sim, p.id, not)) {
    const d = defOf(q.key);
    // Something being built has to arrive within a couple of days.
    const short = Math.max(0, ((d.uses[g] ?? 0) * useMul(q, g) - makesOf(q, g)) * bulk(q)) + planLack(q, g) / 2;
    if (short > 0) n += short * lean(sim, q, g);
  }
  sim.steady.set(key, n);
  return n;
}

/** Crates of one good a centre aims to keep: some shelf for everything, and most of it for what moves most. */
export function shareOf(sim: Sim, p: Place, g: GoodId): number {
  const key = `=${p.id}|${g}`;
  let n = sim.steady.get(key);
  if (n !== undefined) return n;
  const h = holds(sim, p);
  const all = h.reduce((a, k) => a + through(sim, p, k, ''), 0);
  n = h.includes(g) ? Math.floor(capacity(p) * (all ? 0.3 / h.length + (0.7 * through(sim, p, g, '')) / all : 1 / h.length)) : 0;
  sim.steady.set(key, n);
  return n;
}
/**
 * Crates that stops beyond a centre are short of right now. Each centre on the way passes the order on, less what it
 * already has, so a shortage three stops down the line reaches the place that can fill it.
 */
export function pull(sim: Sim, p: Place, g: GoodId, not: string): number {
  const key = `!${p.id}|${g}|${not}`;
  let n = sim.flow(key);
  if (n !== undefined) return n;
  // Guards against going round a loop of centres for ever.
  sim.flowCache.set(key, 0);
  n = 0;
  for (const id of partners(sim, p.id)) {
    const q = id === not ? undefined : sim.place(id);
    if (!q?.joined) continue;
    const gap = q.dc ? shareOf(sim, q, g) + pull(sim, q, g, p.id) : (defOf(q.key).uses[g] ?? 0) * useMul(q, g) > makesOf(q, g) || planLack(q, g) ? sim.target(q, g) * lean(sim, q, g) : 0;
    n += Math.max(0, gap - (q.stock[g] ?? 0) - sim.due(q.id, g));
  }
  sim.flowCache.set(key, n);
  return n;
}
/** No single good may take more of the floor than this, however short of it others are. */
const MOST = 0.35;

export const worksNeed = (p: Place, g: GoodId) => (p.dc?.works ? Math.max(0, (p.dc.works.need[g] ?? 0) - (p.dc.works.got[g] ?? 0)) : 0);

/** Crates of a good it is filling up to right now, with what others are waiting for counted in. */
export const aimOf = (sim: Sim, p: Place, g: GoodId) => {
  const own = shareOf(sim, p, g);
  return own ? Math.floor(Math.max(own, Math.min(own + pull(sim, p, g, ''), capacity(p) * MOST))) : 0;
};
/** Notes a load leaving a centre for a settlement: how far it is from here, and from the closest place that makes it. */
export function noteTrip(sim: Sim, p: Place, dst: string, items: Item[]) {
  if (!p.dc || !items.length) return;
  const g = items.reduce((a, b) => (b.qty > a.qty ? b : a)).good;
  const n = items.reduce((k, i) => k + i.qty, 0);
  p.dc.sent = (p.dc.sent ?? 0) + n;
  if (sim.place(dst)?.kind !== 'settlement') return;
  const to = sim.place(dst)!;
  const km = (q: Place) => Math.hypot(q.x - to.x, q.y - to.y) / 10;
  const far = Math.min(...sim.s.places.filter((q) => q.joined && !q.dc && q !== to && makesOf(q, g) > (defOf(q.key).uses[g] ?? 0)).map(km), 1e9);
  if (far >= 1e9) return;
  const u = (p.dc.use ??= { crates: 0, near: 0, far: 0 });
  // Older loads fade, so the figure follows what the centre does now.
  if (u.crates > 600) (u.near *= 0.5), (u.far *= 0.5), (u.crates *= 0.5);
  u.crates += n;
  u.near += km(p) * n;
  u.far += far * n;
}
/** Crates of a good a centre would like, room or no room: its own shelf, and what others are waiting for. */
function wish(sim: Sim, p: Place, g: GoodId, from: string): number {
  const own = shareOf(sim, p, g);
  if (!own) return 0;
  const aim = Math.max(own, Math.min(own + pull(sim, p, g, from), capacity(p) * MOST));
  return Math.max(0, aim - (p.stock[g] ?? 0) - Math.max(0, sim.due(p.id, g) - worksNeed(p, g)));
}
/**
 * Room for one good. Half of every other good's shelf stays reserved for it, so goods going one way can never
 * fill the floor and leave nowhere for goods going the other.
 */
function roomFor(sim: Sim, p: Place, g: GoodId): number {
  let n = capacity(p);
  for (const k of GOOD_IDS) {
    const have = (p.stock[k] ?? 0) + sim.due(p.id, k);
    n -= k === g ? have : Math.max(have, shareOf(sim, p, k) * 0.5);
  }
  // Its own reserved half is always open to it.
  return Math.max(0, n, shareOf(sim, p, g) * 0.5 - (p.stock[g] ?? 0) - sim.due(p.id, g));
}

export function centreWant(sim: Sim, p: Place, g: GoodId, from = ''): number {
  return Math.max(0, worksNeed(p, g) - sim.due(p.id, g)) + Math.min(roomFor(sim, p, g), wish(sim, p, g, from));
}
/** Crates that are wanted here or beyond, and that there is no room to take in. */
export const crowded = (sim: Sim, p: Place) => GOOD_IDS.reduce((n, g) => n + Math.max(0, wish(sim, p, g, '') - roomFor(sim, p, g)), 0);

/** Whether a robot's load fits. A little over is waved through, so rounding never leaves one at the door. */
export function fits(p: Place, crates: number): boolean {
  if (!p.dc) return true;
  const work = p.dc.works ? GOOD_IDS.reduce((n, g) => n + worksNeed(p, g), 0) : 0;
  return total(p.stock) + crates <= capacity(p) * 1.05 + work;
}

/** Puts goods away, building materials first. */
export function stow(p: Place, g: GoodId, n: number) {
  const w = Math.min(n, worksNeed(p, g));
  if (w > 0) p.dc!.works!.got[g] = (p.dc!.works!.got[g] ?? 0) + w;
  p.stock[g] = (p.stock[g] ?? 0) + n - w;
}

export function extend(sim: Sim, p: Place, m: Mod): string {
  const w = p.dc!.works;
  const now = (m === 'store' ? p.dc!.store : p[m]) + (w?.mods[m] ?? 0);
  if (now >= MODS[m].max) return `${MODS[m].max} ${MODS[m].many} is as many as one centre can run`;
  if (w && w.progress > 0) return 'The crew is already building. Order more when it is done';
  const works = (p.dc!.works ??= { mods: {}, need: {}, got: {}, progress: 0 });
  works.mods[m] = (works.mods[m] ?? 0) + 1;
  works.need = centreCost(works.mods, false);
  sim.recount();
  return '';
}
/** Drops an extension that has not been started. What was set aside goes back on the shelves. */
export function dropWorks(p: Place) {
  const w = p.dc?.works;
  if (!w) return;
  for (const g of Object.keys(w.got) as GoodId[]) p.stock[g] = (p.stock[g] ?? 0) + w.got[g]!;
  p.dc!.works = null;
}

export function centreTick(sim: Sim, p: Place, minutes: number) {
  const w = p.dc!.works;
  if (!w) return;
  const need = Object.keys(w.need) as GoodId[];
  for (const g of need) {
    const take = Math.min(worksNeed(p, g), Math.max(0, Math.floor((p.stock[g] ?? 0) - sim.held(p.id, g))));
    if (take < 1) continue;
    p.stock[g]! -= take;
    w.got[g] = (w.got[g] ?? 0) + take;
  }
  if (need.some((g) => worksNeed(p, g) > 0)) return;
  const n = MOD_IDS.reduce((k, m) => k + (w.mods[m] ?? 0), 0);
  w.progress += minutes / (60 + 30 * n);
  if (w.progress < 1) return;
  p.docks += w.mods.docks ?? 0;
  p.bays += w.mods.bays ?? 0;
  p.benches += w.mods.benches ?? 0;
  p.dc!.store += w.mods.store ?? 0;
  p.dc!.works = null;
  sim.log('good', `${p.name} has been extended`, { ref: p.id });
  sim.refresh();
}

/** Takes a centre down. Its stock goes with the crews. */
export function removeCentre(sim: Sim, id: string): string {
  const p = sim.place(id);
  if (!p?.dc) return 'No such centre';
  const l = sim.s.rails.find((q) => q.a === id || q.b === id);
  if (l) return `Take up ${l.name} first. It ends here`;
  sim.s.places = sim.s.places.filter((q) => q !== p);
  sim.s.standing = sim.s.standing.filter((o) => o.a !== id && o.b !== id);
  for (const g of sim.s.groups) if (g.home === id) g.home = '';
  sim.refresh();
  return '';
}

export interface Limit { mod: Mod; text: string; fix: string; now: number; /** nothing more of it can be added */ full?: boolean }
/** What is holding a base back, worst first, with numbers from the last half day. */
export function limits(sim: Sim, p: Place): Limit[] {
  const out: Limit[] = [];
  const add = (mod: Exclude<Mod, 'store'>, word: string, what: string) => {
    const f = p.flow?.[mod];
    const here = sim.s.robots.filter((r) => r.at === p.id && r.wait.startsWith(`Waiting for a ${word}`)).length;
    if (here < 2 && (f?.queue ?? 0) < 0.6) return;
    const n = Math.max(1, Math.ceil(Math.max(here, f?.queue ?? 0) * 0.6));
    out.push({
      mod, now: Math.max(here, f?.queue ?? 0),
      text: `${p[mod]} ${p[mod] === 1 ? MODS[mod].name.toLowerCase() : MODS[mod].many} cannot keep up with ${what}. ${here} waiting now${(f?.queue ?? 0) >= 0.1 ? `, ${(f?.queue ?? 0).toFixed(1)} on average` : ''}`,
      fix: p.dc ? `Add ${n} more, or send fewer, fuller loads` : mod === 'docks' ? 'Send fuller loads, or pass goods through a distribution centre' : 'A generator or a distribution centre on the way in would take the strain',
    });
  };
  add('docks', 'loading', 'the robots loading and unloading');
  add('bays', 'charging', 'the robots that need charge');
  add('benches', 'repair', 'the robots that need repair');
  if (p.dc) {
    const cap = capacity(p);
    const have = total(p.stock);
    const at = sim.s.robots.filter((r) => r.at === p.id && r.wait.startsWith('Waiting for room')).length;
    if (at || have > cap * 0.97) {
      const top = GOOD_IDS.reduce((a, b) => ((p.stock[b] ?? 0) > (p.stock[a] ?? 0) ? b : a));
      const used = holds(sim, p).includes(top);
      out.push({
        mod: 'store', now: at + 1,
        text: `Storage is full, ${Math.floor(have)} of ${cap} crates, mostly ${GOODS[top].name.toLowerCase()}${at ? `. ${at} waiting for room` : ''}`,
        fix: used ? 'Add a storage block, or take goods out faster' : `Nothing it serves uses ${GOODS[top].name.toLowerCase()}. Haul it out, or add a storage block`,
      });
    } else if (have > cap * 0.5) {
      const n = crowded(sim, p);
      if (n > cap * 0.25) out.push({ mod: 'store', now: 1, text: `Storage is too small for what passes through. Its shelves take ${cap} crates, and its places are waiting for ${Math.floor(n)} more than that`, fix: `Add ${many(Math.min(MODS.store.max, Math.ceil(n / STORE_BLOCK)), 'storage block')}, or open a second centre` });
    }
  }
  // A centre can only grow so far. After that the advice has to be something else.
  if (p.dc)
    for (const l of out) {
      const left = MODS[l.mod].max - (l.mod === 'store' ? p.dc.store : p[l.mod]) - (p.dc.works?.mods[l.mod] ?? 0);
      if (left > 0) continue;
      l.full = true;
      const on = p.dc.works?.mods[l.mod];
      l.fix = on ? `${many(on, MODS[l.mod].name.toLowerCase(), MODS[l.mod].many)} on order, and that is as many as one centre can run` : `It has as many ${MODS[l.mod].many} as one centre can run. Open a second centre near the places it serves, and share them out`;
    }
  return out.sort((a, b) => b.now - a.now);
}
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** The group that waits at a centre, if there is one. */
export const crewOf = (sim: Sim, p: Place) => sim.s.groups.find((q) => q.home === p.id) ?? null;

/**
 * Bases a crew at a centre: a group that waits there and takes over the orders between it and the places close by.
 * It takes a share of the robots that did that work until now, idle ones first.
 */
export function baseCrew(sim: Sim, p: Place, size?: number): Group {
  const q = crewOf(sim, p) ?? addGroup(sim, p.name);
  q.home = p.id;
  const mine = nearWork(sim, p);
  const from = new Set(mine.map((o) => o.group));
  for (const o of mine) o.group = q.id;
  from.delete(q.id);
  for (const id of from) {
    const g = sim.s.groups.find((x) => x.id === id);
    if (g) Object.assign(q, { cover: q.cover || g.cover, spare: q.spare || g.spare });
    const left = sim.s.standing.filter((o) => o.group === id).length;
    const all = sim.s.robots.filter((r) => r.group === id).sort((a, b) => +!!a.job - +!!b.job || Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    const n = Math.ceil((all.length * mine.length) / Math.max(1, mine.length + left));
    setGroup(sim, all.slice(0, Math.min(n, Math.max(1, all.length - 1))).map((r) => r.id), q.id);
  }
  sim.links();
  if (size !== undefined) sizeCrew(sim, p, size);
  return q;
}
/** Orders between a centre and the settlements it deals with directly. */
const nearWork = (sim: Sim, p: Place) => sim.s.standing.filter((o) => (o.a === p.id || o.b === p.id) && sim.place(o.a === p.id ? o.b : o.a)?.kind === 'settlement');
/** Robots worth basing at a centre to begin with: one for each place close by and a couple more, never a big part of the fleet. */
export const fairCrew = (sim: Sim, p: Place) => Math.max(1, Math.min(nearWork(sim, p).length + 2, Math.ceil(sim.s.robots.length * 0.2)));
/** The group the others are drawn from and sent back to. */
const pool = (sim: Sim, not: string) => {
  const n = (id: string) => sim.s.robots.filter((r) => r.group === id).length;
  return sim.s.groups.filter((g) => g.id !== not && !sim.place(g.home)?.dc).sort((a, b) => n(b.id) - n(a.id))[0];
};
/** Moves robots into a centre's crew or back out of it. At nought the crew is dropped and its orders go back too. */
export function sizeCrew(sim: Sim, p: Place, size: number) {
  const q = crewOf(sim, p);
  if (!q) return;
  const from = pool(sim, q.id);
  const near = (r: { x: number; y: number }) => Math.hypot(r.x - p.x, r.y - p.y);
  const mine = sim.s.robots.filter((r) => r.group === q.id).sort((a, b) => +!!a.job - +!!b.job || near(b) - near(a));
  if (size < mine.length) setGroup(sim, mine.slice(0, mine.length - size).map((r) => r.id), from?.id ?? null);
  else {
    const rest = sim.s.robots.filter((r) => r.group === (from?.id ?? null)).sort((a, b) => +!!a.job - +!!b.job || near(a) - near(b));
    setGroup(sim, rest.slice(0, size - mine.length).map((r) => r.id), q.id);
  }
  if (size > 0 || !from) return;
  for (const o of sim.s.standing) if (o.group === q.id) o.group = from.id;
  removeGroup(sim, q.id);
  sim.links();
}
/** Why robots waste time on the way to a centre's work, or an empty string. */
export function farCrew(sim: Sim, p: Place): string {
  if (!p.dc || !p.bays || crewOf(sim, p)) return '';
  const near = nearWork(sim, p);
  return near.length ? `No robots are based here, so others cross the map to work its ${near.length === 1 ? 'order' : `${near.length} orders`}` : '';
}

/** What keeps a centre from being useful when nothing is queueing. */
export function idleWhy(sim: Sim, p: Place): string {
  if (!p.dc) return '';
  if (!serves(sim, p.id).length && !p.dc.hold) return 'Nothing is linked to it yet. Set a standing order from a city to here, and another from here to the places around it';
  if (total(p.stock) < capacity(p) * 0.05) return 'Its shelves are empty. More robots or a train on the way in would fill it';
  return '';
}
