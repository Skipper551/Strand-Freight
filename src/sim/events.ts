import { DAY } from './const';
import { GOODS, type GoodId } from './goods';
import { PLACE_DEFS } from './places';
import type { Sim } from './sim';
import type { Place, WorldEvent } from './types';
import { rerouteAll } from './commands';
import { nextRain } from './wild';

/** Things that happen to the region. Most give warning, so there is time to prepare. */

const H = 60;
const low = (g: GoodId) => GOODS[g].name.toLowerCase();

type Kind = WorldEvent['kind'];
interface Def {
  /** hours of warning */
  warn: number;
  days: number;
  title: (e: WorldEvent, name: string) => string;
  soon: (e: WorldEvent, name: string) => string;
  /** what it does and what would help */
  text: (e: WorldEvent, name: string) => string;
}
export const EVENTS: Record<Kind, Def> = {
  outbreak: {
    warn: 12, days: 3, title: (_, n) => `Outbreak in ${n}`, soon: (_, n) => `Fever cases are rising in ${n}`,
    text: () => 'Medicine use goes to two and a half times normal for three days. Stock it up',
  },
  boom: {
    warn: 14, days: 3, title: (_, n) => `Building boom in ${n}`, soon: (_, n) => `${n} is planning new quarters`,
    text: (e) => `It will use twice the ${low(e.good!)} for three days`,
  },
  fire: {
    warn: 0, days: 2, title: (_, n) => `Workshop fire at ${n}`, soon: () => '',
    text: () => 'Output is down to a third for two days. Lean on other sources until it recovers',
  },
  harvest: {
    warn: 26, days: 3, title: (_, n) => `Failed harvest at ${n}`, soon: (_, n) => `The crop is failing at ${n}`,
    text: () => 'Provisions fall to a third for three days. Fill the stores while you can',
  },
  washout: {
    warn: 5, days: 0, title: (_, n) => `${n} washed out`, soon: (_, n) => `The river is rising at ${n}`,
    text: () => 'It will need repair materials before anything can cross',
  },
};

export const eventTitle = (sim: Sim, e: WorldEvent) => (e.on ? EVENTS[e.kind].title : EVENTS[e.kind].soon)(e, sim.nameOf(e.node));
export const eventText = (sim: Sim, e: WorldEvent) => EVENTS[e.kind].text(e, sim.nameOf(e.node));

function plan(sim: Sim) {
  const w = sim.s.wild;
  const rng = sim.rng;
  const joined = sim.s.places.filter((p) => p.joined && p.kind !== 'dc');
  if (joined.length < 3) return;
  const quiet = (p: Place) => !w.events.some((e) => e.node === p.id);
  const uses = (p: Place, g: GoodId) => !!PLACE_DEFS.find((d) => d.key === p.key)?.uses[g];
  const opts: { kind: Kind; node: string; good?: GoodId; w: number }[] = [];
  for (const p of joined.filter(quiet)) {
    if (uses(p, 'medicine')) opts.push({ kind: 'outbreak', node: p.id, w: 1 });
    for (const g of ['ceramics', 'metals', 'resins', 'parts'] as GoodId[]) if (uses(p, g)) opts.push({ kind: 'boom', node: p.id, good: g, w: 0.4 });
    if (p.id !== 'p0') opts.push({ kind: 'fire', node: p.id, w: 0.5 });
    if (p.key === 'tallow') opts.push({ kind: 'harvest', node: p.id, w: 2 });
  }
  for (const s of sim.s.structs) {
    if (s.kind !== 'bridge' || s.state !== 'done' || s.cond < 15) continue;
    const r = nextRain(sim, s.x, s.y, 10 * H);
    if (r && r.peak > 0.4) opts.push({ kind: 'washout', node: s.id, w: 1.5 });
  }
  const sum = opts.reduce((a, o) => a + o.w, 0);
  if (!sum) return;
  let k = rng.range(0, sum);
  const o = opts.find((q) => (k -= q.w) <= 0) ?? opts[0];
  const d = EVENTS[o.kind];
  const e: WorldEvent = { id: sim.id('e'), kind: o.kind, node: o.node, good: o.kind === 'outbreak' ? 'medicine' : o.good, at: sim.min + d.warn * H, until: sim.min + d.warn * H + d.days * DAY, on: false };
  w.events.push(e);
  if (d.warn) sim.log('warn', `${eventTitle(sim, e)}. ${eventText(sim, e)}`, { ref: e.node });
}

function begin(sim: Sim, e: WorldEvent) {
  e.on = true;
  const p = sim.place(e.node);
  const label = eventTitle(sim, e);
  sim.log('bad', `${label}. ${eventText(sim, e)}`, { ref: e.node });
  if (e.kind === 'outbreak') p!.effects.push({ kind: e.kind, label, until: e.until, good: 'medicine', useMul: 2.5 });
  if (e.kind === 'boom') p!.effects.push({ kind: e.kind, label, until: e.until, good: e.good, useMul: 2 });
  if (e.kind === 'fire') p!.effects.push({ kind: e.kind, label, until: e.until, makeMul: 0.35 });
  if (e.kind === 'harvest') p!.effects.push({ kind: e.kind, label, until: e.until, good: 'provisions', makeMul: 0.35 });
  if (e.kind === 'washout') {
    const s = sim.struct(e.node);
    if (s) s.cond = 3;
    sim.refresh();
    rerouteAll(sim);
  }
}

function finish(sim: Sim, e: WorldEvent) {
  const p = sim.place(e.node);
  if (!p || !e.on || !e.good || (e.kind !== 'outbreak' && e.kind !== 'boom')) return;
  const f = p.fill[e.good] ?? 0;
  const what = e.kind === 'outbreak' ? 'outbreak' : 'building boom';
  if (f > 0.78) {
    p.trust = Math.min(100, p.trust + 6);
    p.size *= 1.03;
    sim.log('good', `${p.name} came through the ${what} well supplied, and will remember it`, { ref: p.id });
  } else {
    p.trust = Math.max(10, p.trust - 4);
    sim.log('warn', `The ${what} in ${p.name} is over. It ran short of ${low(e.good)}`, { ref: p.id });
  }
}

export function eventsTick(sim: Sim) {
  const w = sim.s.wild;
  if (sim.min >= w.nextEvent) {
    w.nextEvent = sim.min + sim.rng.range(28, 60) * H;
    plan(sim);
  }
  for (const e of w.events) if (!e.on && sim.min >= e.at) (sim.place(e.node) || sim.struct(e.node)) && begin(sim, e);
  for (const e of w.events) if (sim.min >= e.until && e.on) finish(sim, e);
  w.events = w.events.filter((e) => (e.on ? sim.min < e.until : sim.min < e.at + 30));
}
