import { describe, expect, test } from 'vitest';
import { Builder, newGame, run, summary } from '../scripts/botlib';

describe('long games', () => {
  for (const seed of [2])
    test(`seed ${seed}: a competent network grows and stays bounded`, () => {
      const sim = newGame(seed);
      const b = new Builder(sim);
      run(sim, 22, () => b.act());
      const r = summary(sim);
      expect(r.joined, JSON.stringify(r)).toBeGreaterThanOrEqual(5);
      expect(r.robots).toBeGreaterThan(8);
      expect(r.robots).toBeLessThanOrEqual(140);
      // Once every place has joined they grow past their usual ceiling: half as much again at once, and a twentieth a day.
      const all = sim.s.milestones.all;
      const more = all ? 1.5 + (0.05 * (sim.min - all)) / 1440 : 1;
      for (const p of sim.s.places) expect(p.size, p.name).toBeLessThanOrEqual((p.kind === 'city' ? 5 : 4) * more + 1e-9);
    }, 240000);
});
