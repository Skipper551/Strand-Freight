import { usage } from './economy';
import { GOODS, type GoodId } from './goods';
import { PLACE_DEFS } from './places';
import type { Sim } from './sim';
import { ROBOTS } from './robotTypes';

export interface Alert {
  key: string;
  tone: 'bad' | 'warn' | 'info';
  text: string;
  /** what causes it or what would fix it */
  fix: string;
  ref?: string;
}

/** Notes on a standing order that mean it cannot run at all. */
export const STALLED = /range|closed|cannot cross|No lane joins/;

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
    const what = w.includes('dock') ? 'a loading dock' : w.includes('charging') ? 'a charging bay' : 'a repair bench';
    const fix = w.includes('dock')
      ? 'Too many arrivals for its docks. Send fuller loads, or fewer robots'
      : w.includes('charging')
        ? 'Too many robots for its bays. A generator on the way in would take the strain'
        : 'More worn robots than benches';
    const ref = s.places.find((p) => p.name === at)?.id ?? s.structs.find((p) => p.name === at)?.id;
    out.push({ key: `q${w}`, tone: 'warn', text: `${q.n} robots waiting for ${what} at ${at}`, fix, ref });
  }

  for (const p of s.places) {
    if (!p.joined) continue;
    const d = PLACE_DEFS.find((q) => q.key === p.key)!;
    const dry = (Object.keys(d.uses) as GoodId[]).filter((g) => (p.stock[g] ?? 0) < usage(p, g) * 0.12 && (p.fill[g] ?? 1) < 0.62);
    if (!dry.length) continue;
    const main = dry.find((g) => g === 'provisions' || g === 'medicine') ?? dry[0];
    const way = sim.due(p.id, main);
    const src = s.places.some((q) => q !== p && sim.spare(q.id, main) >= 1);
    out.push({
      key: `dry${p.id}`, tone: main === 'provisions' || main === 'medicine' ? 'bad' : 'warn',
      text: `${p.name} is out of ${GOODS[main].name.toLowerCase()}${dry.length > 1 ? ` and ${dry.length - 1} more` : ''}`,
      fix: way ? `${Math.round(way)} crates on the way` : src ? 'Nothing is on the way' : 'No connected place has any to spare',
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
