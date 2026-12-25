import { inputFactor, output, usage } from './economy';
import { GOOD_IDS, GOODS, type GoodId } from './goods';
import { defOf } from './places';
import type { Sim } from './sim';
import { type Expansion, remedies, underway } from './growth';
import type { Place } from './types';

/** Share of every need that has to be brought in. Places cover the rest themselves. */
export const BROUGHT = 0.65;

/** Days a place can go on with what it has of a good. */
export const daysLeft = (p: Place, g: GoodId) => (p.stock[g] ?? 0) / Math.max(0.01, usage(p, g) * BROUGHT);

export interface Flow {
  good: GoodId;
  /** crates a day across the network */
  made: number;
  used: number;
  /** days the stock at the places that use it will last */
  days: number;
  makers: { p: Place; a: number; on: boolean }[];
  users: { p: Place; a: number; days: number }[];
}

/** One good across the whole network: who makes it, who needs it and how long it lasts. */
export function flowOf(sim: Sim, g: GoodId): Flow {
  const f: Flow = { good: g, made: 0, used: 0, days: 99, makers: [], users: [] };
  let have = 0;
  for (const p of sim.s.places) {
    if (p.dc) continue;
    const d = defOf(p.key);
    if (d.makes[g]) {
      const a = output(p, g);
      f.makers.push({ p, a, on: p.joined });
      if (p.joined) f.made += a;
    }
    if (d.uses[g] && p.joined) {
      const a = usage(p, g) * BROUGHT;
      f.users.push({ p, a, days: daysLeft(p, g) });
      f.used += a;
      have += p.stock[g] ?? 0;
    }
  }
  if (f.used > 0) f.days = have / f.used;
  f.makers.sort((a, b) => +b.on - +a.on || b.a - a.a);
  f.users.sort((a, b) => a.days - b.days);
  return f;
}
export const flows = (sim: Sim) => GOOD_IDS.map((g) => flowOf(sim, g));

export interface Verdict {
  tone: 'bad' | 'warn' | 'ok';
  head: string;
  text: string;
  /** the expansion that would do most about it */
  fix?: { p: Place; e: Expansion; gain: number };
  /** what is being built will cover it */
  coming?: boolean;
  /** a direct order that would bring what lies idle to who needs it. `on` is one that runs already. */
  move?: { a: string; b: string; on?: string };
}
/** Days left below which somebody is living from one delivery to the next. */
const THIN = 1;
const list = (a: string[]) => (a.length < 2 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const low = (g: GoodId) => GOODS[g].name.toLowerCase();

/** What holds a maker back, if anything does. */
export function heldBack(p: Place): string {
  if (inputFactor(p) >= 0.88) return '';
  const lack = defOf(p.key).needs.filter((k) => (p.fill[k] ?? 1) < 0.88);
  return lack.length ? `Held back by a lack of ${list(lack.map(low))}` : '';
}

/** Says why a good is short, and what would help. */
export function verdict(sim: Sim, f: Flow): Verdict {
  const on = f.makers.filter((m) => m.on);
  const off = f.makers.filter((m) => !m.on);
  const more = off.length ? ` ${list(off.map((m) => m.p.name))} ${off.length === 1 ? 'makes' : 'make'} it${on.length ? ' too' : ''}, and ${off.length === 1 ? 'is' : 'are'} not connected yet.` : '';
  const dry = f.users.filter((u) => u.days < 0.6);
  if (!f.users.length) return { tone: 'ok', head: 'Nobody connected needs it yet.', text: '' };
  if (!on.length) return { tone: f.days < 1 ? 'bad' : 'warn', head: 'Nobody connected makes it.', text: more.trim() };
  // Plenty in store at one end and next to nothing at the other is a matter of hauling, whatever is made.
  const thins = f.users.filter((u) => u.days < THIN);
  const thin = thins[0];
  const pile = sim.s.places
    .filter((p) => p.joined && !p.dc && p.id !== thin?.p.id)
    .map((p) => ({ p, n: Math.floor(sim.spare(p.id, f.good)) }))
    .sort((a, b) => b.n - a.n)[0];
  if (thin && pile && pile.n >= f.used * 0.5 && pile.n >= 20) {
    // One more order feeds one place. When half the region lives like that, all of its hauling is too thin.
    if (thins.length > 3)
      return {
        tone: thin.days < 0.25 ? 'bad' : 'warn',
        head: `There is plenty, but it sits in ${pile.p.name}.`,
        text: `${pile.n} crates lie spare there while ${thins.length} places have less than a day left. More robots, or more orders out of ${pile.p.name}, would move it.`,
      };
    const on = sim.s.standing.find((o) => !o.paused && (!o.good || o.good === f.good) && ((o.a === pile.p.id && o.b === thin.p.id) || (o.both && o.b === pile.p.id && o.a === thin.p.id)));
    return {
      tone: thin.days < 0.25 ? 'bad' : 'warn',
      head: `There is plenty, but it sits in ${pile.p.name}.`,
      text: `${pile.n} crates lie spare there while ${thin.p.name} has ${thin.days < 0.1 ? 'next to nothing' : `${Math.round(thin.days * 24)} hours`} left. ${on ? 'An order runs between them already. Putting it first, or more robots, would move more' : 'A standing order straight from one to the other would not wait for the places in between'}.`,
      move: { a: pile.p.id, b: thin.p.id, on: on?.id },
    };
  }
  if (f.made < f.used * 0.97) {
    const hurt = on.map((m) => ({ m, e: m.p.effects.find((e) => (e.makeMul ?? 1) < 1 && (!e.good || e.good === f.good)) })).find((h) => h.e);
    // A fire or a failed harvest passes. Building more because of one would be money spent on the wrong thing.
    if (hurt) {
      const full = f.made + hurt.m.a * (1 / hurt.e!.makeMul! - 1);
      const left = Math.max(1, Math.round((hurt.e!.until - sim.min) / 60));
      const dryer = f.users.filter((u) => u.days * 24 < left).map((u) => u.p.name);
      const cause = hurt.e!.label.charAt(0).toLowerCase() + hurt.e!.label.slice(1);
      if (full >= f.used * 0.97)
        return {
          tone: f.days * 24 < left ? 'bad' : 'warn',
          head: `Less is made because of the ${cause}.`,
          text: `It is over in ${left} hours, and then ${Math.round(full)} a day will cover the ${Math.round(f.used)} needed. Until then ${Math.round(f.made)} is made. ${!dryer.length ? 'The stores should last' : dryer.length > 3 ? `The stores of ${dryer.length} places will not last that long` : `${list(dryer)} will not last that long, so send there first`}.`,
        };
    }
    const slow = on.find((m) => heldBack(m.p));
    const now = underway(sim, f.good);
    const grow = remedies(sim, f.good).find((r) => !r.why);
    const lack = f.used - f.made;
    const why = now.at.length
      ? ` ${list(now.at.map((p) => p.name))} ${now.at.length > 1 ? 'are' : 'is'} expanding, for ${Math.round(now.gain)} more a day${now.gain < lack ? ', which is not enough yet' : ''}.`
      : slow ? ` ${slow.p.name} would make more: ${heldBack(slow.p).toLowerCase()}.` : grow ? ` ${grow.p.name} could expand ${grow.e.what} for ${Math.round(grow.gain)} more a day.` : ` ${on.length === 1 ? `${on[0].p.name} grows and makes` : 'The places that make it grow and make'} more when all they need reaches them.`;
    return {
      tone: f.days < 1.2 ? 'bad' : 'warn',
      head: f.days < 1.2 ? 'Too little is made.' : 'Stocks are shrinking.',
      text: `The network makes ${Math.round(f.made)} a day and needs ${Math.round(f.used)}, so more robots will not fix it.${why}${more}`,
      fix: now.gain < lack ? grow : undefined,
      coming: now.gain >= lack,
    };
  }
  if (dry.length) {
    const spare = sim.s.places.filter((p) => p.joined && sim.spare(p.id, f.good) >= 5).sort((a, b) => sim.spare(b.id, f.good) - sim.spare(a.id, f.good))[0];
    return {
      tone: dry[0].days < 0.25 ? 'bad' : 'warn',
      head: `Enough is made, but too little reaches ${dry.length < 3 ? list(dry.map((u) => u.p.name)) : `${dry.length} places`}.`,
      text: spare ? `${spare.name} has ${Math.floor(sim.spare(spare.id, f.good))} to spare. More robots, or a shorter way, would move it.` : 'It is already on its way, or promised.',
    };
  }
  return { tone: 'ok', head: 'Well supplied.', text: more.trim() };
}
