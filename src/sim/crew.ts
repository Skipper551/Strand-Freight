import { tripTime } from './dispatch';
import { defOf } from './places';
import { GOOD_IDS, GOODS } from './goods';
import { payload, ROBOTS } from './robotTypes';
import { isFree } from './robots';
import type { Sim } from './sim';
import type { Group, Robot, RobotType, Standing } from './types';

/** Notes on a standing order that mean it cannot run at all. */
export const STALLED = /range|closed|cannot cross|No lane joins|not make it back|attery runs out/;
/** One type that cannot use a lane does not stop an order that others work. */
export const stalled = (sim: Sim, o: Standing) => !o.paused && STALLED.test(o.note) && !sim.s.robots.some((r) => r.job?.so === o.id);

/** Connected places a type of robot can get to from a base, and how many there are. */
export function reaches(sim: Sim, type: RobotType, base: string): { n: number; of: number } {
  const kit = { type, spare: false, cover: false };
  const all = sim.s.places.filter((p) => p.joined && !p.dc && p.id !== base);
  return { n: all.filter((p) => Number.isFinite(tripTime(sim, kit, base, p.id, 0.6))).length, of: all.length };
}

/**
 * Full loads that lie waiting for a group to carry and that nobody is fetching, for one kind of robot. A group whose
 * hands are all busy this minute may still have next to nothing left to do, and robots moved there would stand about.
 */
export function backlog(sim: Sim, q: Group, r: Robot): number {
  const left = new Map<string, number>();
  const want = new Map<string, number>();
  let kg = 0;
  const way = (o: Standing, a: string, b: string) => {
    const p = sim.place(b);
    if (!p || !Number.isFinite(tripTime(sim, r, a, b, 0.6))) return;
    for (const g of o.good ? [o.good] : GOOD_IDS) {
      if (!p.dc && !defOf(p.key).uses[g] && !p.plan?.need[g]) continue;
      const [ka, kb] = [`${a}/${g}`, `${b}/${g}`];
      const w = want.get(kb) ?? sim.want(b, g, a) - sim.target(p, g) * (1 - o.level);
      const n = Math.floor(Math.min(w, left.get(ka) ?? Infinity, sim.give(a, b, g)));
      if (n < 1) continue;
      want.set(kb, w - n);
      left.set(ka, (left.get(ka) ?? sim.give(a, b, g)) - n);
      kg += n * GOODS[g].kg;
    }
  };
  for (const o of sim.s.standing) {
    if (o.group !== q.id || o.paused) continue;
    way(o, o.a, o.b);
    if (o.both) way(o, o.b, o.a);
  }
  return kg / payload(r);
}

export interface Slack {
  free: number;
  why: string;
  act?: { label: string; robots: Robot[]; to?: Group; orders?: Standing[] };
}
/** Why a good part of a group stands about, and the one thing that would put it to work. */
export function slack(sim: Sim, q: Group): Slack | null {
  const s = sim.s;
  const mine = s.robots.filter((r) => r.group === q.id);
  const free = mine.filter(isFree);
  if (free.length < Math.max(2, mine.length * 0.3)) return null;
  const all = s.standing.filter((o) => o.group === q.id);
  const on = all.filter((o) => !o.paused);
  const goes = (r: Robot, o: Standing) => Number.isFinite(tripTime(sim, r, o.a, o.b, 0.6)) && Number.isFinite(tripTime(sim, r, r.at!, o.a, 0));
  // Another group with more work than hands, and the robots that could do it.
  const other = () => {
    let best: Slack['act'];
    let most = 0;
    for (const c of s.groups) {
      if (c === q) continue;
      const crew = s.robots.filter((r) => r.group === c.id);
      if (crew.some(isFree)) continue;
      const work = s.standing.filter((o) => o.group === c.id && !o.paused);
      const able = free.filter((r) => work.some((o) => goes(r, o)));
      if (!able.length) continue;
      const n = Math.min(able.length, Math.floor(backlog(sim, c, able[0])));
      if (n > Math.max(1, most)) (most = n), (best = { label: `Move ${n} to ${c.name}`, robots: able.slice(0, n), to: c });
    }
    return best;
  };
  if (!on.length && !q.build) {
    if (all.length) return { free: free.length, why: 'Its standing orders are paused', act: { label: 'Resume them', robots: [], orders: all } };
    return { free: free.length, why: 'It has no standing orders', act: other() };
  }
  for (const t of ['wheeled', 'heavy', 'light'] as RobotType[]) {
    const stuck = free.filter((r) => r.type === t && on.length && !on.some((o) => goes(r, o)));
    if (stuck.length * 2 > free.length) {
      const at = new Set(stuck.map((r) => r.at));
      const where = at.size === 1 ? ` at ${sim.nameOf(stuck[0].at!)}` : '';
      return { free: free.length, why: `${stuck.length} ${ROBOTS[t].name}s${where} cannot use its lanes: the ground is too steep or broken for them`, act: other() };
    }
  }
  const low = on.filter((o) => o.level < 1);
  if (low.length && low.length * 2 >= on.length) return { free: free.length, why: `Its places are filled to ${Math.round(low[0].level * 100)}%, and that is all it was told to do`, act: { label: 'Fill them to 100%', robots: [], orders: low } };
  return { free: free.length, why: on.some((o) => /small|worth sending/.test(o.note)) ? 'There is less to carry than it has robots for' : 'Its places have what they need, or nobody can spare more', act: other() };
}
/** Does what that suggested. */
export function takeUp(act: NonNullable<Slack['act']>) {
  if (act.to) for (const r of act.robots) r.group = act.to.id;
  for (const o of act.orders ?? []) (o.paused = false), (o.level = 1);
}
