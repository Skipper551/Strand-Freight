import { describe, expect, test } from 'vitest';
import { drawLane, newGame, run } from '../scripts/botlib';
import { alerts } from '../src/sim/alerts';
import { addGroup, addStanding } from '../src/sim/commands';
import { backlog, reaches, slack, takeUp } from '../src/sim/crew';
import { deliverTo, economyTick, output, trustTop, usage } from '../src/sim/economy';
import { flowOf, verdict } from '../src/sim/flow';
import { GOOD_IDS, type GoodId, type Stock } from '../src/sim/goods';
import { accept, type AskKind, ASKS, behind, cannotExpand, dropPlan, expand, EXPANSIONS, expansionCost, gainOf, HALL_ROOM, planComing, promised, remedies } from '../src/sim/growth';
import { defOf, isBase, PLACE_DEFS } from '../src/sim/places';
import { deserialize, serialize } from '../src/sim/save';
import type { Sim } from '../src/sim/sim';
import type { Place } from '../src/sim/types';

const all = (seed = 1) => {
  const sim = newGame(seed);
  for (const p of sim.s.places) Object.assign(p, { joined: true, trust: 60 });
  sim.refresh();
  return sim;
};
const at = (sim: Sim, key: string) => sim.s.places.find((p) => p.key === key)!;
/** Puts materials in store, over what people there need. */
const bring = (p: Place, need: Stock) => {
  for (const g of Object.keys(need) as GoodId[]) p.stock[g] = (p.stock[g] ?? 0) + need[g]! + usage(p, g) * 2 + 10;
};
const offer = (sim: Sim, key: string, what: AskKind) => {
  sim.s.asks = [{ id: 'a1', node: at(sim, key).id, what, need: { metals: 20, parts: 10 }, until: sim.min + 2000, days: 4 }];
  return at(sim, key);
};

describe('expansions', () => {
  test('there is one for every good and at every place, and none asks for the good it makes', () => {
    for (const g of GOOD_IDS) expect(EXPANSIONS.some((e) => e.good === g && e.add)).toBe(true);
    for (const d of PLACE_DEFS) expect(EXPANSIONS.some((e) => e.at === d.key)).toBe(true);
    for (const e of EXPANSIONS) {
      expect(e.need[e.good]).toBeUndefined();
      if (e.add) expect(defOf(e.at).makes[e.good]).toBeGreaterThan(0);
    }
  });

  test('takes its materials, then a crew, and then the place makes more', () => {
    const sim = all();
    const p = at(sim, 'tallow');
    const e = EXPANSIONS.find((q) => q.key === 'greenhouse')!;
    const need = expansionCost(p, e);
    const was = output(p, 'provisions');
    const gain = gainOf(p, e);
    expect(expand(sim, p.id, e.key)).toBe('');
    expect(expand(sim, p.id, 'flax')).toMatch(/comes first/);
    // Everything still wants what the plan lacks.
    for (const g of Object.keys(need) as GoodId[]) expect(sim.want(p.id, g)).toBeGreaterThan(0);
    run(sim, 0.1);
    expect(p.plan!.progress).toBe(0);
    bring(p, need);
    run(sim, 0.15);
    expect(p.plan!.progress).toBeGreaterThan(0);
    run(sim, 0.4);
    expect(p.plan).toBeNull();
    expect(p.works).toEqual({ greenhouse: 1 });
    // It grows a little meanwhile, and it may run short of something, so this leaves some room.
    expect(output(p, 'provisions')).toBeGreaterThan(was + gain * 0.5);
    expect(expansionCost(p, e).cells).toBeGreaterThan(need.cells!);
  });

  test('a good of which too little is made has a decision that closes the gap', () => {
    const sim = all();
    const tallow = at(sim, 'tallow');
    // Everyone needs more than on the day they joined.
    for (const p of sim.s.places) (p.appetite = 3), Object.keys(defOf(p.key).uses).forEach((g) => (p.fill[g as GoodId] = 1));
    const f = flowOf(sim, 'provisions');
    const v = verdict(sim, f);
    expect(f.made).toBeLessThan(f.used);
    expect(v.fix!.p).toBe(tallow);
    expect(v.text).toMatch(/Tallow Farm could expand the greenhouses/);
    const before = remedies(sim, 'provisions').length;
    expect(before).toBeGreaterThan(1);
    expand(sim, tallow.id, 'greenhouse');
    expect(verdict(sim, flowOf(sim, 'provisions')).text).toMatch(/Tallow Farm is expanding/);
  });

  test('a place that trusts you too little, or is not connected, does not build', () => {
    const sim = newGame(1);
    expect(cannotExpand(at(sim, 'tallow'))).toMatch(/join/);
    Object.assign(at(sim, 'tallow'), { joined: true, trust: 10 });
    expect(cannotExpand(at(sim, 'tallow'))).toMatch(/trust of 30/);
  });

  test('called off, it puts everything back in store', () => {
    const sim = all();
    const p = at(sim, 'kiln');
    expand(sim, p.id, 'kiln');
    p.stock.metals = 500;
    run(sim, 0.02);
    const got = p.plan!.got.metals!;
    expect(got).toBeGreaterThan(0);
    const had = p.stock.metals!;
    const trust = p.trust;
    dropPlan(sim, p.id);
    expect(p.stock.metals).toBeCloseTo(had + got, 6);
    expect([p.plan, p.trust]).toEqual([null, trust]);
  });
});

describe('promises', () => {
  test('a kept promise changes the region for good', () => {
    for (const [key, what] of [['harrow', 'hall'], ['kiln', 'base'], ['lathe', 'quarter']] as [string, AskKind][]) {
      const sim = all();
      const p = offer(sim, key, what);
      const [cap, size, trust, base] = [sim.fleetCap(), p.size, p.trust, isBase(p)];
      expect(accept(sim, 'a1')).toBe('');
      expect(promised(sim)).toBe(p);
      expect(sim.s.asks).toEqual([]);
      bring(p, p.plan!.need);
      run(sim, 0.5);
      expect(p.plan).toBeNull();
      expect(sim.s.stats.asks).toMatchObject({ done: 1, failed: 0, last: { node: p.id, what, ok: true } });
      expect(p.trust).toBeGreaterThan(trust + 10);
      if (what === 'hall') expect(sim.fleetCap()).toBe(cap + HALL_ROOM);
      if (what === 'quarter') expect(p.size).toBeGreaterThan(size * 1.15);
      if (what === 'base') expect([base, isBase(p), sim.chargeAt(p.id) > 0]).toEqual([false, true, true]);
      expect(ASKS[what].gain(p).length).toBeGreaterThan(10);
    }
  });

  test('a missed one costs trust and people, and the materials stay', () => {
    const sim = all();
    const p = offer(sim, 'kiln', 'quarter');
    accept(sim, 'a1');
    p.plan!.need = { crystals: 90 };
    expect(behind(sim, p)).toBe(false);
    run(sim, 2);
    expect(behind(sim, p)).toBe(true);
    expect(alerts(sim).some((a) => a.key === 'pr' && a.tone === 'warn')).toBe(true);
    const [size, trust] = [p.size, p.trust];
    run(sim, 2.1);
    expect(p.plan).toBeNull();
    expect(sim.s.stats.asks!.failed).toBe(1);
    expect(p.size).toBeLessThan(size * 0.95);
    expect(p.trust).toBeLessThan(trust - 5);
    // They ask again later.
    expect(sim.s.nextAsk).toBeGreaterThan(sim.min);
  });

  test('offers come once four places are connected, from two places at a time', () => {
    const sim = all();
    run(sim, 0.6);
    const a = sim.s.asks!;
    expect(a.length).toBe(2);
    expect(a[0].node).not.toBe(a[1].node);
    expect(a[0].what).not.toBe(a[1].what);
    const few = newGame(1);
    run(few, 1);
    expect(few.s.asks ?? []).toEqual([]);
  });

  test('a save carries plans and offers over', () => {
    const sim = all(5);
    offer(sim, 'harrow', 'hall');
    accept(sim, 'a1');
    expand(sim, at(sim, 'tallow').id, 'flax');
    at(sim, 'tallow').stock.metals = 400;
    run(sim, 0.3);
    const b = deserialize(serialize(sim));
    run(sim, 1);
    run(b, 1);
    expect(serialize(b)).toBe(serialize(sim));
  });
});

test('needs rise a little each day once everyone is connected', () => {
  const sim = all();
  sim.s.milestones.all = sim.min || 1;
  const p = at(sim, 'lathe');
  const was = usage(p, 'provisions') / p.size ** 1.5;
  run(sim, 2);
  expect(usage(p, 'provisions') / p.size ** 1.5 / was).toBeCloseTo(1.2, 1);
});

describe('a group with too little to do', () => {
  const crewed = () => {
    const sim = all();
    const p = at(sim, 'tallow');
    drawLane(sim, sim.s.places[0], p);
    const q = addGroup(sim, 'Crew');
    for (const r of sim.s.robots) r.group = q.id;
    return { sim, p, q };
  };
  test('says that it has no orders, or that they are paused', () => {
    const { sim, p, q } = crewed();
    expect(slack(sim, q)!.why).toMatch(/no standing orders/);
    const o = addStanding(sim, 'p0', p.id, q.id, null, true);
    if (typeof o === 'string') throw new Error(o);
    o.paused = true;
    const l = slack(sim, q)!;
    expect(l.act!.label).toBe('Resume them');
    takeUp(l.act!);
    expect(o.paused).toBe(false);
  });
  test('robots whose lanes do not suit them are named', () => {
    const { sim, p, q } = crewed();
    const o = addStanding(sim, 'p0', at(sim, 'cairn').id, q.id, null, true);
    if (typeof o === 'string') throw new Error(o);
    expect(slack(sim, q)!.why).toMatch(/cannot use its lanes/);
    expect(reaches(sim, 'light', 'p0').n).toBe(1);
    expect(p.joined).toBe(true);
  });
});

describe('a hungry town and a promise', () => {
  test('half of each delivery goes to the works, even when people would eat all of it', () => {
    const sim = all();
    const p = offer(sim, 'cairn', 'watch');
    sim.s.asks![0].need = { provisions: 100 };
    p.stock.provisions = 0;
    accept(sim, 'a1');
    deliverTo(sim, p, [{ good: 'provisions', qty: 20 }], 1, 'x');
    expect(p.plan!.got.provisions).toBe(10);
    expect(p.stock.provisions).toBe(10);
    // It never takes more than it needs.
    p.plan!.got.provisions = 97;
    deliverTo(sim, p, [{ good: 'provisions', qty: 20 }], 1, 'x');
    expect(p.plan!.got.provisions).toBe(100);
    expect(p.stock.provisions).toBe(27);
  });
  test('nothing counts as coming that people will eat first', () => {
    const sim = all();
    const p = offer(sim, 'cairn', 'watch');
    sim.s.asks![0].need = { provisions: 100 };
    p.stock.provisions = 0;
    accept(sim, 'a1');
    p.plan!.got = {};
    const r = sim.s.robots[0];
    r.job = { kind: 'haul', src: sim.s.places[0].id, dst: p.id, items: [], phase: 'toDst', due: 1e9, started: 0 };
    r.cargo = [{ good: 'provisions', qty: 30 }];
    sim.recount();
    expect(sim.due(p.id, 'provisions')).toBe(30);
    expect(planComing(sim, p, 'provisions')).toBe(15);
    p.stock.provisions = 500;
    expect(planComing(sim, p, 'provisions')).toBe(30);
  });
});

describe('what a place thinks of you', () => {
  test('goes down while it goes short, whatever is delivered', () => {
    const sim = all();
    const p = at(sim, 'kiln');
    p.trust = 100;
    for (let i = 0; i < 6 * 24 * 3; i++) {
      for (const g of Object.keys(defOf(p.key).uses) as GoodId[]) p.stock[g] = 0;
      economyTick(sim, 10);
      deliverTo(sim, p, [{ good: 'textiles', qty: 6 }], 1, 'x');
    }
    expect(p.sat).toBeLessThan(0.5);
    expect(trustTop(p)).toBeLessThan(55);
    expect(p.trust).toBeLessThan(90);
  });
  test('a broken promise holds it down for two days', () => {
    const sim = all();
    const p = offer(sim, 'kiln', 'quarter');
    p.sat = 1;
    accept(sim, 'a1');
    dropPlan(sim, p.id);
    expect(trustTop(p)).toBe(85);
    sim.s.tick += 2.1 * 14400;
    economyTick(sim, 10);
    p.sat = 1;
    expect(trustTop(p)).toBe(100);
  });
  test('days without anyone going short are counted, and start again', () => {
    const sim = all();
    sim.s.milestones.all = 1;
    const fill = () => {
      for (const p of sim.s.places) for (const g of Object.keys(defOf(p.key).uses) as GoodId[]) (p.stock[g] = 9000), (p.fill[g] = 1);
    };
    for (let i = 0; i < 144; i++) fill(), economyTick(sim, 10);
    expect(sim.s.stats.run!.days).toBeCloseTo(1, 1);
    const p = at(sim, 'kiln');
    for (const g of Object.keys(defOf(p.key).uses) as GoodId[]) (p.stock[g] = 0), (p.fill[g] = 0.35);
    economyTick(sim, 10);
    expect(sim.s.stats.run!.days).toBe(0);
    expect(sim.s.stats.run!.best).toBeCloseTo(1, 1);
  });
});

test('idle robots are only sent where loads lie waiting', () => {
  const sim = all();
  drawLane(sim, sim.s.places[0], at(sim, 'tallow'), 'light');
  const [a, b] = [addGroup(sim, 'One'), addGroup(sim, 'Two')];
  const [x, y] = [sim.s.places[0].id, at(sim, 'tallow').id];
  while (sim.s.robots.length < 9) sim.spawnRobot('light', x);
  sim.s.robots.forEach((r, i) => (r.group = i < 8 ? a.id : b.id));
  addStanding(sim, x, y, b.id);
  // The one robot of the other group is busy, but both ends are full: there is nothing to go there for.
  sim.s.robots[8].job = { kind: 'move', dst: y, items: [], phase: 'toDst', due: 1e9, started: 0 };
  const uses = (k: string) => Object.keys(defOf(k).uses) as GoodId[];
  for (const k of ['harrow', 'tallow']) for (const g of uses(k)) at(sim, k).stock[g] = 5000;
  expect(backlog(sim, b, sim.s.robots[0])).toBe(0);
  expect(slack(sim, a)!.act).toBeUndefined();
  for (const g of uses('tallow')) at(sim, 'tallow').stock[g] = 0;
  const n = backlog(sim, b, sim.s.robots[0]);
  expect(n).toBeGreaterThan(2);
  const act = slack(sim, a)!.act!;
  expect(act.to).toBe(b);
  expect(act.robots.length).toBeLessThanOrEqual(Math.max(8, n));
});
