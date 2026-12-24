import { describe, expect, test } from 'vitest';
import { drawLane, layRail, newGame, run } from '../scripts/botlib';
import { buildTrain } from '../src/sim/rail';
import { baseCrew, capacity, centreCost, extend, farCrew, FIRST, fits, holds, idleWhy, limits, placeCentre, removeCentre, serves, STORE_BLOCK, total } from '../src/sim/centre';
import { addGroup, addStanding, buildAt, sendHaul, setGroup } from '../src/sim/commands';
import type { GoodId } from '../src/sim/goods';
import { deserialize, serialize } from '../src/sim/save';
import type { Sim } from '../src/sim/sim';
import type { Mods } from '../src/sim/types';

/** Opens a centre at the first spot that takes one, partway between two places. */
function centre(sim: Sim, a = 'p0', b = 'p3', mods: Mods = FIRST) {
  const [p, q] = [sim.place(a)!, sim.place(b)!];
  for (let k = 0; k < 400; k++) {
    const f = 0.35 + (k % 7) * 0.05;
    const ang = k * 2.4;
    const s = placeCentre(sim, p.x + (q.x - p.x) * f + Math.cos(ang) * k * 0.06, p.y + (q.y - p.y) * f + Math.sin(ang) * k * 0.06, mods);
    if (typeof s === 'string') continue;
    for (const g of Object.keys(s.need) as GoodId[]) s.got[g] = s.need[g];
    s.state = 'build';
    s.progress = 0.99;
    run(sim, 0.05);
    return sim.place(s.id)!;
  }
  throw new Error('nowhere to put it');
}

describe('distribution centres', () => {
  test('a site opens as a base with the modules that were chosen', () => {
    const sim = newGame(1);
    const mods = { docks: 3, bays: 5, benches: 2, store: 4 };
    const c = centre(sim, 'p0', 'p3', mods);
    expect([c.docks, c.bays, c.benches, capacity(c)]).toEqual([3, 5, 2, 4 * STORE_BLOCK]);
    expect(sim.bases().some((b) => b.id === c.id)).toBe(true);
    expect(sim.chargeAt(c.id)).toBeGreaterThan(0);
    expect(sim.struct(c.id)).toBeUndefined();
    expect(centreCost(mods).cells).toBe(10);
    expect(typeof placeCentre(sim, c.x + 3, c.y, mods)).toBe('string');
  });

  test('it fills from one side, supplies the other, and nothing goes round in circles', () => {
    const sim = newGame(1);
    for (const id of ['p1', 'p2', 'p3']) sim.place(id)!.joined = true;
    sim.refresh();
    const c = centre(sim);
    drawLane(sim, sim.place('p0')!, c);
    const far = drawLane(sim, c, sim.place('p3')!)!;
    const m = (far.pts.length >> 2) * 2;
    expect(buildAt(sim, 'generator', far.pts[m], far.pts[m + 1])).toBe('');
    Object.assign(sim.s.structs.at(-1)!, { state: 'done', progress: 1 });
    sim.refresh();
    for (let i = 0; i < 4; i++) setGroup(sim, [sim.spawnRobot('heavy', 'p0').id], sim.s.groups[0]?.id ?? addGroup(sim).id);
    const g = sim.s.groups[0].id;
    expect(idleWhy(sim, c)).toMatch(/standing order/);
    expect(typeof addStanding(sim, 'p0', c.id, g)).toBe('object');
    expect(typeof addStanding(sim, c.id, 'p3', g)).toBe('object');
    expect(serves(sim, c.id).map((p) => p.id).sort()).toEqual(['p0', 'p3']);
    expect(holds(sim, c).length).toBeGreaterThan(2);
    const before = sim.place('p3')!.received;
    run(sim, 3);
    expect(c.received).toBeGreaterThan(20);
    expect(sim.place('p3')!.received - before).toBeGreaterThan(10);
    expect(total(c.stock)).toBeLessThanOrEqual(capacity(c) * 1.1);
    // Everything that comes in should go out once, not several times.
    const moved = sim.s.standing.reduce((n, o) => n + o.moved, 0);
    run(sim, 4);
    const perDay = (sim.s.standing.reduce((n, o) => n + o.moved, 0) - moved) / 4;
    expect(perDay).toBeLessThan(140);
    const twin = deserialize(serialize(sim));
    run(sim, 1);
    run(twin, 1);
    expect(twin.s.places).toEqual(sim.s.places);
  });

  test('a crew based at a centre takes over the work nearby', () => {
    const sim = newGame(1);
    for (const id of ['p1', 'p2', 'p3']) sim.place(id)!.joined = true;
    sim.refresh();
    const c = centre(sim);
    const g = addGroup(sim).id;
    for (let i = 0; i < 8; i++) setGroup(sim, [sim.spawnRobot('light', 'p0').id], g);
    addStanding(sim, 'p0', c.id, g);
    addStanding(sim, 'p0', 'p1', g);
    expect(farCrew(sim, c)).toBe('');
    addStanding(sim, c.id, 'p2', g);
    addStanding(sim, c.id, 'p3', g);
    expect(farCrew(sim, c)).toMatch(/its 2 orders/);
    const q = baseCrew(sim, c);
    expect(q.home).toBe(c.id);
    expect(farCrew(sim, c)).toBe('');
    expect(sim.s.standing.map((o) => o.group === q.id)).toEqual([false, false, true, true]);
    expect(sim.s.robots.filter((r) => r.group === q.id).length).toBe(4);
    expect(sim.s.robots.filter((r) => r.group === g).length).toBe(4);
  });

  test('a shortage behind two centres is ordered from the far end, and no good can crowd out the rest', () => {
    const sim = newGame(1);
    for (const id of ['p1', 'p2', 'p3', 'p4']) sim.place(id)!.joined = true;
    sim.refresh();
    const a = centre(sim, 'p0', 'p2');
    const b = centre(sim, 'p2', 'p4');
    const g = addGroup(sim).id;
    addStanding(sim, 'p0', a.id, g);
    addStanding(sim, a.id, b.id, g);
    addStanding(sim, b.id, 'p4', g);
    const all = sim.place('p4')!;
    all.stock = { ...all.stock, cells: 999 };
    const calm = sim.want(a.id, 'cells', 'p0');
    all.stock.cells = 0;
    all.size = 5;
    sim.s.tick++;
    expect(sim.want(a.id, 'cells', 'p0')).toBeGreaterThan(calm + 20);
    // Filled to the brim with one thing, it still takes in the others.
    a.stock = { metals: capacity(a) };
    sim.s.tick++;
    expect(sim.want(a.id, 'metals', 'p0')).toBe(0);
    expect(sim.want(a.id, 'cells', 'p0')).toBeGreaterThan(5);
  });

  test('modules are paid for in goods, and bottlenecks are named with a fix', () => {
    const sim = newGame(1);
    const c = centre(sim, 'p0', 'p3', { docks: 2, bays: 2, benches: 0, store: 1 });
    expect(extend(sim, c, 'docks')).toBe('');
    expect(sim.want(c.id, 'metals')).toBeGreaterThanOrEqual(2);
    c.stock = { metals: 2, ceramics: 1 };
    run(sim, 0.2);
    expect(c.docks).toBe(3);
    expect(c.dc!.works).toBeNull();
    expect(limits(sim, c)).toEqual([]);
    for (let i = 0; i < 9; i++) Object.assign(sim.spawnRobot('light', c.id), { battery: 5, state: 'charge', target: 100 });
    run(sim, 0.004);
    const l = limits(sim, c)[0];
    expect(l.mod).toBe('bays');
    expect(l.text).toMatch(/2 charging bays cannot keep up/);
    expect(l.fix).toMatch(/Add \d more/);
    c.stock = { textiles: STORE_BLOCK };
    expect(fits(c, 10)).toBe(false);
    expect(limits(sim, c).some((q) => q.mod === 'store' && /Storage is full/.test(q.text))).toBe(true);
  });

  test('robots with no room to unload wait, and go on once there is some', () => {
    const sim = newGame(1);
    const c = centre(sim, 'p0', 'p1', { docks: 2, bays: 2, benches: 0, store: 1 });
    drawLane(sim, sim.place('p0')!, c);
    c.dc!.hold = ['metals'];
    const r = sim.s.robots[0];
    expect(sendHaul(sim, r.id, 'p0', c.id, [{ good: 'metals', qty: 4 }])).toBe('');
    c.stock = { textiles: STORE_BLOCK * 1.05 };
    run(sim, 0.4);
    expect(r.wait).toMatch(/Waiting for room/);
    c.stock = {};
    run(sim, 0.05);
    expect(c.stock.metals).toBe(4);
    expect(r.cargo).toEqual([]);
  });

  test('track ends at a centre, and trains keep it stocked', () => {
    const sim = newGame(1);
    sim.place('p3')!.joined = true;
    sim.refresh();
    const c = centre(sim, 'p0', 'p6', { docks: 4, bays: 2, benches: 0, store: 4 });
    const l = layRail(sim, sim.place('p0')!, c);
    if (typeof l === 'string') throw new Error(l);
    for (const id of l.depots) {
      const d = sim.struct(id)!;
      d.got = { ...d.need };
      d.state = 'done';
      d.progress = 1;
    }
    sim.refresh();
    addStanding(sim, c.id, 'p3', addGroup(sim).id);
    Object.assign(sim.place('p0')!.stock, { metals: 200, parts: 60, cells: 60, electronics: 60, resins: 200, provisions: 150 });
    expect(buildTrain(sim, l.id, 'p0')).toBe('');
    run(sim, 3);
    expect(c.received).toBeGreaterThan(30);
    expect(removeCentre(sim, c.id)).toMatch(/Take up/);
  });
});
