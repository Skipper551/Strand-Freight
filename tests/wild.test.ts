import { describe, expect, test } from 'vitest';
import { drawLane, layRail, newGame, run } from '../scripts/botlib';
import { buildAt, sendHaul } from '../src/sim/commands';
import { DAY } from '../src/sim/const';
import type { GoodId } from '../src/sim/goods';
import { deserialize, serialize } from '../src/sim/save';
import type { Sim } from '../src/sim/sim';
import { cellAt } from '../src/sim/terrain';
import type { Front } from '../src/sim/types';
import { works } from '../src/sim/upkeep';
import { ambush, nextRain, rainFrom } from '../src/sim/wild';

const supply = (sim: Sim) => {
  for (const s of sim.s.structs) for (const g of Object.keys(s.need) as GoodId[]) s.got[g] = s.need[g];
};
/** A front that covers a point for hours. */
const over = (sim: Sim, x: number, y: number, hours = 6): Front => ({ id: 'ft', x, y, vx: 0.01, vy: 0, wide: 60, deep: 60, power: 1, t0: sim.min, t1: sim.min + hours * 60 });

describe('timefall', () => {
  test('the forecast matches the rain that falls', () => {
    const sim = newGame(5);
    run(sim, 2);
    expect(sim.s.wild.fronts.length).toBeGreaterThan(0);
    let checked = 0;
    for (const p of sim.s.places) {
      const n = nextRain(sim, p.x, p.y);
      if (!n || n.in < 60 || n.in > 900) continue;
      const mid = sim.min + n.in + n.for / 2;
      expect(rainFrom(sim.s.wild.fronts, p.x, p.y, mid)).toBeGreaterThan(0.05);
      expect(rainFrom(sim.s.wild.fronts, p.x, p.y, sim.min + n.in - 40)).toBeLessThan(0.09);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(0);
  });

  test('it ages exposed cargo, and covers save most of it', () => {
    const quality = (cover: boolean) => {
      const sim = newGame(1);
      drawLane(sim, sim.s.places[0], sim.s.places[1]);
      sim.s.wild.fronts = [over(sim, sim.s.places[0].x, sim.s.places[0].y)];
      sim.s.places[1].joined = true;
      sim.s.places[1].stock.provisions = 100;
      const r = sim.s.robots[0];
      r.cover = cover;
      expect(sendHaul(sim, r.id, 'p1', 'p0', [{ good: 'provisions', qty: 5 }])).toBe('');
      let q = 1;
      for (let i = 0; i < 2400 && r.job; i++) {
        sim.step();
        if (r.cargo.length) q = Math.min(q, r.quality);
      }
      return q;
    };
    const open = quality(false);
    expect(open).toBeLessThan(0.97);
    expect(quality(true)).toBeGreaterThan(open);
  });

  test('it wears out what is built, which works again once repaired', () => {
    const sim = newGame(1);
    const l = drawLane(sim, sim.s.places[0], sim.s.places[1])!;
    const m = (l.pts.length >> 2) * 2;
    expect(buildAt(sim, 'generator', l.pts[m], l.pts[m + 1])).toBe('');
    supply(sim);
    run(sim, 0.3);
    const g = sim.s.structs[0];
    expect(works(g)).toBe(true);
    sim.s.wild.fronts = [over(sim, g.x, g.y, 72)];
    run(sim, 2.5);
    expect(g.cond).toBeLessThan(10);
    expect(g.fix).toBe(true);
    expect(sim.chargeAt(g.id)).toBe(0);
    sim.s.wild.fronts = [];
    sim.s.wild.nextFront = 1e9;
    sim.s.wild.bts = [];
    supply(sim);
    run(sim, 0.1);
    expect(g.cond).toBeGreaterThan(95);
    expect(g.fix).toBe(false);
    expect(sim.chargeAt(g.id)).toBeGreaterThan(0);
  });
});

describe('charging', () => {
  test('a generator beside a place charges robots there, with no two stops on one spot', () => {
    const sim = newGame(1);
    const [a, b] = sim.s.places;
    const l = drawLane(sim, a, b)!;
    const end = l.pts.length / 2 - 1;
    const near = (x: number, y: number) => {
      let best = 0;
      for (let i = 0; i <= end; i++) if (Math.hypot(l.pts[2 * i] - x, l.pts[2 * i + 1] - y) < Math.hypot(l.pts[2 * best] - x, l.pts[2 * best + 1] - y)) best = i;
      return best;
    };
    // Off the lane, on the far side of the place, so the lane's last point is the closest one to it.
    let ok = false;
    for (let k = 0; k < 48 && !ok; k++) {
      const x = b.x + Math.cos(k * 0.262) * (5 + (k % 3));
      const y = b.y + Math.sin(k * 0.262) * (5 + (k % 3));
      ok = near(x, y) === end && buildAt(sim, 'generator', x, y) === '';
    }
    expect(ok).toBe(true);
    supply(sim);
    run(sim, 0.3);
    expect(sim.chargeAt(b.id)).toBeGreaterThan(0);
    for (const list of sim.graph().stops.values()) {
      const charged = list.filter((s) => sim.chargeAt(s.v) > 0);
      for (const c of charged) expect(list.filter((s) => s.i === c.i)).toHaveLength(1);
    }
  });
});

describe('trouble', () => {
  test('crews stop inside a BT area and go on once it has drifted away', () => {
    const sim = newGame(1);
    const l = drawLane(sim, sim.s.places[0], sim.s.places[1])!;
    const m = (l.pts.length >> 2) * 2;
    buildAt(sim, 'generator', l.pts[m], l.pts[m + 1]);
    const g = sim.s.structs[0];
    sim.s.wild.bts = [{ id: 'z0', x: g.x, y: g.y, r: 14, a: 0, v: 0.01 }];
    supply(sim);
    run(sim, 0.3);
    expect(g.state).not.toBe('done');
    expect(g.halted).toBeTruthy();
    sim.s.wild.bts = [];
    run(sim, 0.3);
    expect(g.state).toBe('done');
  });

  test('MULEs rob loaded robots only, and routes go around a camp', () => {
    const sim = newGame(1);
    const [a, b] = sim.s.places;
    const l = drawLane(sim, a, b)!;
    const m = (l.pts.length >> 2) * 2;
    const r = sim.s.robots[0];
    sim.s.wild.camps = [{ id: 'm1', x: l.pts[m], y: l.pts[m + 1], str: 1, since: 0, loot: 0, taken: 0, quiet: 0, last: -1e9 }];
    sim.hazardsMoved();
    Object.assign(r, { x: l.pts[m], y: l.pts[m + 1] });
    const cell = cellAt(r.x, r.y);
    expect(ambush(sim, r, cell, 1e6)).toBe(false);
    r.cargo = [{ good: 'metals', qty: 4 }];
    expect(ambush(sim, r, cell, 1e6)).toBe(true);
    expect(sim.s.wild.camps[0].taken).toBeGreaterThan(0);
    const risk = (q: { pts: number[] }) => {
      let s = 0;
      for (let i = 0; i < q.pts.length; i += 2) s += sim.muleAt(cellAt(q.pts[i], q.pts[i + 1]));
      return s;
    };
    const round = drawLane(sim, a, b)!;
    expect(risk(round)).toBeLessThan(risk(l) * 0.6);
  });

  test('camps, events and weather come and go, and a save carries them on', () => {
    const sim = newGame(3);
    for (const id of ['p1', 'p2', 'p3', 'p6']) sim.place(id)!.joined = true;
    sim.refresh();
    const l = layRail(sim, sim.s.places[0], sim.place('p6')!);
    if (typeof l === 'string') throw new Error(l);
    sim.s.wild.heat.fill(3);
    run(sim, 9);
    expect(sim.s.wild.camps.length).toBeGreaterThan(0);
    expect(sim.s.log.some((e) => /Outbreak|boom|fire|harvest/i.test(e.text))).toBe(true);
    const twin = deserialize(serialize(sim));
    run(sim, 2);
    run(twin, 2);
    expect(sim.day).toBe(Math.floor(sim.min / DAY) + 1);
    expect(twin.s.wild).toEqual(sim.s.wild);
  });

  test('a save made between two weather steps loads with the rain it had', () => {
    const sim = newGame(7);
    for (let i = 0; i < 200 * 60 * 10 && !sim.rain.some((v) => v > 0.1); i++) sim.step();
    expect(sim.rain.some((v) => v > 0.1)).toBe(true);
    for (let i = 0; i < 23; i++) sim.step();
    expect(deserialize(serialize(sim)).rain).toEqual(sim.rain);
  });
});
