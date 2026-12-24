import { siteName } from './build';
import { useMul } from './economy';
import { GOOD_IDS, GOODS, type GoodId, type Stock } from './goods';
import { defOf } from './places';
import type { Sim } from './sim';
import { Ground, inMap, W } from './terrain';
import type { Mods, Place, Struct } from './types';

export type Mod = keyof Mods;
export const MODS: Record<Mod, { name: string; many: string; blurb: string; cost: Stock; min: number; max: number }> = {
  docks: { name: 'Loading dock', many: 'loading docks', blurb: 'One more robot loads or unloads at a time.', cost: { metals: 2, ceramics: 1 }, min: 2, max: 16 },
  bays: { name: 'Charging bay', many: 'charging bays', blurb: 'One more robot charges at a time, half as fast again as at a generator.', cost: { cells: 2, metals: 1 }, min: 0, max: 16 },
  benches: { name: 'Repair bench', many: 'repair benches', blurb: 'One more robot is repaired at a time. Uses machine parts.', cost: { parts: 3, metals: 2 }, min: 0, max: 6 },
  store: { name: 'Storage block', many: 'storage blocks', blurb: 'Room for 60 more crates.', cost: { ceramics: 3, resins: 2 }, min: 1, max: 12 },
};
export const MOD_IDS = Object.keys(MODS) as Mod[];
export const STORE_BLOCK = 60;
const SHELL: Stock = { ceramics: 8, metals: 8, resins: 4 };
export const FIRST: Mods = { docks: 4, bays: 4, benches: 1, store: 3 };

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

/** Places a centre passes goods to and from, by standing order or by rail, straight or through other centres. */
export function serves(sim: Sim, id: string, not = ''): Place[] {
  const key = `${id}|${not}`;
  let out = sim.serveCache.get(key);
  if (out) return out;
  const seen = new Set([id, not]);
  const list = [id];
  out = [];
  for (let k = 0; k < list.length; k++) {
    const links = [
      ...sim.s.standing.map((o) => [o.a, o.b]),
      ...sim.s.rails.map((l) => [l.a, l.b]),
    ];
    for (const [a, b] of links) {
      const o = a === list[k] ? b : b === list[k] ? a : '';
      if (!o || seen.has(o)) continue;
      seen.add(o);
      const p = sim.place(o);
      if (p?.dc) list.push(o);
      else if (p?.joined) out.push(p);
    }
  }
  sim.serveCache.set(key, out);
  return out;
}

/** What a centre keeps: the player's pick, or whatever the places it serves use up. */
export function holds(sim: Sim, p: Place): GoodId[] {
  if (p.dc!.hold) return p.dc!.hold;
  const key = `h${p.id}`;
  let out = sim.holdCache.get(key);
  if (!out) {
    const all = serves(sim, p.id);
    out = GOOD_IDS.filter((g) => all.some((q) => defOf(q.key).uses[g]));
    sim.holdCache.set(key, out);
  }
  return out;
}

/** Crates a day the places beyond a centre use, leaving out the one asking. */
export const through = (sim: Sim, p: Place, g: GoodId, not: string) =>
  serves(sim, p.id, not).reduce((n, q) => n + (defOf(q.key).uses[g] ?? 0) * q.size * useMul(q, g), 0);

/** Crates of one good a centre aims to keep. */
export function shareOf(sim: Sim, p: Place, g: GoodId): number {
  const h = holds(sim, p);
  return h.includes(g) ? Math.floor(capacity(p) / h.length) : 0;
}
export const worksNeed = (p: Place, g: GoodId) => (p.dc?.works ? Math.max(0, (p.dc.works.need[g] ?? 0) - (p.dc.works.got[g] ?? 0)) : 0);

export function centreWant(sim: Sim, p: Place, g: GoodId): number {
  const due = sim.due(p.id, g);
  const work = worksNeed(p, g);
  let coming = 0;
  for (const k of GOOD_IDS) coming += sim.due(p.id, k);
  const room = Math.max(0, capacity(p) - total(p.stock) - coming);
  return Math.max(0, work - due) + Math.min(room, Math.max(0, shareOf(sim, p, g) - (p.stock[g] ?? 0) - Math.max(0, due - work)));
}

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
  for (const g of sim.s.groups) if (g.home === id) g.home = 'p0';
  sim.refresh();
  return '';
}

export interface Limit { mod: Mod; text: string; fix: string; now: number }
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
      text: `${p[mod]} ${p[mod] === 1 ? MODS[mod].name.toLowerCase() : MODS[mod].many} cannot keep up with ${what}. ${here} waiting now, ${(f?.queue ?? 0).toFixed(1)} on average`,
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
    }
  }
  return out.sort((a, b) => b.now - a.now);
}
/** What keeps a centre from being useful when nothing is queueing. */
export function idleWhy(sim: Sim, p: Place): string {
  if (!p.dc) return '';
  if (!serves(sim, p.id).length && !p.dc.hold) return 'Nothing is linked to it yet. Set a standing order from a city to here, and another from here to the places around it';
  if (total(p.stock) < capacity(p) * 0.05) return 'Its shelves are empty. More robots or a train on the way in would fill it';
  return '';
}
