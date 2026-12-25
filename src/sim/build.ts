import type { GoodId, Stock } from './goods';
import { centreCrew, openCentre } from './centre';
import { layTrack, railhead, supplyByRail } from './rail';
import type { Sim } from './sim';
import { repairTick } from './upkeep';
import { cellInfo } from './graph';
import { blockReason, stepCost } from './move';
import { ROBOT_TYPES } from './robotTypes';
import { cellAt, Ground, inMap } from './terrain';
import type { Item, Lane, RobotType, Struct, StructKind } from './types';

export interface StructDef {
  kind: StructKind;
  name: string;
  blurb: string;
  cost: Stock;
  /** crew time in game minutes once the materials are there */
  crew: number;
}

export type Spot = 'generator' | 'shelter';
export const STRUCTS: Record<Spot, StructDef> = {
  shelter: {
    kind: 'shelter', name: 'Timefall shelter', blurb: 'Keeps timefall off everything within 400 m. Robots with goods that spoil wait out the rain here.',
    cost: { ceramics: 8, metals: 6 }, crew: 120,
  },
  generator: {
    kind: 'generator', name: 'Generator', blurb: 'Charges robots that pass within 900 m, four at a time. Beside track, it powers 7 km of it.',
    cost: { metals: 8, resins: 4, cells: 3 }, crew: 150,
  },
};

/** Samples in one road site. A Drover can bring everything one needs in a single load. */
export const ROAD_PART = 24;

const LETTERS = ['Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Larch', 'Maple', 'Nettle', 'Oak', 'Pine', 'Rowan', 'Sedge', 'Thorn', 'Willow', 'Yew'];
export function siteName(sim: Sim, base: string) {
  const n = sim.s.structs.filter((s) => s.name.startsWith(base)).length + sim.s.places.filter((p) => p.dc && p.name.startsWith(base)).length;
  return `${base} ${LETTERS[n % LETTERS.length]}${n >= LETTERS.length ? ` ${Math.floor(n / LETTERS.length) + 1}` : ''}`;
}

export function placeStruct(sim: Sim, kind: Spot, x: number, y: number): Struct {
  const d = STRUCTS[kind];
  const s: Struct = {
    id: sim.id('s'), kind, name: siteName(sim, d.name), x, y, state: 'supply', need: { ...d.cost }, got: {},
    progress: 0, cond: 100, born: sim.min,
  };
  sim.s.structs.push(s);
  sim.refresh();
  return s;
}

// Roads and bridges ------------------------------------------------------------------------------

export interface Part {
  kind: 'road' | 'bridge';
  pts: number[];
  need: Stock;
}

const roadNeed = (n: number): Stock => ({ ceramics: Math.max(2, Math.ceil(n * 0.5)), resins: Math.max(1, Math.ceil(n * 0.25)) });
const bridgeNeed = (n: number): Stock => ({ metals: 8 + 2 * n, resins: 3 + n });

/** Cells under a line, with a little width so lanes beside it still use it. */
function under(pts: number[]): number[] {
  const out = new Set<number>();
  for (let i = 0; i < pts.length; i += 2)
    for (const [dx, dy] of [[0, 0], [0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55]]) if (inMap(pts[i] + dx, pts[i + 1] + dy)) out.add(cellAt(pts[i] + dx, pts[i + 1] + dy));
  return [...out];
}

/** Cells already paved, bridged or marked for it. */
function taken(sim: Sim): Set<number> {
  const out = new Set<number>();
  for (const s of sim.s.structs) if ((s.kind === 'road' || s.kind === 'bridge') && s.state !== 'ruined') for (const c of s.cells!) out.add(c);
  return out;
}

/** Splits a stretch of lane into road sites, with a bridge wherever it meets deep water. */
export function planPave(sim: Sim, l: Pick<Lane, 'pts'>, ia: number, ib: number): { parts: Part[]; need: Stock; km: number } {
  if (ia > ib) [ia, ib] = [ib, ia];
  const n = l.pts.length / 2;
  const have = taken(sim);
  const ground = sim.terrain.ground;
  const kind = (i: number): 'road' | 'bridge' | '' => {
    const c = cellAt(l.pts[2 * i], l.pts[2 * i + 1]);
    return have.has(c) ? '' : ground[c] === Ground.Deep ? 'bridge' : 'road';
  };
  const parts: Part[] = [];
  const cut = (k: 'road' | 'bridge', a: number, b: number) => {
    if (k === 'bridge') {
      a = Math.max(0, a - 1);
      b = Math.min(n - 1, b + 1);
      parts.push({ kind: k, pts: l.pts.slice(2 * a, 2 * b + 2), need: bridgeNeed(b - a) });
      return;
    }
    const len = b - a + 1;
    const m = Math.max(1, Math.round(len / ROAD_PART));
    for (let j = 0; j < m; j++) {
      const p = a + Math.floor((len * j) / m);
      const q = a + Math.floor((len * (j + 1)) / m) - 1;
      parts.push({ kind: k, pts: l.pts.slice(2 * p, 2 * Math.min(n - 1, q + 1) + 2), need: roadNeed(q - p + 1) });
    }
  };
  let run = -1;
  let was: 'road' | 'bridge' | '' = '';
  for (let i = Math.max(0, ia); i <= Math.min(n - 1, ib) + 1; i++) {
    const k = i > Math.min(n - 1, ib) ? '' : kind(i);
    if (k !== was) {
      if (was && (was === 'bridge' || i - run > 1)) cut(was, run, i - 1);
      was = k;
      run = i;
    }
  }
  const need: Stock = {};
  let len = 0;
  for (const p of parts) {
    len += p.pts.length / 2 - 1;
    for (const g of Object.keys(p.need) as GoodId[]) need[g] = (need[g] ?? 0) + p.need[g]!;
  }
  return { parts, need, km: len / 10 };
}

/** What paving a stretch would change for each type: how many times as fast, or that it could use it at all. */
export interface PaveGain {
  type: RobotType;
  /** null where the road lets it in for the first time */
  faster: number | null;
  fall: [number, number];
}
export function paveGain(sim: Sim, l: Lane, ia: number, ib: number): PaveGain[] {
  if (ia > ib) [ia, ib] = [ib, ia];
  const geo = sim.geo(l);
  const out: PaveGain[] = [];
  for (const type of ROBOT_TYPES) {
    const [now, then] = [{ t: 0, f: 0, shut: false }, { t: 0, f: 0, shut: false }];
    for (let i = ia; i < Math.min(ib, geo.n - 1); i++) {
      const c = { ...cellInfo(sim, geo.cell[i], geo.grade[i], false) };
      for (const w of [now, then]) {
        if (w === then) (c.road = Math.max(c.road, 1)), (c.bridge ||= c.ground === Ground.Deep);
        if (blockReason(type, c)) w.shut = true;
        else {
          const s = stepCost(type, c, 0.6, 90);
          w.t += l.step / s.v;
          w.f += l.step * s.fall;
        }
      }
    }
    if (then.shut || then.t <= 0) continue;
    if (now.shut) out.push({ type, faster: null, fall: [0, then.f] });
    else if (now.t / then.t > 1.03) out.push({ type, faster: now.t / then.t, fall: [now.f, then.f] });
  }
  return out;
}

function addPart(sim: Sim, p: Part, name: string, project: string): Struct {
  const m = p.kind === 'bridge' ? 0 : (p.pts.length >> 2) * 2;
  const s: Struct = {
    id: sim.id('s'), kind: p.kind, name, x: p.pts[m], y: p.pts[m + 1], state: 'supply', need: { ...p.need }, got: {}, progress: 0, cond: 100,
    born: sim.min, pts: p.pts, cells: under(p.pts), project,
  };
  sim.s.structs.push(s);
  return s;
}

export function pave(sim: Sim, laneId: string, ia: number, ib: number): string {
  const l = sim.lane(laneId);
  if (!l) return 'No such lane';
  const plan = planPave(sim, l, ia, ib);
  if (!plan.parts.length) return 'That stretch is already paved';
  const project = sim.id('b');
  const short = l.name.replace(/ (Knot City|Farm|Yard|Hollow|Infirmary|Station)/g, '');
  let i = 0;
  for (const p of plan.parts) addPart(sim, p, p.kind === 'bridge' ? siteName(sim, 'Bridge') : `${short} road ${++i}`, project);
  sim.refresh();
  return '';
}

/** Finds the crossing a bridge would take near a point: along a lane if one is there, else the shortest span. */
export function planBridge(sim: Sim, x: number, y: number, reach: number): Part | null {
  const g = sim.terrain.ground;
  const wet = (px: number, py: number) => inMap(px, py) && g[cellAt(px, py)] >= Ground.Shallow;
  const have = taken(sim);
  let best: { l: Lane; i: number; d: number } | null = null;
  for (const l of sim.s.lanes) {
    if (l.retired) continue;
    for (let i = 0; i < l.pts.length / 2; i++) {
      const d = Math.hypot(l.pts[2 * i] - x, l.pts[2 * i + 1] - y);
      if (d < reach && (!best || d < best.d) && wet(l.pts[2 * i], l.pts[2 * i + 1]) && !have.has(cellAt(l.pts[2 * i], l.pts[2 * i + 1]))) best = { l, i, d };
    }
  }
  if (best) {
    const { l, i } = best;
    let a = i;
    let b = i;
    while (a > 0 && wet(l.pts[2 * a], l.pts[2 * a + 1])) a--;
    while (b < l.pts.length / 2 - 1 && wet(l.pts[2 * b], l.pts[2 * b + 1])) b++;
    if (b - a <= 24) return { kind: 'bridge', pts: l.pts.slice(2 * a, 2 * b + 2), need: bridgeNeed(b - a) };
  }
  let cx = -1;
  let cy = -1;
  let cd = reach;
  const R = Math.ceil(reach);
  for (let yy = -R; yy <= R; yy++)
    for (let xx = -R; xx <= R; xx++) {
      const px = Math.floor(x) + xx + 0.5;
      const py = Math.floor(y) + yy + 0.5;
      const d = Math.hypot(px - x, py - y);
      if (d < cd && wet(px, py)) (cd = d), (cx = px), (cy = py);
    }
  if (cx < 0) return null;
  let span: number[] | null = null;
  let sl = 15;
  for (let k = 0; k < 24; k++) {
    const ux = Math.cos((k / 24) * Math.PI);
    const uy = Math.sin((k / 24) * Math.PI);
    let a = 0;
    let b = 0;
    while (a < 15 && wet(cx - ux * a, cy - uy * a)) a += 0.5;
    while (b < 15 && wet(cx + ux * b, cy + uy * b)) b += 0.5;
    if (a + b >= sl || !inMap(cx - ux * a, cy - uy * a) || !inMap(cx + ux * b, cy + uy * b)) continue;
    sl = a + b;
    const n = Math.max(1, Math.round(a + b));
    span = [];
    for (let i = 0; i <= n; i++) span.push(cx - ux * a + (ux * (a + b) * i) / n, cy - uy * a + (uy * (a + b) * i) / n);
  }
  if (!span) return null;
  // Supply comes from the near bank.
  const m = span.length;
  const d = (px: number, py: number) => Math.min(...sim.s.lanes.filter((l) => !l.retired).flatMap((l) => l.pts.filter((_, i) => i % 2 === 0).map((lx, i) => Math.hypot(lx - px, l.pts[2 * i + 1] - py))), Math.hypot(sim.s.places[0].x - px, sim.s.places[0].y - py) + 500);
  if (d(span[m - 2], span[m - 1]) < d(span[0], span[1])) {
    const flip: number[] = [];
    for (let i = m - 2; i >= 0; i -= 2) flip.push(span[i], span[i + 1]);
    span = flip;
  }
  return { kind: 'bridge', pts: span, need: bridgeNeed(m / 2 - 1) };
}

export function bridgeAt(sim: Sim, x: number, y: number, reach: number): Struct | string {
  const p = planBridge(sim, x, y, reach);
  if (!p) return 'No river here narrow enough to bridge';
  const have = taken(sim);
  if (under(p.pts).filter((c) => have.has(c)).length > 2) return 'There is already a bridge here';
  const s = addPart(sim, p, siteName(sim, 'Bridge'), sim.id('b'));
  sim.refresh();
  return s;
}

// Crews ------------------------------------------------------------------------------------------

export function crewTime(s: Struct) {
  const n = (s.pts?.length ?? 0) / 2;
  return s.kind === 'generator' || s.kind === 'shelter' ? STRUCTS[s.kind].crew : s.kind === 'bridge' ? 120 + 14 * n : s.kind === 'road' ? 5 * n : s.kind === 'dc' ? centreCrew(s.mods!) : 200;
}

/** Where a site's crew is standing. */
export const crewSpot = (sim: Sim, s: Struct) => (s.kind === 'rail' ? railhead(sim, s) : null) ?? { x: s.x, y: s.y };

export function buildTick(sim: Sim, minutes: number) {
  supplyByRail(sim);
  let changed = repairTick(sim);
  for (const s of [...sim.s.structs]) {
    if (s.kind === 'rail') {
      if (s.state !== 'done' && layTrack(sim, s, minutes)) changed = true;
      continue;
    }
    if (s.state === 'supply') {
      if ((Object.keys(s.need) as GoodId[]).every((g) => (s.got[g] ?? 0) >= (s.need[g] ?? 0))) {
        s.state = 'build';
        s.progress = 0;
        changed = true;
      }
    } else if (s.state === 'build') {
      if (s.halted) continue;
      s.progress += minutes / crewTime(s);
      if (s.progress >= 1) {
        s.state = 'done';
        s.cond = 100;
        changed = true;
        if (s.kind === 'dc') {
          openCentre(sim, s);
          continue;
        }
        const left = s.project ? sim.s.structs.filter((q) => q.project === s.project && q.state !== 'done').length : 0;
        if (!left) sim.log('good', s.kind === 'road' ? `${s.name.replace(/ \d+$/, '')} is finished` : s.kind === 'bridge' ? `${s.name} is open` : s.kind === 'shelter' ? `${s.name} is up` : `${s.name} is running`, { ref: s.id });
        if (s.kind === 'generator' && !sim.s.milestones.power) sim.s.milestones.power = sim.min;
        if (s.kind === 'road' && !sim.s.milestones.road) sim.s.milestones.road = sim.min;
      }
    }
  }
  if (changed) sim.refresh();
}

/** Whether everything a site lacks is there, on its way, or in this load. */
export const covered = (sim: Sim, s: Struct, items: Item[] = []) =>
  (Object.keys(s.need) as GoodId[]).every((g) => (s.got[g] ?? 0) + sim.due(s.id, g) + (items.find((i) => i.good === g)?.qty ?? 0) >= s.need[g]!);
