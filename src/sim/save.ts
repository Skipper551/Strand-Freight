import { Sim } from './sim';
import type { State } from './types';
import { N } from './terrain';

export const SAVE_VERSION = 1;

/** Trails are mostly empty, so they are stored as runs: a gap, then a list of values 0..99. */
function packTrail(t: Float32Array): string {
  const out: string[] = [];
  let gap = 0;
  for (let i = 0; i < N; i++) {
    const v = Math.round(t[i] * 61);
    if (v === 0) gap++;
    else {
      if (gap) out.push(gap.toString(36) + '.');
      gap = 0;
      out.push(String.fromCharCode(48 + v));
    }
  }
  return out.join('|');
}
function unpackTrail(s: string, t: Float32Array) {
  let i = 0;
  if (!s) return;
  for (const p of s.split('|')) {
    if (p.endsWith('.')) i += parseInt(p, 36);
    else t[i++] = (p.charCodeAt(0) - 48) / 61;
  }
}

export function serialize(sim: Sim): string {
  return JSON.stringify({ v: SAVE_VERSION, s: { ...sim.s, rng: sim.rng.s }, trail: packTrail(sim.trail) });
}
export function deserialize(text: string): Sim {
  const d = JSON.parse(text) as { v: number; s: State; trail: string };
  if (d.v !== SAVE_VERSION) throw new Error('Save is from another version');
  // Saves from before trains.
  d.s.rails ??= [];
  d.s.trains ??= [];
  const sim = new Sim(d.s);
  unpackTrail(d.trail, sim.trail);
  sim.trailVersion++;
  return sim;
}
