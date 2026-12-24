import { describe, expect, test } from 'vitest';
import { astar } from '../scripts/botlib';
import { generateTerrain, Ground } from '../src/sim/terrain';

describe('map', () => {
  for (const seed of [1, 2, 3, 77, 2026])
    test(`seed ${seed}: every place can be reached on foot`, () => {
      const t = generateTerrain(seed);
      for (let i = 1; i < t.sites.length; i++) {
        const c = Math.floor(t.sites[i].y) * 480 + Math.floor(t.sites[i].x);
        expect(t.ground[c]).toBeLessThan(Ground.Shallow);
        expect(astar(t, t.sites[0], t.sites[i], 'heavy'), `place ${i}`).not.toBeNull();
      }
    });
  test('the same seed gives the same land', () => {
    expect(generateTerrain(5).h).toEqual(generateTerrain(5).h);
  });
});
