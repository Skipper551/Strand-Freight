import { usage } from './economy';
import { GOOD_IDS, GOODS, type GoodId } from './goods';
import { defOf } from './places';
import { idleWhy, limits, MODS } from './centre';
import { spareCrew, staffLabel } from './commands';
import { slack, stalled, STALLED } from './crew';
import { cutOff, rankSources } from './dispatch';
import { blockedLane, campLane, whereFrom, hasBypass } from './explain';
import { flowOf, verdict } from './flow';
import { behind, planName, planShare, promised } from './growth';
import { eventText, eventTitle } from './events';
import { railSide } from './rail';
import type { Sim } from './sim';
import type { Struct } from './types';
import { nearestPlace } from './wild';
import { ROBOTS } from './robotTypes';

export interface Alert {
  key: string;
  tone: 'bad' | 'warn' | 'info';
  text: string;
  /** what causes it or what would fix it */
  fix: string;
  ref?: string;
  /** everything it concerns, when that is more than one thing */
  refs?: string[];
  /** among those of the same tone, the higher comes first */
  rank?: number;
  /** a figure that says how bad or how soon */
  tag?: string;
  /** what would deal with it */
  act?: Act;
}
export interface Act {
  label: string;
  do: 'help' | 'change' | 'reach' | 'good' | 'fleet' | 'routine' | 'send' | 'generator' | 'crews' | 'staff' | 'resume' | 'expand' | 'asks' | 'order' | 'first';
  id?: string;
  /** the other end, for an order between two places */
  to?: string;
  good?: GoodId;
}
/** What gets idle stock to where it is short: a new order straight there, or the one that runs already, put first. */
export const moveAct = (sim: Sim, m: { a: string; b: string; on?: string }, good: GoodId): Act =>
  m.on ? { label: 'Put that order first', do: 'first', id: m.on } : { label: `Order from ${sim.nameOf(m.a).split(' ')[0]} to ${sim.nameOf(m.b).split(' ')[0]}`, do: 'order', id: m.a, to: m.b, good };
const hours = (min: number) => `${Math.max(1, Math.round(min / 60))}h`;

/** A site no robot can get to, with no track beside it either. */
export const offLane = (sim: Sim, q: Struct) => !sim.graph().verts.get(q.id)?.edges.length && !railSide(sim, q);

/** Things worth the player's attention right now, worst first, each with a cause. */
export function alerts(sim: Sim): Alert[] {
  const s = sim.s;
  const out: Alert[] = [];
  const stuck = s.robots.filter((r) => r.state === 'stranded');
  for (const r of stuck.slice(0, 3)) {
    const help = r.rescuer && sim.robot(r.rescuer)?.job?.kind === 'rescue';
    out.push({ key: `st${r.id}`, tone: 'bad', text: `${r.name} is stranded`, fix: help ? `${sim.robot(r.rescuer!)!.name} is on the way` : r.wait, ref: r.id, tag: help ? 'help coming' : '', act: help ? undefined : { label: 'Send help', do: 'help', id: r.id } });
  }
  if (stuck.length > 3) out.push({ key: 'st+', tone: 'bad', text: `${stuck.length - 3} more robots are stranded`, fix: 'Send help to each, or let a group do it by itself', ref: stuck[3].id, act: { label: 'See the fleet', do: 'fleet' } });

  for (const e of s.wild.events)
    out.push({ key: e.id, tone: e.on ? 'bad' : 'warn', text: eventTitle(sim, e), fix: eventText(sim, e), ref: e.node, tag: e.on ? `${hours(e.until - sim.min)} left` : `in ${hours(e.at - sim.min)}`, act: e.good ? { label: `See ${GOODS[e.good].name.toLowerCase()}`, do: 'good', good: e.good } : undefined });
  const robbing = s.wild.camps.filter((c) => !c.next && sim.min - c.last < 480);
  if (robbing.length) {
    const at = robbing.sort((a, b) => b.loot - a.loot)[0];
    const lane = campLane(sim, at);
    out.push({
      key: 'rob', tone: 'bad', text: robbing.length === 1 ? `MULEs are robbing near ${nearestPlace(sim, at.x, at.y).name}` : `MULEs are robbing at ${robbing.length} camps`,
      fix: lane && !hasBypass(sim, lane) ? 'No other lanes lead past them, so safer routes cannot help. Lead this one around, or lay a second' : 'Lead the lane around the camp, or set the group to take the safest routes', tag: `${robbing.reduce((n, c) => n + c.loot, 0)} crates`, ref: at.id, refs: robbing.map((c) => c.id),
      act: lane ? { label: 'Lead a lane around it', do: 'change', id: lane.id } : undefined,
    });
  }
  for (const c of s.wild.camps) {
    const near = nearestPlace(sim, c.x, c.y).name;
    if (c.next) out.push({ key: `mv${c.id}`, tone: 'warn', text: `MULEs near ${near} are moving camp`, fix: `Heading for ${nearestPlace(sim, c.next.x, c.next.y).name}. The new ground is marked on the map`, tag: `in ${hours(c.next.at - sim.min)}`, ref: c.id });
  }
  const cut = s.structs.filter((q) => q.state === 'supply' && offLane(sim, q));
  if (cut.length) out.push({ key: 'ol', tone: 'warn', text: cut.length === 1 ? `No lane reaches ${cut[0].name}` : `No lane reaches ${cut.length} sites`, fix: 'Robots cannot bring materials until one does', ref: cut[0].id, refs: cut.map((q) => q.id), act: { label: 'Lay a lane to it', do: 'reach', id: cut[0].id } });
  const shut = s.structs.filter((q) => (q.state === 'supply' || q.fix) && !cut.includes(q) && !railSide(sim, q) && cutOff(sim, q));
  if (shut.length) {
    const fix = cutOff(sim, shut[0]);
    const lane = /cannot cross/.test(fix) ? blockedLane(sim, shut[0].id) : null;
    out.push({
      key: 'co', tone: 'bad', text: shut.length === 1 ? `No robot can reach ${shut[0].name}` : `No robot can reach ${shut.length} sites`, fix, ref: shut[0].id, refs: shut.map((q) => q.id),
      act: lane ? { label: 'Change this stretch', do: 'change', id: lane.id } : /generator/.test(fix) ? { label: 'Place a generator', do: 'generator' } : { label: 'Lay another lane', do: 'reach', id: shut[0].id },
    });
  }
  const down = s.structs.filter((q) => q.state === 'done' && q.cond <= 10 && q.kind !== 'rail' && q.kind !== 'road');
  for (const q of down.slice(0, 2)) out.push({ key: `dn${q.id}`, tone: 'bad', text: `${q.name} is out of action`, fix: 'It needs repair materials', ref: q.id, act: { label: 'Send materials', do: 'send', id: q.id } });
  const held = s.structs.filter((q) => q.halted);
  if (held.length) out.push({ key: 'bt', tone: 'warn', text: `${held.length === 1 ? `Work at ${held[0].name} has` : `Work at ${held.length} sites has`} stopped`, fix: held[0].halted!, ref: held[0].id, refs: held.map((q) => q.id) });
  const poor = s.structs.filter((q) => q.fix && q.cond < 45 && q.cond > 10);
  if (poor.length > 2 && !s.groups.some((q) => q.build)) out.push({ key: 'up', tone: 'warn', text: `${poor.length} sites are wearing out`, fix: 'A group that hauls to building sites would keep them repaired', ref: poor[0].id, refs: poor.map((q) => q.id), act: { label: 'Have a group do it', do: 'crews' } });

  // What was promised, and what could be.
  const pr = promised(sim);
  if (pr && !pr.plan!.progress) {
    const left = pr.plan!.until! - sim.min;
    const late = behind(sim, pr);
    const part = Math.round(planShare(pr.plan!) * 100);
    out.push({ key: 'pr', tone: late ? (left < 1440 ? 'bad' : 'warn') : 'info', text: `${planName(pr.plan!)} for ${pr.name}`, fix: `${part}% of the materials are there${late ? ', less than there should be by now' : ''}`, tag: `${part}%, ${hours(left)} left`, ref: pr.id, rank: left < 720 ? 5 : 1 });
  } else if (s.asks?.length)
    out.push({ key: 'asks', tone: 'info', text: 'Two places ask for something', fix: 'You can promise one of them', tag: `${hours(s.asks[0].until - sim.min)} left`, act: { label: 'See what they ask', do: 'asks' } });

  // Queues, by place and cause.
  const queues = new Map<string, { n: number; long: number }>();
  for (const r of s.robots) {
    if (!r.wait || r.state === 'stranded' || r.state === 'idle') continue;
    const q = queues.get(r.wait) ?? { n: 0, long: 0 };
    q.n++;
    q.long = Math.max(q.long, sim.min - r.waitSince);
    queues.set(r.wait, q);
  }
  for (const [w, q] of queues) {
    if (q.n < 3 || !w.startsWith('Waiting')) continue;
    const at = w.split(' at ')[1];
    if (s.places.some((p) => p.name === at)) continue;
    const dock = w.includes('dock');
    const what = dock ? 'a turn to unload' : 'a turn to charge';
    const fix = dock ? 'Two robots fit at a site at once. Send fuller loads' : 'A generator charges four at a time. Another one nearby would take the strain';
    const ref = s.structs.find((p) => p.name === at)?.id;
    out.push({ key: `q${w}`, tone: 'warn', text: `${q.n} robots waiting for ${what} at ${at}`, fix, ref, tag: hours(q.long) });
  }

  // A good that runs short everywhere is one problem, not eight.
  const short = new Set<GoodId>();
  const needed = new Map<GoodId, string[]>();
  for (const p of s.places) {
    if (!p.joined || p.dc) continue;
    for (const g of Object.keys(defOf(p.key).uses) as GoodId[]) if ((p.stock[g] ?? 0) < usage(p, g) * 0.12 && (p.fill[g] ?? 1) < 0.82) needed.set(g, [...(needed.get(g) ?? []), p.id]);
  }
  for (const g of GOOD_IDS) {
    const f = flowOf(sim, g);
    const low = f.users.filter((u) => u.days < 0.35).map((u) => u.p.id);
    const dry = [...new Set([...(needed.get(g) ?? []), ...low])];
    // Either several places are nearly out, or what is made will never catch up.
    if (!f.used || !dry.length || !(dry.length > 2 || (needed.get(g)?.length ?? 0) > 1 || (f.made < f.used * 0.97 && f.days < 0.9))) continue;
    short.add(g);
    const v = verdict(sim, f);
    const n = s.orders.filter((o) => o.good === g).length;
    out.push({ rank: g === 'provisions' ? 4 : g === 'medicine' ? 3 : 2, key: `gd${g}`, tone: v.coming ? 'info' : g === 'provisions' || g === 'medicine' ? 'bad' : 'warn', text: `${GOODS[g].name} ${GOODS[g].many ? 'are' : 'is'} running out`, fix: `${v.head} ${v.text}`.trim(), ref: g, refs: dry, tag: v.coming ? 'more coming' : n ? `${n} order${n > 1 ? 's' : ''}` : '', act: v.move ? moveAct(sim, v.move, g) : v.fix ? { label: `Expand ${v.fix.e.what}`, do: 'expand', id: v.fix.p.id, good: g } : { label: `See ${GOODS[g].name.toLowerCase()}`, do: 'good', good: g } });
  }
  for (const p of s.places) {
    if (!p.joined) continue;
    const l = limits(sim, p)[0];
    if (l && l.now >= 2) out.push({ key: `q${p.id}${l.mod}`, tone: 'warn', text: l.mod === 'store' ? `${p.name} is full` : `${MODS[l.mod].name}s hold up ${p.name}`, fix: `${l.text}. ${l.fix}`, ref: p.id });
    else if (p.dc && idleWhy(sim, p)) out.push({ key: `dc${p.id}`, tone: 'info', text: `${p.name} has nothing to pass on`, fix: idleWhy(sim, p), ref: p.id });
    if (p.dc) continue;
    const dry = GOOD_IDS.filter((g) => !short.has(g) && needed.get(g)?.includes(p.id));
    if (!dry.length) continue;
    const main = dry.find((g) => g === 'provisions' || g === 'medicine') ?? dry[0];
    const way = sim.due(p.id, main);
    const src = s.places.some((q) => q !== p && sim.spare(q.id, main) >= 1);
    out.push({
      rank: main === 'provisions' ? 2.5 : main === 'medicine' ? 2.4 : 0,
      key: `dry${p.id}`, tone: main === 'provisions' || main === 'medicine' ? 'bad' : 'warn',
      text: `${p.name} is out of ${GOODS[main].name.toLowerCase()}`,
      fix: `${way ? `${Math.round(way)} crate${Math.round(way) === 1 ? '' : 's'} on the way` : src ? 'Nothing is on the way' : whereFrom(sim, main)}${dry.length > 1 ? `. Also out of ${dry.filter((g) => g !== main).map((g) => GOODS[g].name.toLowerCase()).join(', ')}` : ''}`,
      tag: way ? `${Math.round(way)} coming` : dry.length > 1 ? `and ${dry.length - 1} more` : '',
      ref: p.id, act: src && !way ? { label: 'Send some', do: 'send', id: p.id, good: main } : { label: `See ${GOODS[main].name.toLowerCase()}`, do: 'good', good: main },
    });
  }

  // Orders nobody can work, because their group has no robots.
  for (const q of s.groups) {
    const list = s.standing.filter((o) => o.group === q.id && !o.paused);
    const free = spareCrew(sim, q.id).length;
    if (list.length && !s.robots.some((r) => r.group === q.id))
      out.push({ key: `nc${q.id}`, tone: 'warn', text: `${q.name} has no robots`, fix: `So its ${list.length === 1 ? 'standing order does' : `${list.length} standing orders do`} not run. Move some robots to it in the fleet`, act: free ? { label: staffLabel(free), do: 'staff', id: q.id } : { label: 'See the fleet', do: 'fleet' } });
  }
  for (const o of s.standing) {
    if (!stalled(sim, o)) continue;
    out.push({ key: `so${o.id}`, tone: 'warn', text: `${sim.nameOf(o.a)} to ${sim.nameOf(o.b)} is stalled`, fix: o.note, ref: o.b, act: { label: 'See standing orders', do: 'routine', id: o.id } });
  }
  const lost = s.robots.filter((r) => r.state === 'idle' && r.job && STALLED.test(r.wait));
  if (lost.length) out.push({ key: 'nr', tone: 'bad', text: `${lost.length === 1 ? `${lost[0].name} has` : `${lost.length} robots have`} no way through`, fix: lost[0].wait, ref: lost[0].id, refs: lost.map((r) => r.id) });

  const idle = s.robots.filter((r) => r.at && !r.job && r.state === 'idle').length;
  // Hands to spare are best used on whoever is not connected yet, which standing orders do not reach.
  const next = s.places
    .filter((p) => !p.joined && !p.dc && sim.graph().verts.get(p.id)?.edges.length)
    .sort((a, b) => b.trust / defOf(b.key).joinAt - a.trust / defOf(a.key).joinAt)
    .find((p) => rankSources(sim, p.id, null, 1).length);
  const queued = s.places.reduce((n, q) => n + q.yard.length, 0);
  const lazy = s.groups.map((q) => ({ q, l: slack(sim, q) })).filter((x) => x.l && x.l.free > 3).sort((a, b) => b.l!.free - a.l!.free)[0];
  if (s.robots.length > 8 && (idle > s.robots.length * 0.4 || (lazy && lazy.l!.free > s.robots.length * 0.2)))
    out.push({ key: 'idle', tone: 'info', text: `${idle} robots have nothing to do`, fix: lazy ? `${lazy.q.name}: ${lazy.l!.why[0].toLowerCase()}${lazy.l!.why.slice(1)}` : 'Give them a group with standing orders', act: next && !lazy?.l!.act ? { label: `Send some to ${next.name.split(' ')[0]}`, do: 'send', id: next.id } : { label: 'See standing orders', do: 'routine' } });
  else if (s.robots.length + queued < sim.fleetCap() && idle === 0 && s.robots.length > 3)
    out.push({ key: 'cap', tone: 'info', text: `Room for ${sim.fleetCap() - s.robots.length - queued} more robot${sim.fleetCap() - s.robots.length - queued === 1 ? '' : 's'}`, fix: `Every robot is busy. A ${ROBOTS.heavy.name} or two more would help`, act: { label: 'Assemble', do: 'fleet' } });
  const order = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone] || (b.rank ?? 0) - (a.rank ?? 0));
}
