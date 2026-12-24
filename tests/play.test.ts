import { describe, expect, test } from 'vitest';
import { drawLane, newGame, run } from '../scripts/botlib';
import { addGroup, addLane, addStanding, buildAt, sendHaul, setGroup } from '../src/sim/commands';
import { baseCrew, crewOf, fairCrew, limits, MODS, placeCentre, FIRST, sizeCrew } from '../src/sim/centre';
import { alongs, autoDispatch, planTrip } from '../src/sim/dispatch';
import { findPath } from '../src/sim/graph';
import type { GoodId } from '../src/sim/goods';
import { batteryCap } from '../src/sim/robotTypes';
import { strand } from '../src/sim/robots';
import { sectionOf, spansOf } from '../src/sim/section';
import type { Sim } from '../src/sim/sim';

/** A finished generator beside a lane, some way along it. */
function generator(sim: Sim, pts: number[], f: number, dx = 0, dy = 0) {
  const m = Math.floor((pts.length / 2) * f);
  expect(buildAt(sim, 'generator', pts[2 * m] + dx, pts[2 * m + 1] + dy)).toBe('');
  return sim.s.structs.at(-1)!;
}
const finish = (sim: Sim, s: { state: string; progress: number }) => (Object.assign(s, { state: 'done', progress: 1 }), sim.refresh());

// Things that went wrong in real play.
describe('from the playtests', () => {
  test('a robot that ran flat bringing the parts of a generator charges there once it stands', () => {
    const sim = newGame(3);
    const lane = drawLane(sim, sim.place('p0')!, sim.place('p3')!)!;
    const site = generator(sim, lane.pts, 0.5);
    const r = sim.s.robots[0];
    Object.assign(r, { at: site.id, x: site.x, y: site.y, battery: 2, state: 'idle', job: null });
    strand(sim, r, `Battery too low to leave ${site.name}`);
    run(sim, 0.1);
    expect(r.state).toBe('stranded');
    finish(sim, site);
    run(sim, 0.02);
    expect(r.state).toBe('charge');
    run(sim, 1);
    expect(r.state).not.toBe('stranded');
    expect(sim.place(r.at!)?.joined).toBe(true);
    expect(r.battery).toBeGreaterThan(batteryCap(r) * 0.5);
  });

  test('a generator between two lanes does not let robots jump from one to the other', () => {
    const sim = newGame(1);
    const [a, b] = [sim.place('p0')!, sim.place('p1')!];
    const lane = drawLane(sim, a, b)!;
    // A second lane alongside, a little over 300 m away, that ends nowhere near the first.
    const mid = lane.pts.length >> 2;
    const [x, y] = [lane.pts[2 * mid], lane.pts[2 * mid + 1]];
    const [ux, uy] = [lane.pts[2 * mid + 2] - x, lane.pts[2 * mid + 3] - y];
    const n = Math.hypot(ux, uy);
    const at = (k: number, off: number) => ({ x: x + (ux / n) * k - (uy / n) * off, y: y + (uy / n) * k + (ux / n) * off });
    const other = addLane(sim, [], { ...at(-6, 3), node: null } as never, { ...at(9, 3), node: null } as never);
    const g = generator(sim, lane.pts, 0.5, (-uy / n) * 1.4, (ux / n) * 1.4);
    finish(sim, g);
    const on = [...sim.graph().stops].filter(([, list]) => list.some((q) => q.v === g.id)).map(([id]) => id);
    expect(on).toEqual([lane.id]);
    // Both can charge there, each from its own side.
    expect(sim.graph().stops.get(other.id)!.some((q) => sim.graph().verts.get(q.v)!.charge > 0)).toBe(true);
    for (const [id, v] of sim.graph().verts) {
      if (sim.place(id)) continue;
      const spots = [...sim.graph().stops].flatMap(([l, list]) => list.filter((q) => q.v === id).map((q) => sim.lane(l)!.pts.slice(2 * q.i, 2 * q.i + 2)));
      for (const p of spots) for (const q of spots) expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeLessThan(1.7);
      void v;
    }
  });

  test('the battery line of a trip rises where the robot stops to charge', () => {
    const sim = newGame(3);
    const lane = drawLane(sim, sim.place('p0')!, sim.place('p3')!)!;
    finish(sim, generator(sim, lane.pts, 0.5, 1.2, 1.2));
    const r = sim.s.robots[0];
    const p = findPath(sim, r, { at: 'p0' }, 'p3', batteryCap(r) * 0.62, 1)!;
    expect(p.stops.length).toBeGreaterThan(0);
    const s = sectionOf(sim, r, spansOf(sim, p.legs), 1, batteryCap(r) * 0.62, p.stops);
    expect(s.stops.length).toBe(p.stops.length);
    expect(Math.abs(s.bat.at(-1)! - p.battery / batteryCap(r))).toBeLessThan(0.12);
  });

  test('a robot sent to fetch something can carry goods on the way out', () => {
    const sim = newGame(1);
    const [a, b] = [sim.place('p0')!, sim.place('p1')!];
    drawLane(sim, a, b);
    b.joined = true;
    sim.refresh();
    const good = 'provisions' as GoodId;
    const r = sim.s.robots.find((q) => q.at === a.id)!;
    b.stock[good] = 40;
    const list = alongs(sim, r, b.id);
    expect(list[0]?.dst).toBe(b.id);
    const had = b.received;
    const out = list[0].items.reduce((n, i) => n + i.qty, 0);
    expect(sendHaul(sim, r.id, b.id, a.id, [{ good, qty: 3 }], undefined, list[0])).toBe('');
    // Both loads are spoken for from the start.
    expect(sim.held(b.id, good)).toBeGreaterThanOrEqual(3);
    expect(sim.due(a.id, good)).toBe(3);
    expect(sim.due(b.id, list[0].items[0].good)).toBe(list[0].items[0].qty);
    const before = r.hauled;
    run(sim, 0.4);
    expect(b.received - had).toBeGreaterThan(out * 0.5);
    expect(r.hauled - before).toBe(out + 3);
    expect(r.job).toBeNull();
  });

  test('two stops on one spot of a lane do not send a robot round in circles', () => {
    const sim = newGame(1);
    const lane = drawLane(sim, sim.place('p0')!, sim.place('p3')!)!;
    // Two sites opposite each other, so both have their stop at the same point of the lane but stand far apart.
    const one = generator(sim, lane.pts, 0.4);
    const m = Math.floor((lane.pts.length / 2) * 0.4);
    const [ux, uy] = [lane.pts[2 * m + 2] - lane.pts[2 * m - 2], lane.pts[2 * m + 3] - lane.pts[2 * m - 1]];
    const n = Math.hypot(ux, uy);
    const [x, y] = [lane.pts[2 * m], lane.pts[2 * m + 1]];
    Object.assign(one, { x: x - (uy / n) * 3.2, y: y + (ux / n) * 3.2 });
    sim.s.structs.push({ ...one, id: 'twin', x: x + (uy / n) * 3.2, y: y - (ux / n) * 3.2 });
    sim.refresh();
    const spots = sim.graph().stops.get(lane.id)!;
    expect(spots.find((q) => q.v === 'twin')!.i).toBe(spots.find((q) => q.v === one.id)!.i);
    const r = sim.s.robots[0];
    Object.assign(r, { at: one.id, x: one.x, y: one.y, state: 'idle', job: null });
    r.job = { kind: 'haul', src: undefined, dst: 'twin', items: [], phase: 'toDst', due: 1e12, started: sim.min };
    expect(() => run(sim, 0.2)).not.toThrow();
    expect(r.job).toBeNull();
  });

  test('a standing order that cannot run says which good is missing', () => {
    const sim = newGame(1);
    const [a, b] = [sim.place('p0')!, sim.place('p1')!];
    drawLane(sim, a, b);
    b.joined = true;
    sim.refresh();
    const g = addGroup(sim).id;
    setGroup(sim, sim.s.robots.map((r) => r.id), g);
    const o = addStanding(sim, a.id, b.id, g, 'medicine', false);
    if (typeof o === 'string') throw new Error(o);
    a.stock.medicine = 0;
    b.stock.medicine = 0;
    sim.recount();
    autoDispatch(sim);
    expect(o.note).toBe(`${b.name} is short of medicine. ${a.name} has none`);
  });

  test('a crew at a centre can be sized and sent back, and a full centre is not told to grow', () => {
    const sim = newGame(1);
    for (const id of ['p1', 'p2', 'p3']) sim.place(id)!.joined = true;
    const [p, q] = [sim.place('p0')!, sim.place('p3')!];
    let site: ReturnType<typeof placeCentre> = '';
    for (let k = 0; typeof site === 'string'; k++) site = placeCentre(sim, p.x + (q.x - p.x) * 0.4 + Math.cos(k) * k * 0.1, p.y + (q.y - p.y) * 0.4 + Math.sin(k) * k * 0.1, FIRST);
    Object.assign(site, { got: { ...site.need }, state: 'build', progress: 0.99 });
    run(sim, 0.05);
    const c = sim.place(site.id)!;
    const g = addGroup(sim).id;
    for (let i = 0; i < 30; i++) setGroup(sim, [sim.spawnRobot('light', 'p0').id], g);
    for (const id of ['p0', 'p2', 'p3']) addStanding(sim, id, c.id, g);
    const n = fairCrew(sim, c);
    expect(n).toBeLessThan(8);
    const crew = baseCrew(sim, c, n);
    const size = () => sim.s.robots.filter((r) => r.group === crew.id).length;
    expect(size()).toBe(n);
    sizeCrew(sim, c, n + 3);
    expect(size()).toBe(n + 3);
    sizeCrew(sim, c, 0);
    expect(crewOf(sim, c)).toBeNull();
    expect(sim.s.standing.every((o) => o.group === g)).toBe(true);
    expect(sim.s.robots.filter((r) => r.group === g).length).toBe(30);
    c.dc!.store = MODS.store.max;
    c.stock = { metals: 9999 };
    expect(limits(sim, c).find((l) => l.mod === 'store')).toMatchObject({ full: true, fix: expect.stringMatching(/second centre/) });
  });

  test('a robot may set off for a generator it completes, and waits there until it can charge', () => {
    const sim = newGame(3);
    const [a, b] = [sim.place('p0')!, sim.place('p3')!];
    const lane = drawLane(sim, a, b)!;
    const site = generator(sim, lane.pts, 0.72);
    // Others brought most of it already.
    for (const g of Object.keys(site.need) as GoodId[]) site.got[g] = site.need[g]! - 1;
    site.got.resins = site.need.resins!;
    const items: { good: GoodId; qty: number }[] = [{ good: 'metals', qty: 1 }, { good: 'cells', qty: 1 }];
    for (const i of items) a.stock[i.good] = 200;
    sim.refresh();
    const r = sim.s.robots.find((q) => q.at === a.id)!;
    const cost = batteryCap(r) - planTrip(sim, r, a.id, site.id, items).toDst!.battery;
    // Enough to get there, and far from enough to get back.
    r.battery = cost + batteryCap(r) * 0.1;
    const part = planTrip(sim, r, a.id, site.id, items.slice(0, 1));
    expect(part.ok).toBe(false);
    expect(part.why).toMatch(/wait there for the rest/);
    const plan = planTrip(sim, r, a.id, site.id, items);
    expect(plan).toMatchObject({ ok: true, why: '', note: expect.stringMatching(/until the generator runs/) });
    expect(sendHaul(sim, r.id, a.id, site.id, items)).toBe('');
    let stuck = false;
    let waited = false;
    for (let i = 0; i < 100 && (site.state !== 'done' || r.at === site.id || r.job); i++) {
      run(sim, 0.01);
      stuck ||= r.state === 'stranded';
      waited ||= /Waiting for .* to run/.test(r.wait);
    }
    expect(site.state).toBe('done');
    expect(stuck).toBe(false);
    expect(waited).toBe(true);
    run(sim, 0.5);
    expect(sim.place(r.at!)?.joined).toBe(true);
  });

  test('the side view of a trip follows the robot from where it stands, by way of the load', () => {
    const sim = newGame(3);
    const [a, b] = [sim.place('p0')!, sim.place('p3')!];
    drawLane(sim, a, b);
    b.joined = true;
    sim.refresh();
    const r = sim.s.robots[0];
    Object.assign(r, { at: b.id, x: b.x, y: b.y });
    const plan = planTrip(sim, r, a.id, b.id, [{ good: 'metals', qty: 2 }]);
    const cut = sectionOf(sim, r, [...spansOf(sim, plan.toSrc!.legs, 0), ...spansOf(sim, plan.toDst!.legs, 0.5, a.name)], 0.5, r.battery, [...plan.toSrc!.stops, ...plan.toDst!.stops]);
    expect(cut.calls).toHaveLength(1);
    expect(cut.calls[0]).toMatchObject({ name: a.name, at: expect.closeTo(0.5, 1) });
    expect(cut.bat[0]).toBeCloseTo(r.battery / batteryCap(r), 1);
    // It charges at the base it loads at, so the line steps up there.
    const m = Math.round(cut.bat.length / 2);
    expect(Math.max(...cut.bat.slice(m - 2, m + 4))).toBeGreaterThan(cut.bat[m - 5]);
  });
});
