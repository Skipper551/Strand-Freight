import { describe, expect, test } from 'vitest';
import { newGame } from '../scripts/botlib';
import { robotCost, routeThrough } from '../src/sim/route';
import { blockReason } from '../src/sim/move';
import { cellInfo } from '../src/sim/graph';
import { cellAt } from '../src/sim/terrain';
import { generateTerrain, Ground } from '../src/sim/terrain';

describe('map', () => {
  for (const seed of [1, 2, 3, 77, 2026])
    test(`seed ${seed}: every place can be reached on foot`, () => {
      const sim = newGame(seed);
      const t = sim.terrain;
      for (let i = 1; i < t.sites.length; i++) {
        const c = Math.floor(t.sites[i].y) * 480 + Math.floor(t.sites[i].x);
        expect(t.ground[c]).toBeLessThan(Ground.Shallow);
        expect(routeThrough(sim, [t.sites[0], t.sites[i]], robotCost(sim, 'heavy')), `place ${i}`).not.toBeNull();
      }
    });
  test('a wheeled route keeps off ground wheels cannot cross', () => {
    for (const seed of [1, 4]) {
      const sim = newGame(seed);
      for (const to of sim.terrain.sites.slice(1, 5)) {
        const line = routeThrough(sim, [sim.terrain.sites[0], to], robotCost(sim, 'wheeled'));
        for (const p of line ?? []) expect(blockReason('wheeled', cellInfo(sim, cellAt(p.x, p.y), 0))).toBe('');
      }
    }
  });
  test('the same seed gives the same land', () => {
    expect(generateTerrain(5).h).toEqual(generateTerrain(5).h);
  });
});
