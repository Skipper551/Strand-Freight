import { Sim } from './sim';
import type { State } from './types';
import { N } from './terrain';

export const SAVE_VERSION = 1;

/**
 * Trails are mostly empty, so they are stored as runs: a gap, then one exact value per cell. Rounding them would
 * change walking speeds a little, and a loaded game would drift away from the one that was saved.
 */
function packTrail(t: Float32Array): string {
  const bits = new Uint32Array(t.buffer, t.byteOffset, N);
  const out: string[] = [];
  let gap = 0;
  for (let i = 0; i < N; i++) {
    if (t[i] === 0) gap++;
    else {
      if (gap) out.push(gap.toString(36) + '.');
      gap = 0;
      out.push(bits[i].toString(36));
    }
  }
  return out.join('|');
}
function unpackTrail(s: string, t: Float32Array, exact: boolean) {
  const bits = new Uint32Array(t.buffer, t.byteOffset, N);
  let i = 0;
  if (!s) return;
  for (const p of s.split('|')) {
    if (p.endsWith('.')) i += parseInt(p, 36);
    else if (exact) bits[i++] = parseInt(p, 36);
    // Older saves hold one character per cell.
    else t[i++] = (p.charCodeAt(0) - 48) / 61;
  }
}

export function serialize(sim: Sim): string {
  return JSON.stringify({ v: SAVE_VERSION, s: { ...sim.s, rng: sim.rng.s }, exact: 1, trail: packTrail(sim.trail) });
}
export function deserialize(text: string): Sim {
  const d = JSON.parse(text) as { v: number; s: State; trail: string; exact?: number };
  if (d.v !== SAVE_VERSION) throw new Error('Save is from another version');
  // Saves from before trains.
  d.s.rails ??= [];
  d.s.trains ??= [];
  const sim = new Sim(d.s);
  unpackTrail(d.trail, sim.trail, !!d.exact);
  sim.trailVersion++;
  return sim;
}
