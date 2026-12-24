import { describe, expect, test } from 'vitest';
import { drawLane, newGame, run } from '../scripts/botlib';
import { addGroup, addStanding, setGroup } from '../src/sim/commands';
import { Builder, setBot } from '../src/sim/bot';
import { deserialize, serialize } from '../src/sim/save';

describe('the bot', () => {
  test('it takes over a network someone else built without removing anything', () => {
    const sim = newGame(1);
    const [a, b] = [sim.place('p0')!, sim.place('p1')!];
    const lane = drawLane(sim, a, b)!;
    b.joined = true;
    sim.refresh();
    const g = addGroup(sim, 'Mine').id;
    setGroup(sim, sim.s.robots.map((r) => r.id), g);
    const o = addStanding(sim, a.id, b.id, g);
    if (typeof o === 'string') throw new Error(o);
    setBot(sim, true);
    const bot = new Builder(sim);
    expect(sim.s.bot!.group).toBe(g);
    expect(sim.s.bot!.linked).toEqual(expect.arrayContaining([a.id, b.id]));
    run(sim, 4, () => bot.act());
    expect(sim.lane(lane.id)?.retired).toBe(false);
    expect(sim.s.standing.some((q) => q.id === o.id)).toBe(true);
    expect(sim.s.groups.find((q) => q.id === g)?.name).toBe('Mine');
    expect(sim.s.lanes.length).toBeGreaterThan(1);
    expect(sim.s.bot!.said.length).toBeGreaterThan(2);
    // Handed back, it keeps its memory and leaves its work standing.
    const lanes = sim.s.lanes.length;
    setBot(sim, false);
    run(sim, 0.5);
    expect(sim.s.bot!.on).toBe(false);
    expect(sim.s.lanes.length).toBe(lanes);
  });

  test('an unfinished site of yours does not stop it for good', () => {
    const sim = newGame(1);
    sim.s.structs.push({ id: 'x1', kind: 'shelter', name: 'Shelter X', x: 3, y: 3, state: 'supply', need: { ceramics: 9 }, got: {}, progress: 0, cond: 100, born: 0 });
    setBot(sim, true);
    const bot = new Builder(sim);
    run(sim, 6, () => bot.act());
    expect(sim.s.bot!.linked.length).toBeGreaterThan(2);
  });

  test('a saved game with a bot goes on exactly as it would have', () => {
    const sim = newGame(5);
    setBot(sim, true);
    let bot = new Builder(sim);
    run(sim, 3, () => bot.act());
    const twin = deserialize(serialize(sim));
    bot = new Builder(sim);
    const other = new Builder(twin);
    run(sim, 1.5, () => bot.act());
    run(twin, 1.5, () => other.act());
    expect(twin.s.bot).toEqual(sim.s.bot);
    expect(twin.s.robots).toEqual(sim.s.robots);
  });
});
