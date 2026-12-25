import { describe, expect, it } from 'vitest';
import { paveGain } from '../src/sim/build';
import { addLane } from '../src/sim/commands';
import { housesOf, layOut, nightAt } from '../src/render/towns';
import { RouteField, robotCost } from '../src/sim/route';
import { newGame } from '../src/sim/sim';
import { Ground, cellAt } from '../src/sim/terrain';
import { WayFinder } from '../src/sim/ways';

const find = (seed: number, a: string, b: string) => {
  const sim = newGame(seed);
  const [p, q] = [a, b].map((k) => sim.s.places.find((x) => x.key === k)!);
  const kit = { type: 'light' as const, spare: false, cover: false };
  const quick = new RouteField(sim, p, robotCost(sim, 'light')).path(q, true)!;
  const f = new WayFinder(sim, kit, p, [], 0.5);
  f.aim(q, quick);
  while (f.busy) f.grow(50);
  return f;
};

describe('ways to choose from', () => {
  it('offers a longer way that more robots can use when the quickest is too steep for them', () => {
    const { list } = find(7, 'lathe', 'cairn');
    expect(list[0].kind).toBe('quick');
    expect(list[0].access.wheeled).not.toBe('');
    const open = list.find((w) => w.kind === 'wheeled')!;
    expect(open.access).toEqual({ light: '', heavy: '', wheeled: '' });
    expect(open.km).toBeGreaterThan(list[0].km);
  });
  it('offers no second way where all of them are the same', () => {
    expect(find(1, 'harrow', 'tallow').list).toHaveLength(1);
  });
  it('only names a way gentle when it spares falls or battery', () => {
    for (const seed of [1, 3, 7]) {
      const { list } = find(seed, 'harrow', 'kiln');
      const w = list.find((v) => v.kind === 'gentle');
      if (w) expect(w.survey.fall < list[0].survey.fall * 0.78 || w.survey.battery <= list[0].survey.battery * 0.9).toBe(true);
      expect(list.length).toBeLessThanOrEqual(3);
    }
  });
});

describe('towns at night', () => {
  it('is dark from nine to four and light by day', () => {
    expect([23, 2, 12, 7, 17].map((h) => nightAt(h * 60))).toEqual([1, 1, 0, 0, 0]);
    expect(nightAt(19.5 * 60)).toBeCloseTo(0.5);
  });
  it('puts more houses round a place as it grows, never in water, and always the same ones', () => {
    const sim = newGame(1);
    const p = sim.s.places[0];
    const t = layOut(p, sim.terrain, 1);
    expect(t).toEqual(layOut(p, sim.terrain, 1));
    for (const h of t.houses) expect(sim.terrain.ground[cellAt(h.x, h.y)]).toBeLessThan(Ground.Shallow);
    expect(housesOf({ ...p, size: 3 })).toBeGreaterThan(housesOf({ ...p, size: 1 }));
  });
});

describe('what a road brings', () => {
  it('lets in robots the ground shuts out, and makes the rest faster and safer', () => {
    const f = find(7, 'lathe', 'cairn');
    const sim = newGame(7);
    const [p, q] = ['lathe', 'cairn'].map((k) => sim.s.places.find((x) => x.key === k)!);
    const lane = addLane(sim, f.list[0].line, { node: p.id, lane: null, x: p.x, y: p.y }, { node: q.id, lane: null, x: q.x, y: q.y });
    const gain = paveGain(sim, lane, 0, lane.pts.length / 2 - 1);
    expect(gain.find((g) => g.type === 'heavy')!.faster).toBeNull();
    const light = gain.find((g) => g.type === 'light')!;
    expect(light.faster).toBeGreaterThan(1.2);
    expect(light.fall[1]).toBeLessThan(light.fall[0] / 2);
  });
});
