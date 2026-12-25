import { DAY } from './const';
import { bulk, usage } from './economy';
import { flowOf } from './flow';
import { GOODS, type GoodId, type Stock } from './goods';
import { defOf } from './places';
import type { Sim } from './sim';
import type { Place, Plan } from './types';

/**
 * What a place can become. Expansions are ordered by the player and raise what a place makes. Undertakings are asked for
 * by the places themselves, have a deadline, and change the region for good. Both are paid for in goods hauled there.
 */

const keys = (s: Stock) => Object.keys(s) as GoodId[];

// Expansions -------------------------------------------------------------------------------------

export interface Expansion {
  key: string;
  at: string;
  name: string;
  /** what the button says after "Expand" */
  what: string;
  good: GoodId;
  /** added share of what the place makes without any expansion, for each time it is built */
  add?: number;
  /** share of its use of the good that is left, for each time it is built */
  thrift?: number;
  need: Stock;
}
/** None of them asks for the good it makes, so a shortage never locks its own way out. */
export const EXPANSIONS: Expansion[] = [
  { key: 'foundry', at: 'harrow', name: 'Another foundry', what: 'the foundries', good: 'metals', add: 0.5, need: { ceramics: 26, parts: 8 } },
  { key: 'cellplant', at: 'harrow', name: 'Longer cell line', what: 'the cell plant', good: 'cells', add: 0.5, need: { metals: 26, electronics: 6 } },
  { key: 'resinworks', at: 'harrow', name: 'Resin vats', what: 'the resin works', good: 'resins', add: 0.5, need: { metals: 18, ceramics: 14 } },
  { key: 'repair', at: 'harrow', name: 'Machine shop', what: 'the machine shop', good: 'parts', add: 2, need: { metals: 24, resins: 12 } },
  { key: 'greenhouse', at: 'tallow', name: 'Heated greenhouses', what: 'the greenhouses', good: 'provisions', add: 0.5, need: { cells: 20, ceramics: 14, resins: 10 } },
  { key: 'flax', at: 'tallow', name: 'Flax terraces', what: 'the flax terraces', good: 'textiles', add: 1.5, need: { metals: 14, parts: 6 } },
  { key: 'kiln', at: 'kiln', name: 'Another kiln', what: 'the kilns', good: 'ceramics', add: 0.5, need: { metals: 26, resins: 12 } },
  { key: 'toolhall', at: 'lathe', name: 'Tool hall', what: 'the tool halls', good: 'parts', add: 0.5, need: { metals: 26, ceramics: 12 } },
  { key: 'boards', at: 'lathe', name: 'Board line', what: 'the board line', good: 'electronics', add: 1.5, need: { resins: 14, ceramics: 10 } },
  { key: 'cultures', at: 'saltmarsh', name: 'Culture tanks', what: 'the culture tanks', good: 'medicine', add: 0.5, need: { ceramics: 16, cells: 12, resins: 10 } },
  { key: 'shaft', at: 'shardfall', name: 'Deeper shaft', what: 'the shaft', good: 'crystals', add: 0.5, need: { metals: 24, parts: 8 } },
  { key: 'gardens', at: 'selwyn', name: 'Harbour gardens', what: 'the harbour gardens', good: 'provisions', add: 0.7, need: { ceramics: 20, cells: 16 } },
  { key: 'looms', at: 'selwyn', name: 'Loom hall', what: 'the looms', good: 'textiles', add: 0.5, need: { metals: 22, parts: 8 } },
  { key: 'chips', at: 'selwyn', name: 'Chip line', what: 'the chip line', good: 'electronics', add: 0.5, need: { crystals: 18, ceramics: 12 } },
  { key: 'labs', at: 'selwyn', name: 'Clinic labs', what: 'the clinic labs', good: 'medicine', add: 1.5, need: { ceramics: 16, electronics: 8, cells: 8 } },
  { key: 'gallery', at: 'cairn', name: 'New gallery', what: 'the mine', good: 'metals', add: 0.5, need: { parts: 14, cells: 14 } },
  { key: 'terraces', at: 'cairn', name: 'Walled gardens', what: 'the walled gardens', good: 'provisions', thrift: 0.8, need: { ceramics: 20, resins: 14, cells: 12 } },
];
const byKey = new Map(EXPANSIONS.map((e) => [e.key, e]));
export const expansion = (key: string) => byKey.get(key)!;
export const expansionsAt = (p: Place) => EXPANSIONS.filter((e) => e.at === p.key);
export const built = (p: Place, key: string) => p.works?.[key] ?? 0;

/** What finished expansions multiply the output of a good by. */
export function workMul(p: Place, g: GoodId): number {
  if (!p.works) return 1;
  let m = 1;
  for (const k of Object.keys(p.works)) {
    const e = byKey.get(k)!;
    if (e.good === g && e.add) m += e.add * p.works[k];
  }
  return m;
}
export function thriftOf(p: Place, g: GoodId): number {
  if (!p.works) return 1;
  let m = 1;
  for (const k of Object.keys(p.works)) {
    const e = byKey.get(k)!;
    if (e.good === g && e.thrift) m *= e.thrift ** p.works[k];
  }
  return m;
}
/** Crates a day at size 1, with everything that has been built. */
export const makesOf = (p: Place, g: GoodId) => (defOf(p.key).makes[g] ?? 0) * workMul(p, g);

/** Bigger places and later rounds take more. */
export function expansionCost(p: Place, e: Expansion): Stock {
  const k = (1 + 0.5 * built(p, e.key)) * (0.5 + 0.5 * bulk(p));
  const out: Stock = {};
  for (const g of keys(e.need)) out[g] = Math.ceil(e.need[g]! * k);
  return out;
}
/** Crates a day it would add at the place's present size, or save. */
export function gainOf(p: Place, e: Expansion): number {
  if (e.thrift) return usage(p, e.good) * (1 - e.thrift);
  const d = defOf(p.key).makes[e.good] ?? 0;
  return d * bulk(p) * (1 + 0.4 * (p.trust / 100)) * e.add!;
}

export const EXPAND_AT = 30;
export function cannotExpand(p: Place): string {
  if (!p.joined) return 'It has to join the network first';
  if (p.trust < EXPAND_AT) return `It needs a trust of ${EXPAND_AT} first, and has ${Math.floor(p.trust)}`;
  if (p.plan) return `${planName(p.plan)} comes first. A place can only build one thing at a time`;
  return '';
}
export function expand(sim: Sim, id: string, key: string): string {
  const p = sim.place(id);
  const e = byKey.get(key);
  if (!p || !e || e.at !== p.key) return 'It cannot be built there';
  const why = cannotExpand(p);
  if (why) return why;
  p.plan = { kind: 'expand', what: key, need: expansionCost(p, e), got: {}, progress: 0, from: sim.min, crew: 480 };
  planTick(sim, p, 0);
  sim.links();
  return '';
}
/** Calls it off. What was set aside goes back into the stores. Going back on a promise costs as much as missing it. */
export function dropPlan(sim: Sim, id: string) {
  const p = sim.place(id);
  if (!p?.plan) return;
  if (p.plan.kind === 'ask') return fail(sim, p, true);
  giveBack(p);
  p.plan = null;
  sim.links();
}
const giveBack = (p: Place) => {
  for (const g of keys(p.plan!.got)) p.stock[g] = (p.stock[g] ?? 0) + p.plan!.got[g]!;
};

/** Crates its plan still lacks. */
export const planLack = (p: Place, g: GoodId) => (p.plan ? Math.max(0, (p.plan.need[g] ?? 0) - (p.plan.got[g] ?? 0)) : 0);
export function planShare(pl: Plan): number {
  let n = 0;
  let got = 0;
  for (const g of keys(pl.need)) (n += pl.need[g]! * GOODS[g].kg), (got += Math.min(pl.need[g]!, pl.got[g] ?? 0) * GOODS[g].kg);
  return n ? got / n : 1;
}
export const planName = (pl: Pick<Plan, 'kind' | 'what'>) => (pl.kind === 'expand' ? expansion(pl.what).name : ASKS[pl.what as AskKind].name);

// Undertakings -----------------------------------------------------------------------------------

export type AskKind = 'quarter' | 'hall' | 'base' | 'watch' | 'roads';
interface AskDef {
  name: string;
  why: string;
  /** what the region has afterwards */
  gain: (p: Place) => string;
  need: [GoodId, number][];
}
/** Cells around a place that rangers and road crews look after. */
export const CARE = 80;
export const HALL_ROOM = 8;
/** The second figure is the share of a day's making, across the network, that it asks for. */
export const ASKS: Record<AskKind, AskDef> = {
  quarter: { name: 'New quarter', why: 'People are coming back, and there is nowhere left to house them', gain: (p) => `${p.name} grows by a fifth at once and stays bigger`, need: [['ceramics', 1], ['metals', 0.6], ['textiles', 0.7]] },
  hall: { name: 'Assembly hall', why: 'There are hands to keep more robots running, but no roof to do it under', gain: () => `Bridges allows ${HALL_ROOM} more robots`, need: [['metals', 0.7], ['parts', 0.8], ['electronics', 0.6]] },
  base: { name: 'Robot quarters', why: 'Robots come and go here every hour, and none can stay', gain: (p) => `${p.name} becomes a base: robots charge, wait and are repaired there`, need: [['metals', 0.5], ['cells', 0.8], ['parts', 0.6]] },
  watch: { name: 'Ranger post', why: 'Too much of what is sent here never arrives', gain: (p) => `MULEs leave every lane within ${CARE / 10} km of ${p.name} alone`, need: [['ceramics', 0.7], ['provisions', 0.35], ['cells', 0.6]] },
  roads: { name: 'Road crew', why: 'Timefall eats what is built faster than anyone can mend it', gain: (p) => `Everything built within ${CARE / 10} km of ${p.name} wears four times slower`, need: [['resins', 0.9], ['metals', 0.6], ['parts', 0.5]] },
};
/** "an assembly hall" */
export const oneOf = (what: string) => {
  const n = ASKS[what as AskKind].name.toLowerCase();
  return `${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n}`;
};
export const has = (p: Place, k: AskKind) => (p.gifts?.[k] ?? 0) > 0;
/** Whether a spot is looked after by rangers or a road crew. */
export const inCare = (sim: Sim, k: 'watch' | 'roads', x: number, y: number) => sim.s.places.some((p) => p.gifts?.[k] && Math.hypot(p.x - x, p.y - y) < CARE);

const ASK_DAYS = 4;
const OPEN_FOR = 2;

function fits(sim: Sim, p: Place, k: AskKind): boolean {
  if (k === 'hall') return p.kind === 'city';
  if (k === 'base') return p.kind === 'settlement' && !has(p, 'base');
  if (k === 'watch') return sim.s.wild.camps.length > 0 && !inCare(sim, 'watch', p.x, p.y);
  if (k === 'roads') return !inCare(sim, 'roads', p.x, p.y) && sim.s.structs.filter((s) => s.state === 'done' && Math.hypot(s.x - p.x, s.y - p.y) < CARE).length > 3;
  return true;
}
/** Two places put something forward at a time, and only one can have it. */
function propose(sim: Sim) {
  const s = sim.s;
  const opts: { p: Place; k: AskKind; need: Stock }[] = [];
  const done = s.stats.asks?.done ?? 0;
  for (const p of s.places) {
    if (!p.joined || p.dc || p.plan || p.trust < 35) continue;
    for (const k of Object.keys(ASKS) as AskKind[]) {
      if (!fits(sim, p, k)) continue;
      // It has to be a haul, so at most one of the goods may come from the place itself.
      if (ASKS[k].need.filter(([g]) => makesOf(p, g) >= 20).length > 1) continue;
      const need: Stock = {};
      for (const [g, part] of ASKS[k].need) {
        const f = flowOf(sim, g);
        if (f.made > 0) need[g] = Math.min(600, Math.max(12, Math.round(f.made * part * Math.min(1.3, 0.75 + 0.06 * done))));
      }
      if (keys(need).length === ASKS[k].need.length) opts.push({ p, k, need });
    }
  }
  const pick = () => opts.splice(sim.rng.int(0, opts.length - 1), 1)[0];
  if (opts.length < 2) return false;
  const a = pick();
  const rest = opts.filter((o) => o.p !== a.p && o.k !== a.k);
  if (!rest.length) return false;
  const b = rest[sim.rng.int(0, rest.length - 1)];
  s.asks = [a, b].map((o) => ({ id: sim.id('a'), node: o.p.id, what: o.k, need: o.need, until: sim.min + OPEN_FOR * DAY, days: ASK_DAYS }));
  sim.log('info', `${a.p.name} asks for ${oneOf(a.k)}, and ${b.p.name} for ${oneOf(b.k)}. You can promise one of them`, { ref: a.p.id });
  return true;
}
export function accept(sim: Sim, id: string): string {
  const a = sim.s.asks?.find((q) => q.id === id);
  const p = a && sim.place(a.node);
  if (!a || !p) return 'They no longer ask for it';
  if (p.plan) return `${planName(p.plan)} at ${p.name} comes first. Finish it or call it off`;
  p.plan = { kind: 'ask', what: a.what, need: a.need, got: {}, progress: 0, from: sim.min, crew: 360, until: sim.min + a.days * DAY };
  planTick(sim, p, 0);
  sim.s.asks = [];
  sim.links();
  sim.log('info', `You promised ${p.name} its ${planName(p.plan).toLowerCase()} within ${a.days} days`, { ref: p.id });
  return '';
}
/** The undertaking that has been promised, if there is one. */
export const promised = (sim: Sim) => sim.s.places.find((p) => p.plan?.kind === 'ask') ?? null;

/** Whether a promise is likely to be missed: the materials lag behind the time that has passed. */
export function behind(sim: Sim, p: Place): boolean {
  const pl = p.plan;
  if (!pl?.until || planShare(pl) >= 1) return false;
  const gone = (sim.min - pl.from) / (pl.until - pl.from);
  let n = 0;
  let got = 0;
  for (const g of keys(pl.need)) (n += pl.need[g]!), (got += Math.min(pl.need[g]!, (pl.got[g] ?? 0) + planComing(sim, p, g)));
  return got / n < gone - 0.12;
}

/** What would make more of a good, the largest gain first and what cannot be started last. */
export const remedies = (sim: Sim, g: GoodId) =>
  EXPANSIONS.filter((e) => e.good === g)
    .map((e) => ({ e, p: sim.s.places.find((q) => q.key === e.at)! }))
    .filter((r) => r.p.joined)
    .map((r) => ({ ...r, gain: gainOf(r.p, r.e), why: cannotExpand(r.p) }))
    .sort((a, b) => +!!a.why - +!!b.why || b.gain - a.gain);
/** Expansions being built for a good, and what they will add together. */
export function underway(sim: Sim, g: GoodId): { at: Place[]; gain: number } {
  const at = sim.s.places.filter((p) => p.plan?.kind === 'expand' && expansion(p.plan.what).good === g);
  return { at, gain: at.reduce((n, p) => n + gainOf(p, expansion(p.plan!.what)), 0) };
}

/** Crates of a good the network can do without, counting what the place itself has too much of. */
export const spareAll = (sim: Sim, g: GoodId) => sim.s.places.reduce((n, p) => n + (p.joined ? sim.spare(p.id, g) : 0), 0);

/** The good that will be hardest to find for something, and why. */
export function hardest(sim: Sim, need: Stock): { good: GoodId; days: number; text: string } {
  const list = keys(need).map((g) => {
    const f = flowOf(sim, g);
    const spare = spareAll(sim, g);
    return { g, spare, made: f.made, days: Math.max(0, need[g]! - spare) / Math.max(1, f.made) };
  });
  const w = list.reduce((a, b) => (b.days > a.days ? b : a));
  const up = GOODS[w.g].many ? 'are' : 'is';
  const name = GOODS[w.g].name;
  return {
    good: w.g, days: w.days,
    text: w.days <= 0 ? 'All of it is in store somewhere, so it comes down to hauling' : `${name} ${up} the hard part: ${need[w.g]} needed, ${Math.floor(w.spare)} to spare, ${Math.round(w.made)} made a day`,
  };
}

function finish(sim: Sim, p: Place) {
  const pl = p.plan!;
  p.plan = null;
  if (pl.kind === 'expand') {
    const e = expansion(pl.what);
    (p.works ??= {})[pl.what] = built(p, pl.what) + 1;
    sim.log('good', `${p.name} has expanded ${e.what}`, { ref: p.id });
  } else {
    const k = pl.what as AskKind;
    (p.gifts ??= {})[k] = (p.gifts[k] ?? 0) + 1;
    if (k === 'quarter') p.size *= 1.2;
    if (k === 'base') Object.assign(p, { bays: 6, benches: Math.max(1, p.benches) });
    if (k === 'watch') {
      const w = sim.s.wild;
      w.camps = w.camps.filter((c) => !inCare(sim, 'watch', c.x, c.y));
      for (const c of w.camps) if (c.next && inCare(sim, 'watch', c.next.x, c.next.y)) c.next = undefined;
    }
    p.trust = Math.min(100, p.trust + 15);
    for (const q of sim.s.places) if (q.joined && !q.dc && q !== p) q.trust = Math.min(100, q.trust + 3);
    const n = (sim.s.stats.asks ??= { done: 0, failed: 0 });
    n.done++;
    n.last = { node: p.id, what: k, ok: true };
    sim.s.nextAsk = sim.min + sim.rng.range(1.2, 2.2) * DAY;
    sim.log('good', `${p.name} has its ${ASKS[k].name.toLowerCase()}. ${ASKS[k].gain(p)}`, { ref: p.id });
  }
  sim.refresh();
  if (pl.what === 'watch') sim.hazardsMoved();
}
function fail(sim: Sim, p: Place, off = false) {
  const what = p.plan!.what;
  const name = planName(p.plan!).toLowerCase();
  giveBack(p);
  p.plan = null;
  p.trust = Math.max(5, p.trust - 18);
  p.size = Math.max(0.7, p.size * 0.85);
  p.effects.push({ kind: 'broken', label: 'Your broken promise', until: sim.min + 2 * DAY });
  const n = (sim.s.stats.asks ??= { done: 0, failed: 0 });
  n.failed++;
  n.last = { node: p.id, what, ok: false };
  sim.s.nextAsk = sim.min + sim.rng.range(1.5, 2.5) * DAY;
  sim.log('bad', `${off ? `You went back on the ${name} for ${p.name}` : `The time for ${p.name}'s ${name} is up, and the materials are not there`}. People leave, and it trusts you less`, { ref: p.id });
  sim.links();
}

/** Share of what a place lives on that is kept back for its people before the works get any from the store. */
const FLOOR = 0.3;
/** Of a delivery, the works get this much at once, so that a hungry town cannot eat its way through a promise. */
const CUT = 0.5;
/** The works' part of a delivery. Returns how many crates went to them. */
export function planCut(p: Place, g: GoodId, qty: number): number {
  const n = Math.min(planLack(p, g), Math.ceil(qty * CUT));
  if (n > 0) p.plan!.got[g] = (p.plan!.got[g] ?? 0) + n;
  return Math.max(0, n);
}
/** How many of the crates still lacking will come from what is already on its way. */
export function planComing(sim: Sim, p: Place, g: GoodId): number {
  const lack = planLack(p, g);
  const way = sim.due(p.id, g);
  const over = (p.stock[g] ?? 0) + way - usage(p, g) * FLOOR - sim.held(p.id, g);
  return Math.floor(Math.max(0, Math.min(lack, way, Math.max(way * CUT, over))));
}
/** Whether people there live from hand to mouth on it, so that half of each delivery is all the works get. */
export const eaten = (sim: Sim, p: Place, g: GoodId) => planLack(p, g) > 0 && usage(p, g) > 0 && (p.stock[g] ?? 0) - sim.held(p.id, g) < usage(p, g) * FLOOR + 1;

/** Every ten minutes, for one place: sets materials aside, and puts the crew to work once they are all there. */
export function planTick(sim: Sim, p: Place, minutes: number) {
  const pl = p.plan;
  if (!pl) return;
  let lack = false;
  for (const g of keys(pl.need)) {
    const rest = planLack(p, g);
    if (rest <= 0) continue;
    // It never takes the last of what people need to get by.
    const take = Math.min(rest, Math.floor((p.stock[g] ?? 0) - usage(p, g) * FLOOR - sim.held(p.id, g)));
    if (take > 0) {
      p.stock[g]! -= take;
      pl.got[g] = (pl.got[g] ?? 0) + take;
    }
    if (planLack(p, g) > 0) lack = true;
  }
  if (lack) {
    if (pl.until && sim.min > pl.until) fail(sim, p);
    return;
  }
  pl.progress += minutes / pl.crew;
  if (pl.progress >= 1) finish(sim, p);
}

/** Once everyone is connected people keep coming back, and each day they need a little more. */
export const RISE = 0.1;
export function askTick(sim: Sim) {
  const s = sim.s;
  if (s.asks?.length && sim.min > s.asks[0].until) {
    s.asks = [];
    s.nextAsk = sim.min + DAY;
  }
  if (s.asks?.length || promised(sim)) return;
  if (s.places.filter((p) => p.joined && !p.dc).length < 4) return;
  s.nextAsk ??= sim.min + 300;
  if (sim.min >= s.nextAsk && !propose(sim)) s.nextAsk = sim.min + 360;
}
