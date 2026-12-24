import { describe, expect, test } from 'vitest';
import { Builder, drawLane, newGame, run } from '../scripts/botlib';
import { deserialize, serialize } from '../src/sim/save';
import { sendHaul } from '../src/sim/commands';
import { planTrip } from '../src/sim/dispatch';

const play = (seed: number, days: number) => {
  const sim = newGame(seed);
  const b = new Builder(sim);
  run(sim, days, () => b.act());
  return sim;
};

describe('simulation', () => {
  test('the same game twice ends in the same state', () => {
    expect(serialize(play(3, 4))).toBe(serialize(play(3, 4)));
  });

  test('a saved game carries on', () => {
    const a = play(4, 3);
    const b = deserialize(serialize(a));
    const before = b.s.stats.delivered;
    expect(b.s).toEqual(JSON.parse(JSON.stringify({ ...a.s, rng: a.rng.s })));
    run(b, 2);
    expect(b.s.stats.delivered).toBeGreaterThan(before);
  });

  test('a first delivery lands within two real minutes at normal speed', () => {
    for (const seed of [1, 2, 3, 9]) {
      const sim = newGame(seed);
      const tallow = sim.s.places[1];
      drawLane(sim, sim.s.places[0], tallow);
      const o = sim.s.orders.find((q) => q.node === tallow.id)!;
      expect(o).toBeTruthy();
      const r = sim.s.robots[0];
      const items = [{ good: o.good, qty: Math.min(o.qty, 6) }];
      expect(planTrip(sim, r, 'p0', tallow.id, items).why).toBe('');
      expect(sendHaul(sim, r.id, 'p0', tallow.id, items)).toBe('');
      const start = sim.min;
      while (tallow.received === 0 && sim.min - start < 200) sim.step();
      // One real second is one game minute; leave time to draw the line.
      expect(sim.min - start).toBeLessThan(75);
    }
  });

  test('left alone, the region neither starves nor booms', () => {
    const sim = newGame(6);
    run(sim, 25);
    for (const p of sim.s.places) {
      expect(p.size).toBeGreaterThanOrEqual(0.7);
      expect(p.size).toBeLessThan(1.6);
      for (const q of Object.values(p.stock)) expect(Number.isFinite(q) && q! >= 0).toBe(true);
    }
  });
});
