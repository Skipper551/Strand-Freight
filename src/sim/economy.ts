import { amount, type GoodId, type Stock } from './goods';
import { centreTick, stow } from './centre';
import { planCut, planTick, RISE, thriftOf, workMul } from './growth';
import { defOf, type PlaceDef } from './places';
import { assemble } from './commands';
import { DAY, type Sim } from './sim';
import type { Item, Order, Place } from './types';

const def = (p: Place) => defOf(p.key);
const BULK = 1.5;
const WEIGHT: Partial<Record<GoodId, number>> = { provisions: 3, medicine: 2 };
export const MAX_SIZE = { city: 5, settlement: 4, dc: 1 };
/** As big as a place gets. Everyone being connected gives it more room, and so does each new quarter. */
export const maxSize = (sim: Sim, p: Place) => MAX_SIZE[p.kind] * (sim.s.milestones.all ? 1.3 : 1) * (1 + 0.2 * (p.gifts?.quarter ?? 0));
/** Share of every need a place covers by scraping along on its own. */
const SCROUNGE = 0.35;

export function initialStock(d: PlaceDef, home: boolean): Stock {
  const s: Stock = {};
  for (const g of Object.keys(d.makes) as GoodId[]) s[g] = Math.round(d.makes[g]! * (home ? 1.2 : 0.9));
  for (const g of Object.keys(d.uses) as GoodId[]) s[g] = (s[g] ?? 0) + Math.round(d.uses[g]! * (home ? 1.3 : 0.5));
  if (home) {
    // Enough to build a couple of robots before anyone else is connected.
    s.parts = (s.parts ?? 0) + 10;
    s.provisions = 60;
  }
  return s;
}

export const makeMul = (p: Place, g: GoodId) =>
  p.effects.reduce((m, e) => (e.makeMul !== undefined && (!e.good || e.good === g) ? m * e.makeMul : m), workMul(p, g));
export const useMul = (p: Place, g: GoodId) =>
  p.effects.reduce((m, e) => (e.useMul !== undefined && (!e.good || e.good === g) ? m * e.useMul : m), (p.appetite ?? 1) * thriftOf(p, g));

/** Share of full output a place manages with the inputs it has, 0.35..1. */
export function inputFactor(p: Place) {
  const d = def(p);
  return 0.35 + 0.65 * (d.needs.reduce((s, g) => s + (p.fill[g] ?? 0.5), 0) / d.needs.length);
}
/** How much a place makes and uses, next to one of size 1. A town twice as big gets through nearly three times as much. */
export const bulk = (p: Place) => p.size ** BULK;
/** Crates a day made at the moment, before storage limits. */
export function output(p: Place, g: GoodId) {
  return (def(p).makes[g] ?? 0) * bulk(p) * inputFactor(p) * (1 + 0.4 * (p.trust / 100)) * makeMul(p, g);
}
export const usage = (p: Place, g: GoodId) => (def(p).uses[g] ?? 0) * bulk(p) * useMul(p, g);
export const storeCap = (p: Place, g: GoodId) =>
  Math.max(40, (def(p).makes[g] ?? 0) * workMul(p, g) * bulk(p) * 3, usage(p, g) * 3.5);

/**
 * The most a connected place can think of you. Everything it needs brings that to 100. Every point it goes short takes
 * it down, and so does a promise that was broken, for as long as people talk about it.
 */
export function trustTop(p: Place): number {
  if (!p.joined || p.dc) return 100;
  const short = Math.max(0, 0.9 - p.sat);
  return Math.max(35, 100 - short * 125 - (p.effects.some((e) => e.kind === 'broken') ? 15 : 0));
}
/** Every place at or above this share of its needs counts as well supplied. */
export const WELL = 0.8;
/** Keeps count of how long nobody has gone short, once everyone is connected. */
function keepRun(sim: Sim, dt: number) {
  const s = sim.s;
  if (!s.milestones.all) return;
  const run = (s.stats.run ??= { days: 0, best: 0 });
  if (s.places.some((p) => !p.dc && p.sat < WELL)) run.days = 0;
  else run.best = Math.max(run.best, (run.days += dt));
}

export function economyTick(sim: Sim, minutes: number) {
  const dt = minutes / DAY;
  const s = sim.s;
  sim.links();
  for (const p of s.places) {
    if (p.dc) {
      if (minutes) centreTick(sim, p, minutes);
      continue;
    }
    const d = def(p);
    p.effects = p.effects.filter((e) => e.until > sim.min);
    if (minutes === 0) for (const g of Object.keys(d.uses) as GoodId[]) p.fill[g] = 0.6;
    let sum = 0;
    let wsum = 0;
    for (const g of Object.keys(d.uses) as GoodId[]) {
      // Places off the network get by on their own, so they do not starve before you reach them.
      const rate = usage(p, g) * (p.joined ? 1 : 0.35);
      const need = rate * dt * (1 - SCROUNGE);
      const got = Math.min(p.stock[g] ?? 0, need);
      p.stock[g] = Math.max(0, (p.stock[g] ?? 0) - got);
      if (need > 0) {
        const f = SCROUNGE + (1 - SCROUNGE) * (got / need);
        p.fill[g] = (p.fill[g] ?? 0.6) + (f - (p.fill[g] ?? 0.6)) * Math.min(1, dt * 1.4);
      }
      const w = WEIGHT[g] ?? 1;
      sum += w * (p.fill[g] ?? 0.6);
      wsum += w;
    }
    p.sat = sum / wsum;
    // A place that is kept well supplied warms to you even when it has nothing left to ask for.
    if (p.received >= 20 && p.sat > 0.85 && p.trust < 60) p.trust += 4 * dt;
    for (const g of Object.keys(d.makes) as GoodId[]) {
      const cap = storeCap(p, g);
      const have = p.stock[g] ?? 0;
      const room = Math.min(1, Math.max(0, (cap - have) / (0.35 * cap)));
      p.stock[g] = have + output(p, g) * dt * room * (p.joined ? 1 : 0.6);
    }
    if (minutes) planTick(sim, p, minutes);
    if (p.joined && minutes) {
      if (s.milestones.all) p.appetite = (p.appetite ?? 1) + RISE * dt;
      const max = maxSize(sim, p);
      const push = (p.sat - 0.58) / 0.42;
      const rate = push > 0 ? 0.13 * push * (0.35 + 0.65 * (p.trust / 100)) * Math.max(0, 1 - p.size / max) * 1.6 : 0.05 * push;
      p.size = Math.min(Math.max(max, p.size), Math.max(0.7, p.size + p.size * rate * dt));
      // Goodwill fades in a place that keeps going short, however many robots call there.
      const top = trustTop(p);
      if (p.trust > top) p.trust = Math.max(top, p.trust - (6 + 0.4 * (p.trust - top)) * dt);
      p.docks = (p.kind === 'city' ? 6 : 3) + Math.floor((p.size - 1) * (p.kind === 'city' ? 2.5 : 1.5));
      if (p.kind === 'city') {
        p.bays = 6 + Math.floor((p.size - 1) * 4);
        p.benches = 2 + Math.floor((p.size - 1) * 1.2);
      }
    }
    for (const y of p.yard.slice(0, 1 + Math.floor(p.size / 2))) {
      y.done += minutes;
      if (y.done >= y.total) {
        p.yard.splice(p.yard.indexOf(y), 1);
        const r = sim.spawnRobot(y.type, p.id);
        if (y.group && s.groups.some((g) => g.id === y.group)) r.group = y.group;
        sim.log('good', `${r.name} is ready at ${p.name}`, { ref: r.id });
      }
    }
  }
  for (const p of s.places) if (p.auto && p.joined && !p.yard.length) assemble(sim, p.id, p.auto.type, p.auto.group);
  if (minutes) keepRun(sim, dt);
  postOrders(sim);
}

function postOrders(sim: Sim) {
  const s = sim.s;
  const home = s.places[0];
  const now = sim.min;
  for (const o of s.orders) {
    if (!o.late && now > o.due) {
      o.late = true;
      const p = sim.place(o.node)!;
      if (p.joined) p.trust = Math.max(5, p.trust - 0.6);
    }
  }
  s.orders = s.orders.filter((o) => o.done < o.qty && now < o.due + 720);
  for (const p of s.places) {
    const d = def(p);
    const open = s.orders.filter((o) => o.node === p.id);
    const limit = p.joined ? 4 : 2;
    if (open.length >= limit) continue;
    let pick: { g: GoodId; short: number } | null = null;
    for (const g of Object.keys(d.uses) as GoodId[]) {
      if (open.some((o) => o.good === g)) continue;
      const t = sim.keep(p, g);
      const have = (p.stock[g] ?? 0) + sim.due(p.id, g);
      const short = 1 - have / t;
      if (short > 0.55 && (!pick || short * (WEIGHT[g] ?? 1) > pick.short)) pick = { g, short: short * (WEIGHT[g] ?? 1) };
    }
    if (!pick) continue;
    const g = pick.g;
    const t = sim.keep(p, g);
    const have = (p.stock[g] ?? 0) + sim.due(p.id, g);
    // Trust decides how much a place is willing to ask for at once.
    const cap = (p.kind === 'city' ? 22 : 9) * Math.sqrt(p.size) * (0.6 + 0.8 * (p.trust / 100));
    const qty = Math.max(3, Math.round(Math.min(cap, t - have)));
    const urgent = have < 0.12 * t;
    const far = Math.hypot(p.x - home.x, p.y - home.y);
    const due = now + (urgent ? 600 : 1080) + far * 4;
    s.orders.push({ id: sim.id('o'), node: p.id, good: g, qty, done: 0, posted: now, due, urgent, late: false });
  }
}

/** A crate or so short of the asking still closes an order. */
const filledUp = (o: Order) => o.qty - o.done <= Math.floor(o.qty * 0.2);

/** Trust a delivery would earn if it arrived now, in good shape. */
export function trustGain(sim: Sim, p: Place, items: Item[]): number {
  let t = p.trust;
  const top = trustTop(p);
  for (const it of items) {
    const wanted = Math.max(0, sim.target(p, it.good) * 1.1 - (p.stock[it.good] ?? 0));
    const o = sim.s.orders.find((q) => q.node === p.id && q.good === it.good);
    const on = o ? Math.min(it.qty, o.qty - o.done) : 0;
    const ref = (p.kind === 'city' ? 14 : 7) * Math.sqrt(p.size);
    const useful = on + 0.35 * Math.min(it.qty - on, Math.max(0, wanted - on));
    t += Math.max(0, Math.min(top - t, 5 * Math.min(1.6, useful / ref) * Math.max(0, 1.05 - t / 100) * (o?.late ? 0.35 : 1)));
  }
  return t - p.trust;
}

/** Hands goods over to a place and settles orders and reputation. */
export function deliverTo(sim: Sim, p: Place, items: Item[], quality: number, carrier: string) {
  const s = sim.s;
  if (p.dc) {
    // A stop on the way, so it does not count as delivered yet.
    for (const it of items) {
      const good = Math.round(it.qty * Math.max(0, quality));
      stow(p, it.good, good);
      p.received += good;
    }
    return;
  }
  const wasTrust = p.trust;
  let late = false;
  let filled = false;
  for (const it of items) {
    const good = Math.round(it.qty * Math.max(0, quality));
    const wanted = Math.max(0, sim.target(p, it.good) * 1.1 - (p.stock[it.good] ?? 0));
    p.stock[it.good] = (p.stock[it.good] ?? 0) + good - (p.plan ? planCut(p, it.good, good) : 0);
    p.received += good;
    s.stats.delivered += good;
    let left = good;
    let onOrder = 0;
    for (const o of s.orders) {
      if (o.node !== p.id || o.good !== it.good || left <= 0) continue;
      const take = Math.min(left, o.qty - o.done);
      o.done += take;
      left -= take;
      onOrder += take;
      if (filledUp(o)) {
        o.done = o.qty;
        filled = true;
        if (o.late) {
          late = true;
          s.stats.late++;
        } else s.stats.onTime++;
      }
    }
    const ref = (p.kind === 'city' ? 14 : 7) * Math.sqrt(p.size);
    const useful = onOrder + 0.35 * Math.min(left, Math.max(0, wanted - onOrder));
    const gain = 5 * Math.min(1.6, useful / ref) * Math.max(0, 1.05 - p.trust / 100) * (late ? 0.35 : 1) * quality;
    p.trust += Math.max(0, Math.min(trustTop(p) - p.trust, gain));
    if (quality < 0.75) p.trust = Math.max(5, p.trust - 5 * (0.75 - quality) * Math.min(1.5, it.qty / ref));
  }
  s.orders = s.orders.filter((o) => o.done < o.qty);
  const what = items.map((i) => amount(i.qty, i.good)).join(', ');
  const q = quality < 0.95 ? ` at ${Math.round(quality * 100)}%` : '';
  if (filled || !p.joined || quality < 0.75) {
    sim.log(quality < 0.75 ? 'warn' : 'good', `${p.name} received ${what}${q}${late ? ', late' : ''}`, { ref: p.id });
  }
  join(sim, p, wasTrust);
  void carrier;
}

export function join(sim: Sim, p: Place, _was: number) {
  const d = def(p);
  if (p.joined || p.trust < d.joinAt) return;
  p.joined = true;
  const s = sim.s;
  for (const g of Object.keys(d.makes) as GoodId[]) p.stock[g] = Math.max(p.stock[g] ?? 0, d.makes[g]! * 0.8);
  if (p.kind === 'city') {
    p.bays = 6;
    p.benches = 2;
    sim.log('good', `${p.name} joined the chiral network. It is now a base with its own dispatch`, { ref: p.id });
  } else sim.log('good', `${p.name} joined the chiral network. You can collect goods there now`, { ref: p.id });
  if (!s.milestones[p.key]) s.milestones[p.key] = sim.min;
  if (s.places.filter((q) => q.kind === 'settlement').every((q) => q.joined) && !s.milestones.settlements) s.milestones.settlements = sim.min;
  if (s.places.every((q) => q.joined) && !s.milestones.all) s.milestones.all = sim.min;
  sim.refresh();
}

export function loseCargo(sim: Sim, dst: string, items: Item[], why: string) {
  const p = sim.place(dst);
  const n = items.reduce((s, i) => s + i.qty, 0);
  if (!n) return;
  sim.s.stats.lost += n;
  if (!p || p.dc) return;
  // It counts by how much of what they were waiting for is gone. A robbery is held against you less than a load left to rot.
  const part = Math.min(1.5, n / ((p.kind === 'city' ? 14 : 7) * Math.sqrt(p.size)));
  p.trust = Math.max(5, p.trust - (why === 'stolen' ? 2 * part : 2 + 3 * part));
}

export type { Order };
