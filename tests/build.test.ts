import { describe, expect, test } from 'vitest';
import { drawLane, layRail, newGame, run } from '../scripts/botlib';
import { bridgeAt, pave, planPave, planBridge } from '../src/sim/build';
import { spanCost } from '../src/sim/graph';
import { addRail, buildTrain, isOpen, planRail, profile, RAIL_GRADE } from '../src/sim/rail';
import { deserialize, serialize } from '../src/sim/save';
import { cellAt, Ground, heightAt } from '../src/sim/terrain';
import type { GoodId } from '../src/sim/goods';
import type { Sim } from '../src/sim/sim';

/** Hands every open site what it needs. */
const supply = (sim: Sim) => {
  for (const s of sim.s.structs) for (const g of Object.keys(s.need) as GoodId[]) s.got[g] = s.need[g];
};
const join = (sim: Sim, ...ids: string[]) => {
  for (const id of ids) sim.place(id)!.joined = true;
  sim.refresh();
};

describe('building', () => {
  test('a road makes the same lane faster, safer and easier on the battery', () => {
    const sim = newGame(1);
    const l = drawLane(sim, sim.s.places[0], sim.s.places[1])!;
    const n = l.pts.length / 2 - 1;
    const before = spanCost(sim, l.id, 0, n, 'heavy', 0.6);
    const plan = planPave(sim, l, 0, n);
    expect(plan.parts.length).toBeGreaterThan(0);
    expect(pave(sim, l.id, 0, n)).toBe('');
    run(sim, 1);
    expect(sim.s.structs.every((s) => s.state === 'supply')).toBe(true);
    supply(sim);
    run(sim, 1);
    expect(sim.s.structs.every((s) => s.state === 'done')).toBe(true);
    const after = spanCost(sim, l.id, 0, n, 'heavy', 0.6);
    expect(after.t).toBeLessThan(before.t * 0.9);
    expect(after.f).toBeLessThan(before.f);
    expect(after.d).toBeLessThan(before.d);
    expect(planPave(sim, l, 0, n).parts.length).toBe(0);
  });

  test('a bridge opens a deep river to wheels', () => {
    const sim = newGame(1);
    const t = sim.terrain;
    let done = 0;
    for (let i = 0; i < t.ground.length && !done; i += 7) {
      if (t.ground[i] !== Ground.Deep) continue;
      const x = (i % 480) + 0.5;
      const y = Math.floor(i / 480) + 0.5;
      const p = planBridge(sim, x, y, 2);
      if (!p) continue;
      const s = bridgeAt(sim, x, y, 2);
      expect(typeof s).toBe('object');
      supply(sim);
      run(sim, 1);
      for (let k = 0; k < p.pts.length; k += 2) expect(sim.bridge[cellAt(p.pts[k], p.pts[k + 1])]).toBe(1);
      done++;
    }
    expect(done).toBe(1);
  });

  test('track can reach every city on every map, within the grade limit', () => {
    for (const seed of [1, 2, 3, 77]) {
      const sim = newGame(seed);
      join(sim, 'p6', 'p7');
      for (const id of ['p6', 'p7']) {
        const l = layRail(sim, sim.s.places[0], sim.place(id)!);
        expect(typeof l, `seed ${seed} to ${id}: ${typeof l === 'string' ? l : ''}`).toBe('object');
        if (typeof l === 'string') continue;
        const plan = planRail(sim, l);
        expect(plan.grade).toBeLessThanOrEqual(RAIL_GRADE + 0.01);
        // Holding the grade must not take impossible earthworks.
        const bed = profile(sim, l.pts, l.step);
        for (let i = 0; i < bed.length; i++) expect(Math.abs(bed[i] - heightAt(sim.terrain, l.pts[2 * i], l.pts[2 * i + 1]))).toBeLessThan(45);
      }
    }
  });

  test('trains carry bulk both ways once the track is laid, and survive a save', () => {
    const sim = newGame(3);
    expect(typeof addRail(sim, [], 'p0', 'p6')).toBe('string');
    join(sim, 'p6');
    const l = layRail(sim, sim.s.places[0], sim.place('p6')!);
    if (typeof l === 'string') throw new Error(l);
    expect(buildTrain(sim, l.id, 'p0')).not.toBe('');
    supply(sim);
    run(sim, 2);
    expect(isOpen(sim, l)).toBe(true);
    Object.assign(sim.place('p0')!.stock, { metals: 400, parts: 60, cells: 200, electronics: 20 });
    expect(buildTrain(sim, l.id, 'p0')).toBe('');
    const twin = deserialize(serialize(sim));
    run(sim, 4);
    run(twin, 4);
    expect(sim.s.trains[0].moved).toBeGreaterThan(150);
    expect(twin.s.trains).toEqual(sim.s.trains);
  });

  test('trains on one line keep their distance, even when they start on top of each other', () => {
    const sim = newGame(3);
    join(sim, 'p6');
    const l = layRail(sim, sim.s.places[0], sim.place('p6')!);
    if (typeof l === 'string') throw new Error(l);
    supply(sim);
    run(sim, 2);
    Object.assign(sim.place('p0')!.stock, { metals: 400, parts: 80, cells: 200, electronics: 30 });
    expect(buildTrain(sim, l.id, 'p0')).toBe('');
    expect(buildTrain(sim, l.id, 'p0')).toBe('');
    const [a, b] = sim.s.trains;
    const mid = l.pts.length >> 3;
    for (const t of [a, b]) Object.assign(t, { state: 'run', at: null, dir: 1, s: mid, timer: 0, v: 3, x: l.pts[2 * mid], y: l.pts[2 * mid + 1] });
    let near = 1e9;
    for (let i = 0; i < 400; i++) {
      sim.step();
      if (i > 80 && a.state === 'run' && b.state === 'run') near = Math.min(near, Math.abs(a.s - b.s) * l.step);
    }
    expect(near).toBeGreaterThan(5);
    // The one behind is only slowed, never stuck.
    const came = new Set<string>();
    for (let i = 0; i < 6000 && came.size < 2; i++) {
      sim.step();
      for (const t of [a, b]) if (t.at === 'p6') came.add(t.id);
    }
    expect(came.size).toBe(2);
  });
});
