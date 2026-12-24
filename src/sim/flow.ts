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
}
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
  if (f.made < f.used * 0.97) {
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
