import { DAY } from './const';
import { loseCargo } from './economy';
import { GOODS } from './goods';
import { inCare } from './growth';
import { Rng } from './rng';
import type { Sim } from './sim';
import { cellAt, Ground, H, inMap, N, W, type Terrain } from './terrain';
import type { BtArea, Camp, Front, Item, Place, Robot, Train, Wild } from './types';

/** Weather, BT areas and MULE camps: everything out there that does not take orders. */

const HOUR = 60;
export const GRID = 4;
export const GW = W / GRID;
export const GH = H / GRID;
/** Traffic is counted in blocks this wide, for the camps to follow. */
const HEAT = 8;
const HW = W / HEAT;

export function newWild(seed: number, t: Terrain, home: { x: number; y: number }, now: number): Wild {
  const rng = new Rng(seed ^ 0x51f15e);
  const bts: BtArea[] = [];
  for (let k = 0; k < 400 && bts.length < 5; k++) {
    const x = rng.range(20, W - 20);
    const y = rng.range(16, H - 16);
    if (Math.hypot(x - home.x, y - home.y) < 60 || bts.some((b) => Math.hypot(b.x - x, b.y - y) < 80)) continue;
    const a = rng.range(0, Math.PI * 2);
    bts.push({ id: `z${bts.length}`, x, y, r: rng.range(11, 18), a, v: rng.range(0.7, 1.6) });
  }
  void t;
  const day = Math.floor(now / DAY);
  return { fronts: [], nextFront: day * DAY + DAY + rng.range(11, 17) * HOUR, bts, camps: [], events: [], nextEvent: (day + 3) * DAY + rng.range(6, 14) * HOUR, heat: new Array(HW * Math.ceil(H / HEAT)).fill(0) };
}

// Timefall ---------------------------------------------------------------------------------------

/** Rain at a point and time, 0..1. Fronts keep their course, so the forecast is exact. */
export function rainFrom(fronts: Front[], x: number, y: number, t: number): number {
  let sum = 0;
  for (const f of fronts) {
    if (t < f.t0 || t > f.t1) continue;
    const h = (t - f.t0) / HOUR;
    const dx = x - f.x - f.vx * h;
    const dy = y - f.y - f.vy * h;
    const sp = Math.hypot(f.vx, f.vy);
    const along = (dx * f.vx + dy * f.vy) / sp;
    const side = (-dx * f.vy + dy * f.vx) / sp;
    // The line of a front bows forward in the middle.
    const u = (along + (side * side) / (f.wide * 2.6)) / f.deep;
    const w = side / f.wide;
    const d = Math.sqrt(u * u + w * w);
    if (d < 1) sum += f.power * Math.min(1, (1 - d) * 1.9);
  }
  return Math.min(1, sum);
}
export function rainGrid(fronts: Front[], t: number, out: Float32Array) {
  out.fill(0);
  for (const f of fronts) {
    if (t < f.t0 || t > f.t1) continue;
    // Only the blocks the front can touch.
    const h = (t - f.t0) / HOUR;
    const sp = Math.hypot(f.vx, f.vy);
    const ux = Math.abs(f.vx / sp);
    const uy = Math.abs(f.vy / sp);
    const long = f.deep + f.wide * 0.4;
    const rx = ux * long + uy * f.wide;
    const ry = uy * long + ux * f.wide;
    const cx = f.x + f.vx * h;
    const cy = f.y + f.vy * h;
    for (let j = Math.max(0, Math.floor((cy - ry) / GRID)); j <= Math.min(GH - 1, (cy + ry) / GRID); j++)
      for (let i = Math.max(0, Math.floor((cx - rx) / GRID)); i <= Math.min(GW - 1, (cx + rx) / GRID); i++)
        out[j * GW + i] = Math.min(1, out[j * GW + i] + rainFrom([f], (i + 0.5) * GRID, (j + 0.5) * GRID, t));
  }
  return out;
}
/** The next wet spell at a point: minutes until it starts and how long it lasts. */
export function nextRain(sim: Sim, x: number, y: number, within = 20 * HOUR): { in: number; for: number; peak: number } | null {
  let from = -1;
  let peak = 0;
  for (let k = 0; k <= within + 12 * HOUR; k += 20) {
    const r = rainFrom(sim.s.wild.fronts, x, y, sim.min + k);
    if (r > 0.08) {
      if (from < 0) {
        if (k > within) return null;
        from = k;
      }
      peak = Math.max(peak, r);
    } else if (from >= 0) return { in: from, for: k - from, peak };
  }
  return from < 0 ? null : { in: from, for: within, peak };
}

function spawnFront(sim: Sim) {
  const w = sim.s.wild;
  const rng = sim.rng;
  const day = sim.day;
  const a = rng.range(-0.75, 0.75) + (rng.chance(0.2) ? Math.PI : 0);
  const sp = rng.range(13, 20);
  const vx = Math.cos(a) * sp;
  const vy = Math.sin(a) * sp;
  const wide = rng.range(48, 95);
  const deep = rng.range(20, 34);
  // Aim it through a point well inside the map and run it back until it is off the edge.
  const cx = rng.range(W * 0.25, W * 0.75);
  const cy = rng.range(H * 0.15, H * 0.85);
  const out = (x: number, y: number) => x < -deep - wide * 0.7 || y < -deep - wide * 0.7 || x > W + deep + wide * 0.7 || y > H + deep + wide * 0.7;
  let back = 0;
  while (!out(cx - vx * back, cy - vy * back)) back += 0.5;
  let on = 0;
  while (!out(cx + vx * on, cy + vy * on)) on += 0.5;
  const t0 = w.nextFront;
  const f: Front = {
    id: sim.id('f'), x: cx - vx * back, y: cy - vy * back, vx, vy, wide, deep, t0, t1: t0 + (back + on) * HOUR,
    power: Math.min(1, 0.55 + 0.04 * day + rng.range(-0.1, 0.15)),
  };
  w.fronts.push(f);
  w.nextFront = t0 + rng.range(17, 36) * HOUR;
  const hits = sim.s.places
    .map((p) => {
      for (let k = 0; k < f.t1 - f.t0; k += 30) if (rainFrom([f], p.x, p.y, t0 + k) > 0.1) return { p, t: t0 + k };
      return null;
    })
    .filter((h) => h && h.p.joined)
    .sort((p, q) => p!.t - q!.t);
  const from = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 'west' : 'east') : vy > 0 ? 'north' : 'south';
  const first = hits[0];
  sim.log('info', `Timefall is building in the ${from}.${first ? ` It should reach ${first.p.name} in about ${Math.round((first.t - sim.min) / HOUR)}h` : ' It should miss the network'}`, first ? { ref: first.p.id } : undefined);
}

/** Once a minute: timefall works on robots in the open and on what they carry. */
export function soak(sim: Sim, r: Robot) {
  if (r.at && sim.place(r.at)) return;
  const w = sim.rainAt(cellAt(r.x, r.y));
  if (w < 0.03) return;
  r.cond = Math.max(0, r.cond - 0.034 * w);
  if (!r.cargo.length) return;
  const n = r.cargo.reduce((s, i) => s + i.qty, 0);
  const rot = r.cargo.reduce((s, i) => s + GOODS[i.good].rot * i.qty, 0) / n;
  const was = r.quality;
  r.quality = Math.max(0, r.quality - w * rot * 0.0026 * (r.cover ? 0.12 : 1));
  if (was >= 0.7 && r.quality < 0.7) sim.log('warn', `${r.name}'s cargo is ageing in the timefall. It is down to 70%`, { ref: r.id });
}
/** Whether a robot would rather wait under a roof than walk on. */
export function wantsShelter(sim: Sim, r: Robot, x: number, y: number, caution: string): boolean {
  if (caution === 'fast') return false;
  const rot = r.cargo.length && !r.cover ? r.cargo.reduce((s, i) => s + GOODS[i.good].rot * i.qty, 0) / r.cargo.reduce((s, i) => s + i.qty, 0) : 0;
  if (caution !== 'safe' && rot < 0.35) return false;
  for (let k = 0; k <= 45; k += 15) if (rainFrom(sim.s.wild.fronts, x, y, sim.min + k) > 0.2) return true;
  return false;
}

// BT areas ---------------------------------------------------------------------------------------

export function btAt(sim: Sim, x: number, y: number): BtArea | null {
  for (const b of sim.s.wild.bts) if (Math.hypot(b.x - x, b.y - y) < b.r) return b;
  return null;
}
/** Hours until an area has drifted clear of a spot, as a rough guess. */
export function btClears(b: BtArea, x: number, y: number): number {
  const vx = Math.cos(b.a) * b.v;
  const vy = Math.sin(b.a) * b.v;
  for (let h = 1; h <= 48; h++) if (Math.hypot(b.x + vx * h - x, b.y + vy * h - y) > b.r) return h;
  return 48;
}

function driftBts(sim: Sim, minutes: number) {
  const h = minutes / HOUR;
  const w = sim.s.wild;
  const home = sim.s.places[0];
  for (const b of w.bts) {
    b.a += sim.rng.range(-0.06, 0.06);
    let vx = Math.cos(b.a) * b.v;
    let vy = Math.sin(b.a) * b.v;
    const now = sim.min;
    const front = w.fronts.find((f) => now >= f.t0 && now <= f.t1 && rainFrom([f], b.x, b.y, now) > 0.1);
    if (front) {
      // Timefall stirs them up and drags them along.
      vx += front.vx * 0.3;
      vy += front.vy * 0.3;
      b.r = Math.min(22, b.r + 0.5 * h);
    } else b.r = Math.max(10, b.r - 0.06 * h);
    let x = b.x + vx * h;
    let y = b.y + vy * h;
    if (x < 8 || x > W - 8 || y < 8 || y > H - 8 || Math.hypot(x - home.x, y - home.y) < b.r + 16) {
      b.a = Math.atan2(H / 2 - b.y, W / 2 - b.x) + sim.rng.range(-0.8, 0.8);
      if (Math.hypot(b.x - home.x, b.y - home.y) < b.r + 30) b.a = Math.atan2(b.y - home.y, b.x - home.x) + sim.rng.range(-0.5, 0.5);
      x = b.x + Math.cos(b.a) * b.v * h;
      y = b.y + Math.sin(b.a) * b.v * h;
    }
    b.x = Math.min(W - 4, Math.max(4, x));
    b.y = Math.min(H - 4, Math.max(4, y));
  }
}

// MULE camps -------------------------------------------------------------------------------------

export const campReach = (c: Camp) => 9 + 3 * c.str;
/** Chance per cell of being robbed at the heart of a camp of strength 1. */
const AMBUSH = 0.0055;

export function muleField(sim: Sim, out: Float32Array) {
  out.fill(0);
  for (const c of sim.s.wild.camps) {
    const r = campReach(c);
    for (let y = Math.max(0, Math.floor(c.y - r)); y <= Math.min(H - 1, c.y + r); y++)
      for (let x = Math.max(0, Math.floor(c.x - r)); x <= Math.min(W - 1, c.x + r); x++) {
        const d = Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) / r;
        if (d < 1) out[y * W + x] = Math.max(out[y * W + x], AMBUSH * c.str * Math.min(1, (1 - d) * 2));
      }
  }
}
export const heatAt = (x: number, y: number) => Math.min(Math.ceil(H / HEAT) - 1, Math.floor(y / HEAT)) * HW + Math.min(HW - 1, Math.floor(x / HEAT));

/** Traffic within reach of a spot. */
function traffic(sim: Sim, x: number, y: number) {
  let s = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) if (inMap(x + i * HEAT, y + j * HEAT)) s += sim.s.wild.heat[heatAt(x + i * HEAT, y + j * HEAT)] * (i || j ? 0.6 : 1);
  return s;
}
function campSpot(sim: Sim, from?: Camp): { x: number; y: number; score: number } | null {
  let best: { x: number; y: number; score: number } | null = null;
  for (let k = 0; k < 160; k++) {
    const x = from ? from.x + sim.rng.range(-110, 110) : sim.rng.range(12, W - 12);
    const y = from ? from.y + sim.rng.range(-80, 80) : sim.rng.range(12, H - 12);
    if (!inMap(x, y) || x < 8 || y < 8 || x > W - 8 || y > H - 8) continue;
    if (sim.terrain.ground[cellAt(x, y)] >= Ground.Shallow || sim.terrain.slope[cellAt(x, y)] > 26) continue;
    if (sim.s.places.some((p) => Math.hypot(p.x - x, p.y - y) < (p.id === 'p0' ? 24 : 17)) || inCare(sim, 'watch', x, y)) continue;
    if (sim.s.wild.camps.some((c) => c !== from && Math.hypot((c.next?.x ?? c.x) - x, (c.next?.y ?? c.y) - y) < 55)) continue;
    const score = traffic(sim, x, y);
    if (!best || score > best.score) best = { x, y, score };
  }
  return best;
}
export const nearestPlace = (sim: Sim, x: number, y: number): Place => sim.s.places.reduce((a, p) => (Math.hypot(p.x - x, p.y - y) < Math.hypot(a.x - x, a.y - y) ? p : a));

/** Every morning camps grow or shrink with their takings, and look for busier ground. */
function campsDay(sim: Sim) {
  const w = sim.s.wild;
  const joined = sim.s.places.filter((p) => p.joined).length;
  const want = joined < 3 || sim.day < 4 ? 0 : Math.min(4, 1 + Math.floor((joined - 3) / 2));
  for (const c of w.camps) {
    if (c.loot > 8) c.str = Math.min(2.4, c.str + 0.2);
    else if (!c.loot) c.str = Math.max(0.5, c.str - 0.15);
    const here = traffic(sim, c.x, c.y);
    if (!c.next && sim.min - c.since > 2 * DAY) {
      const spot = campSpot(sim, c);
      if (spot && spot.score > here * 1.5 + 4 && Math.hypot(spot.x - c.x, spot.y - c.y) > 20) {
        c.next = { x: spot.x, y: spot.y, at: sim.min + sim.rng.range(9, 15) * HOUR };
        sim.log('warn', `MULEs near ${nearestPlace(sim, c.x, c.y).name} are packing up. They are eyeing the traffic by ${nearestPlace(sim, spot.x, spot.y).name}`, { ref: c.id });
      }
    }
    c.loot = 0;
  }
  if (w.camps.length < want) {
    const spot = campSpot(sim);
    if (spot && spot.score > 1) {
      const c: Camp = { id: sim.id('m'), x: spot.x, y: spot.y, str: 0.8, since: sim.min, loot: 0, taken: 0, quiet: 0, last: -1e9 };
      w.camps.push(c);
      sim.log('bad', `MULEs have set up a camp near ${nearestPlace(sim, spot.x, spot.y).name}. They rob anything that carries cargo through`, { ref: c.id });
    }
  }
  sim.hazardsMoved();
}

const campNear = (sim: Sim, x: number, y: number) =>
  sim.s.wild.camps.find((c) => Math.hypot(c.x - x, c.y - y) < campReach(c) && sim.min >= c.quiet);

function take(cargo: Item[], share: number): { left: Item[]; gone: Item[]; n: number } {
  const left: Item[] = [];
  const gone: Item[] = [];
  let n = 0;
  for (const i of cargo) {
    const q = Math.min(i.qty, Math.ceil(i.qty * share));
    n += q;
    gone.push({ good: i.good, qty: q });
    if (i.qty > q) left.push({ good: i.good, qty: i.qty - q });
  }
  return { left, gone, n };
}
function tookFrom(sim: Sim, c: Camp, n: number, name: string, ref: string) {
  c.loot += n;
  c.taken += n;
  c.last = sim.min;
  c.quiet = sim.min + 80;
  sim.log('bad', `MULEs near ${nearestPlace(sim, c.x, c.y).name} took ${n === 1 ? 'a crate' : `${n} crates`} from ${name}`, { ref });
}
/** Returns true when the robot was robbed. It only happens to robots carrying something. */
export function ambush(sim: Sim, r: Robot, cell: number, len: number): boolean {
  if (!r.cargo.length) return false;
  const p = sim.muleAt(cell);
  if (!p || !sim.rng.chance(p * len)) return false;
  const c = campNear(sim, r.x, r.y);
  if (!c) return false;
  const t = take(r.cargo, Math.min(1, 0.3 + 0.28 * c.str));
  r.cargo = t.left;
  loseCargo(sim, r.job?.dst ?? '', t.gone, 'stolen');
  tookFrom(sim, c, t.n, r.name, r.id);
  r.cond = Math.max(5, r.cond - sim.rng.range(2, 7));
  return true;
}
export function trainRaid(sim: Sim, t: Train, cell: number, len: number) {
  if (!t.cargo.length) return;
  const p = sim.muleAt(cell);
  if (!p || !sim.rng.chance(p * 0.6 * len)) return;
  const c = campNear(sim, t.x, t.y);
  if (!c) return;
  const got = take(t.cargo, 0.05 + 0.05 * c.str);
  t.cargo = got.left;
  sim.s.stats.lost += got.n;
  tookFrom(sim, c, got.n, t.name, t.id);
}

// Clock ------------------------------------------------------------------------------------------

export function wildTick(sim: Sim, minutes: number) {
  const w = sim.s.wild;
  const now = sim.min;
  if (now > w.nextFront - 20 * HOUR) spawnFront(sim);
  w.fronts = w.fronts.filter((f) => f.t1 > now);
  driftBts(sim, minutes);
  for (const c of w.camps)
    if (c.next && now >= c.next.at) {
      Object.assign(c, { x: c.next.x, y: c.next.y, since: now, next: undefined });
      sim.log('warn', `The MULEs have moved. Their camp is now near ${nearestPlace(sim, c.x, c.y).name}`, { ref: c.id });
      sim.hazardsMoved();
    }
  if (Math.floor(now) % HOUR === 0) for (let i = 0; i < w.heat.length; i++) w.heat[i] = w.heat[i] < 0.02 ? 0 : +(w.heat[i] * 0.965).toFixed(3);
  if (Math.floor(now) % DAY === 6 * HOUR) campsDay(sim);
}
export { N };
