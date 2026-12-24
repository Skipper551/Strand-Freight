import { usage } from './economy';
import { GOODS, type GoodId } from './goods';
import { defOf } from './places';
import { idleWhy, limits, MODS } from './centre';
import { cutOff } from './dispatch';
import { whereFrom } from './explain';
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
}

/** A site no robot can get to, with no track beside it either. */
export const offLane = (sim: Sim, q: Struct) => !sim.graph().verts.get(q.id)?.edges.length && !railSide(sim, q);

/** Notes on a standing order that mean it cannot run at all. */
export const STALLED = /range|closed|cannot cross|No lane joins|not make it back|attery runs out/;

/** Things worth the player's attention right now, worst first, each with a cause. */
export function alerts(sim: Sim): Alert[] {
  const s = sim.s;
  const out: Alert[] = [];
  const stuck = s.robots.filter((r) => r.state === 'stranded');
  for (const r of stuck.slice(0, 3)) {
    const help = r.rescuer && sim.robot(r.rescuer)?.job?.kind === 'rescue';
    out.push({ key: `st${r.id}`, tone: 'bad', text: `${r.name} is stranded`, fix: help ? `${sim.robot(r.rescuer!)!.name} is on the way` : r.wait, ref: r.id });
  }
  if (stuck.length > 3) out.push({ key: 'st+', tone: 'bad', text: `${stuck.length - 3} more robots are stranded`, fix: 'See the Fleet tab', ref: stuck[3].id });

  for (const e of s.wild.events)
    out.push({ key: e.id, tone: e.on ? 'bad' : 'warn', text: eventTitle(sim, e), fix: e.on ? eventText(sim, e) : `In ${Math.max(1, Math.round((e.at - sim.min) / 60))}h. ${eventText(sim, e)}`, ref: e.node });
  for (const c of s.wild.camps) {
    const near = nearestPlace(sim, c.x, c.y).name;
    if (c.next) out.push({ key: `mv${c.id}`, tone: 'warn', text: `MULEs near ${near} are moving camp`, fix: `Heading for ${nearestPlace(sim, c.next.x, c.next.y).name} in about ${Math.max(1, Math.round((c.next.at - sim.min) / 60))}h. The new ground is marked on the map`, ref: c.id });
    else if (sim.min - c.last < 480) out.push({ key: `rb${c.id}`, tone: 'bad', text: `MULEs near ${near} are robbing robots`, fix: 'Lay a lane around the camp, or set the group to take the safest routes', ref: c.id });
  }
  const cut = s.structs.filter((q) => q.state === 'supply' && offLane(sim, q));
  if (cut.length) out.push({ key: 'ol', tone: 'warn', text: cut.length === 1 ? `No lane reaches ${cut[0].name}` : `No lane reaches ${cut.length} sites`, fix: 'Lay a lane to it, or robots cannot bring materials', ref: cut[0].id });
  const shut = s.structs.filter((q) => (q.state === 'supply' || q.fix) && !cut.includes(q) && !railSide(sim, q) && cutOff(sim, q));
  if (shut.length) out.push({ key: 'co', tone: 'bad', text: shut.length === 1 ? `No robot can reach ${shut[0].name}` : `No robot can reach ${shut.length} sites, ${shut[0].name} among them`, fix: cutOff(sim, shut[0]), ref: shut[0].id });
  const down = s.structs.filter((q) => q.state === 'done' && q.cond <= 10 && q.kind !== 'rail' && q.kind !== 'road');
  for (const q of down.slice(0, 2)) out.push({ key: `dn${q.id}`, tone: 'bad', text: `${q.name} is out of action`, fix: 'Haul repair materials to it', ref: q.id });
  const held = s.structs.filter((q) => q.halted);
  if (held.length) out.push({ key: 'bt', tone: 'warn', text: `${held.length === 1 ? `Work at ${held[0].name} has` : `Work at ${held.length} sites has`} stopped`, fix: held[0].halted!, ref: held[0].id });
  const poor = s.structs.filter((q) => q.fix && q.cond < 45 && q.cond > 10);
  if (poor.length > 2 && !s.groups.some((q) => q.build)) out.push({ key: 'up', tone: 'warn', text: `${poor.length} sites are wearing out`, fix: 'Let a group haul materials to building sites, in the Standing tab', ref: poor[0].id });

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
    out.push({ key: `q${w}`, tone: 'warn', text: `${q.n} robots waiting for ${what} at ${at}`, fix, ref });
  }

  for (const p of s.places) {
    if (!p.joined) continue;
    const l = limits(sim, p)[0];
    if (l && l.now >= 2) out.push({ key: `q${p.id}${l.mod}`, tone: 'warn', text: l.mod === 'store' ? `${p.name} is full` : `${MODS[l.mod].name}s hold up ${p.name}`, fix: `${l.text}. ${l.fix}`, ref: p.id });
    else if (p.dc && idleWhy(sim, p)) out.push({ key: `dc${p.id}`, tone: 'info', text: `${p.name} has nothing to pass on`, fix: idleWhy(sim, p), ref: p.id });
    if (p.dc) continue;
    const d = defOf(p.key);
    const dry = (Object.keys(d.uses) as GoodId[]).filter((g) => (p.stock[g] ?? 0) < usage(p, g) * 0.12 && (p.fill[g] ?? 1) < 0.62);
    if (!dry.length) continue;
    const main = dry.find((g) => g === 'provisions' || g === 'medicine') ?? dry[0];
    const way = sim.due(p.id, main);
    const src = s.places.some((q) => q !== p && sim.spare(q.id, main) >= 1);
    out.push({
      key: `dry${p.id}`, tone: main === 'provisions' || main === 'medicine' ? 'bad' : 'warn',
      text: `${p.name} is out of ${GOODS[main].name.toLowerCase()}${dry.length > 1 ? ` and ${dry.length - 1} more` : ''}`,
      fix: way ? `${Math.round(way)} crates on the way` : src ? 'Nothing is on the way' : whereFrom(sim, main),
      ref: p.id,
    });
  }

  for (const o of s.standing) {
    if (o.paused || !STALLED.test(o.note)) continue;
    out.push({ key: `so${o.id}`, tone: 'warn', text: `${sim.nameOf(o.a)} to ${sim.nameOf(o.b)} is stalled`, fix: o.note, ref: o.b });
  }
  const lost = s.robots.filter((r) => r.state === 'idle' && r.job && STALLED.test(r.wait));
  if (lost.length) out.push({ key: 'nr', tone: 'bad', text: `${lost.length === 1 ? `${lost[0].name} has` : `${lost.length} robots have`} no way through`, fix: lost[0].wait, ref: lost[0].id });

  const idle = s.robots.filter((r) => r.at && !r.job && r.state === 'idle').length;
  const queued = s.places.reduce((n, q) => n + q.yard.length, 0);
  if (s.robots.length > 8 && idle > s.robots.length * 0.5)
    out.push({ key: 'idle', tone: 'info', text: `${idle} robots have nothing to do`, fix: 'Add standing orders, or raise the fill level on the ones you have' });
  else if (s.robots.length + queued < sim.fleetCap() && idle === 0 && s.robots.length > 3)
    out.push({ key: 'cap', tone: 'info', text: `Room for ${sim.fleetCap() - s.robots.length - queued} more robots`, fix: `Every robot is busy. Assemble a ${ROBOTS.heavy.name} or two in the Fleet tab` });
  const order = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
