import { cellAt, H, heightAt, W, type Terrain } from './terrain';
import type { Lane } from './types';

/** Evens out a hand-drawn line and resamples it to points one cell apart. */
export function resample(raw: { x: number; y: number }[], smooth = 2): { pts: number[]; step: number } {
  let p = raw.filter((q, i) => i === 0 || Math.hypot(q.x - raw[i - 1].x, q.y - raw[i - 1].y) > 0.05);
  if (p.length < 2) p = [raw[0], raw[raw.length - 1]];
  const pass = (src: { x: number; y: number }[], step: number) => {
    let total = 0;
    for (let i = 1; i < src.length; i++) total += Math.hypot(src[i].x - src[i - 1].x, src[i].y - src[i - 1].y);
    const n = Math.max(1, Math.round(total / step));
    const d = total / n;
    const res = [{ ...src[0] }];
    let i = 1;
    let acc = 0;
    let ax = src[0].x;
    let ay = src[0].y;
    for (let k = 1; k < n; k++) {
      let need = d;
      for (;;) {
        const seg = Math.hypot(src[i].x - ax, src[i].y - ay);
        if (seg >= need || i === src.length - 1) {
          const t = seg > 0 ? Math.min(1, need / seg) : 0;
          ax += (src[i].x - ax) * t;
          ay += (src[i].y - ay) * t;
          break;
        }
        need -= seg;
        ax = src[i].x;
        ay = src[i].y;
        i++;
      }
      acc += d;
      res.push({ x: ax, y: ay });
    }
    res.push({ ...src[src.length - 1] });
    return res;
  };
  p = pass(p, 0.8);
  for (let k = 0; k < smooth; k++) {
    const q = p.map((v) => ({ ...v }));
    for (let i = 1; i < p.length - 1; i++) {
      p[i].x = (q[i - 1].x + 2 * q[i].x + q[i + 1].x) / 4;
      p[i].y = (q[i - 1].y + 2 * q[i].y + q[i + 1].y) / 4;
    }
  }
  p = pass(p, 1);
  let total = 0;
  for (let i = 1; i < p.length; i++) total += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  const pts: number[] = [];
  for (const q of p) {
    pts.push(Math.round(Math.min(W - 0.6, Math.max(0.6, q.x)) * 100) / 100, Math.round(Math.min(H - 0.6, Math.max(0.6, q.y)) * 100) / 100);
  }
  return { pts, step: total / Math.max(1, p.length - 1) };
}

/** Per-lane data that follows from geometry and terrain, rebuilt on load. */
export interface LaneGeo {
  n: number;
  cell: Int32Array;
  /** percent climb from sample i to i+1 */
  grade: Float32Array;
}

export function laneGeo(t: Terrain, lane: Pick<Lane, 'pts' | 'step'>): LaneGeo {
  const n = lane.pts.length / 2;
  const cell = new Int32Array(n);
  const hs = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    cell[i] = cellAt(lane.pts[2 * i], lane.pts[2 * i + 1]);
    hs[i] = heightAt(t, lane.pts[2 * i], lane.pts[2 * i + 1]);
  }
  const grade = new Float32Array(n);
  const st = Math.max(0.2, lane.step);
  for (let i = 0; i < n - 1; i++) grade[i] = (hs[i + 1] - hs[i]) / st;
  if (n > 1) grade[n - 1] = grade[n - 2];
  return { n, cell, grade };
}

export const laneLen = (l: Pick<Lane, 'pts' | 'step'>) => (l.pts.length / 2 - 1) * l.step;
