import { cellInfo } from './graph';
import { laneGeo } from './lanes';
import { blockReason, stepCost } from './move';
import { batteryCap, type Kit } from './robotTypes';
import type { Sim } from './sim';
import { heightAt } from './terrain';
import type { Leg } from './types';

export type Band = 'mule' | 'rain' | 'block' | 'road';
/** A way across the land seen from the side. */
export interface Section {
  km: number;
  /** metres gained along the way */
  up: number;
  /** heights in metres, evenly spaced */
  h: number[];
  /** battery left, 0 to 1, or empty when it was not asked for */
  bat: number[];
  bands: { a: number; b: number; kind: Band }[];
  /** charging stops, as a share of the way */
  stops: number[];
  /** places called at on the way */
  calls: { at: number; name: string }[];
}
export interface Span {
  lane?: string;
  pts: number[];
  step: number;
  a: number;
  b: number;
  /** how full the robot is on it, when that differs along the way */
  load?: number;
  /** where the robot is when this stretch begins, when that is worth a mark */
  from?: string;
}

export const spansOf = (sim: Sim, legs: Leg[], load?: number, from?: string): Span[] =>
  legs.map((l, i) => {
    const lane = sim.lane(l.lane)!;
    return { lane: l.lane, pts: lane.pts, step: lane.step, a: l.a, b: l.b, load, from: i ? undefined : from };
  });

/** Follows a way and notes height, battery and trouble at every point of it. */
export function sectionOf(sim: Sim, kit: Kit, spans: Span[], load: number, start: number | null, stops: { v: string; to: number }[] = []): Section {
  const cap = batteryCap(kit);
  const h: number[] = [];
  const bat: number[] = [];
  const marks: Record<Band, boolean[]> = { mule: [], rain: [], block: [], road: [] };
  const at: number[] = [];
  const seen: number[] = [];
  const calls: { i: number; name: string }[] = [];
  const wait = stops.map((s) => ({ ...s, p: sim.graph().verts.get(s.v) }));
  let left = start ?? cap;
  let km = 0;
  let up = 0;
  for (const sp of spans) {
    const geo = laneGeo(sim.terrain, sp);
    if (sp.from && at.length) calls.push({ i: at.length, name: sp.from });
    const a = Math.round(sp.a);
    const b = Math.round(sp.b);
    const dir = b >= a ? 1 : -1;
    const list = sp.lane ? sim.graph().stops.get(sp.lane) : undefined;
    for (let i = a; ; i += dir) {
      const x = sp.pts[2 * i];
      const y = sp.pts[2 * i + 1];
      const c = cellInfo(sim, geo.cell[i], geo.grade[dir > 0 ? i : Math.max(0, i - 1)] * dir);
      const why = blockReason(kit.type, c);
      const st = stepCost(kit.type, c, sp.load ?? load, 90);
      if (at.length) {
        km += sp.step / 10;
        if (!why) left -= st.drain * sp.step;
      }
      // A generator can stand a little way off the lane, so what counts is where the lane has its stop.
      const stop = wait.length > 0 && (list?.some((q) => q.v === wait[0].v && Math.abs(q.i - i) < 0.6) || (!!wait[0].p && Math.hypot(wait[0].p.x - x, wait[0].p.y - y) < 1.4));
      if (stop) {
        const w = wait.shift()!;
        if (w.to > left) {
          left = w.to;
          seen.push(at.length);
        }
      }
      const hi = heightAt(sim.terrain, x, y);
      if (h.length && hi > h[h.length - 1]) up += hi - h[h.length - 1];
      h.push(hi);
      bat.push(Math.max(0, left / cap));
      marks.mule.push(sim.muleAt(geo.cell[i]) > 0.0002);
      marks.rain.push(c.rain > 0.12);
      marks.block.push(!!why);
      marks.road.push(c.road > 0 || c.bridge);
      at.push(km);
      if (i === b) break;
    }
  }
  const out: Section = { km, up, h: [], bat: [], bands: [], stops: seen.map((i) => (km ? at[i] / km : 0)), calls: calls.map((c) => ({ at: km ? at[Math.min(c.i, at.length - 1)] / km : 0, name: c.name })) };
  const n = h.length;
  if (n < 2) return out;
  for (const kind of ['rain', 'road', 'mule', 'block'] as Band[]) {
    const m = marks[kind];
    for (let i = 0; i < n; i++) {
      if (!m[i]) continue;
      let j = i;
      while (j + 1 < n && (m[j + 1] || (j + 2 < n && m[j + 2]))) j++;
      out.bands.push({ a: i / (n - 1), b: Math.min(1, (j + 1) / (n - 1)), kind });
      i = j;
    }
  }
  // Enough points for a smooth line, and never more than the drawing can show.
  const k = Math.min(n, 150);
  for (let i = 0; i < k; i++) {
    const j = Math.round((i / (k - 1)) * (n - 1));
    out.h.push(h[j]);
    if (start !== null) out.bat.push(bat[j]);
  }
  return out;
}
