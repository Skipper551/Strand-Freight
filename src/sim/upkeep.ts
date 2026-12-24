import { railNeed } from './rail';
import { SECTION } from './rail';
import type { GoodId, Stock } from './goods';
import type { Sim } from './sim';
import { cellAt } from './terrain';
import type { Struct } from './types';
import { btAt, btClears } from './wild';
import { crewSpot } from './build';
import { inCare } from './growth';

/** Below this a site asks for repair materials. */
export const FIX_AT = 70;
/** At or below this it stops working until it is repaired. */
export const BROKEN = 10;
export const works = (s: Struct) => s.state === 'done' && s.cond > BROKEN;

/** Condition lost in an hour of full timefall. */
const WEAR = { road: 3.4, bridge: 2.6, generator: 2.2, shelter: 1, dc: 0, rail: 2.8 };
/** Slow ageing in dry weather, a day. */
const AGE = 0.25;

const share = (full: Stock, part: number): Stock => {
  const out: Stock = {};
  for (const g of Object.keys(full) as GoodId[]) out[g] = Math.max(1, Math.ceil(full[g]! * part));
  return out;
};

/** Once an hour: weather wears everything outside, and worn sites post what they need. */
export function upkeepHour(sim: Sim) {
  let changed = false;
  // Requests go out four times a day, in one batch.
  const post = Math.floor(sim.min / 60) % 6 === 0;
  for (const s of sim.s.structs) {
    if (s.state !== 'done' || s.kind === 'rail') continue;
    const before = s.cond;
    const m = s.pts ? (s.pts.length >> 2) * 2 : -1;
    const wet = sim.rainAt(m < 0 ? cellAt(s.x, s.y) : cellAt(s.pts![m], s.pts![m + 1]));
    s.cond = Math.max(0, s.cond - (wet * WEAR[s.kind] + AGE / 24) * (inCare(sim, 'roads', s.x, s.y) ? 0.25 : 1));
    if (before > BROKEN && s.cond <= BROKEN) {
      changed = true;
      if (s.kind !== 'road') sim.log('bad', `${s.name} has failed and needs repair`, { ref: s.id });
    }
    if (s.cond < FIX_AT && !s.fix && post) {
      s.fix = true;
      s.full ??= s.need;
      s.need = share(s.full, 0.15 + (0.4 * (100 - s.cond)) / 100);
      s.got = {};
      changed = true;
    }
  }
  for (const l of sim.s.rails) {
    const [da, db] = l.depots.map((d) => sim.struct(d));
    const half = l.cond.length / 2;
    l.cond.forEach((c, i) => {
      const k = Math.min(l.pts.length / 2 - 1, i * SECTION + (SECTION >> 1));
      l.cond[i] = Math.max(0, c - sim.rainAt(cellAt(l.pts[2 * k], l.pts[2 * k + 1])) * WEAR.rail - AGE / 24);
    });
    for (const [d, a, b] of [[da, 0, Math.ceil(half)], [db, Math.floor(half), l.cond.length]] as const) {
      if (!d || d.state !== 'done') continue;
      const part = l.cond.slice(a, b);
      d.cond = Math.min(...part);
      if (d.cond >= FIX_AT || d.fix || !post) continue;
      d.fix = true;
      d.full ??= railNeed(sim, l, d.side!);
      const lost = part.reduce((s, c) => s + (100 - c), 0) / part.length / 100;
      d.need = share(d.full, 0.35 * lost);
      d.got = {};
      changed = true;
    }
  }
  if (changed || (post && sim.s.structs.length)) sim.refresh();
}

/** Every ten minutes: hands crews their materials, unless BTs keep them away. */
export function repairTick(sim: Sim): boolean {
  let changed = false;
  for (const s of sim.s.structs) {
    if (s.state === 'done' && !s.fix) {
      s.halted = undefined;
      continue;
    }
    // Nobody is on site until there is something to build with.
    const busy = s.state === 'build' || (s.kind === 'rail' && s.state === 'supply' && Object.values(s.got).some((q) => q)) || (!!s.fix && full(s));
    const spot = crewSpot(sim, s);
    const bt = busy ? btAt(sim, spot.x, spot.y) : null;
    s.halted = bt ? `BTs around the ${s.kind === 'rail' ? 'railhead' : 'site'}. The crew waits for them to drift on, perhaps ${Math.max(2, btClears(bt, spot.x, spot.y))}h` : undefined;
    if (!s.fix || !full(s) || s.halted) continue;
    s.fix = false;
    s.cond = 100;
    s.need = s.full!;
    s.got = {};
    changed = true;
    const l = s.rail ? sim.rail(s.rail) : null;
    if (l) {
      const half = l.cond.length / 2;
      for (let i = s.side ? Math.floor(half) : 0; i < (s.side ? l.cond.length : Math.ceil(half)); i++) l.cond[i] = 100;
      sim.log('info', `Track crews from the ${s.name} have the line in good shape again`, { ref: l.id });
    } else if (s.kind !== 'road') sim.log('info', `${s.name} is repaired`, { ref: s.id });
  }
  return changed;
}
const full = (s: Struct) => (Object.keys(s.need) as GoodId[]).every((g) => (s.got[g] ?? 0) >= s.need[g]!);
