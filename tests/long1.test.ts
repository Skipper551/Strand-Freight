import { describe, expect, test } from 'vitest';
import { Builder, newGame, run, summary } from '../scripts/botlib';

describe('long games', () => {
  for (const seed of [1])
    test(`seed ${seed}: a competent network grows and stays bounded`, () => {
      const sim = newGame(seed);
      const b = new Builder(sim);
      run(sim, 22, () => b.act());
      const r = summary(sim);
      expect(r.joined, JSON.stringify(r)).toBeGreaterThanOrEqual(5);
      expect(r.robots).toBeGreaterThan(8);
      expect(r.robots).toBeLessThanOrEqual(140);
      for (const p of sim.s.places) expect(p.size).toBeLessThanOrEqual(7.5);
    }, 240000);
});
