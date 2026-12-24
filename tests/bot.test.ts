import { describe, expect, test } from 'vitest';
import { drawLane, newGame, run } from '../scripts/botlib';
import { addGroup, addStanding, setGroup } from '../src/sim/commands';
import { Builder, mind, setBot } from '../src/sim/bot';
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

  test('it announces every place that joins, and is never without something to say', () => {
    const sim = newGame(1);
    setBot(sim, true);
    const bot = new Builder(sim);
    const news: string[] = [];
    const say = bot.say.bind(bot);
    bot.say = (text, why, at) => (news.push(`${text}. ${why}`), say(text, why, at));
    run(sim, 6, () => {
      bot.act();
      expect(mind(sim)).toMatch(/\w.*\.$/);
    });
    const joined = sim.s.places.filter((p) => p.joined && !p.dc && p.id !== 'p0');
    expect(joined.length).toBeGreaterThan(2);
    for (const p of joined) expect(news.filter((t) => t.startsWith(`${p.name} joined the network`))).toHaveLength(1);
    // Every move has a reason.
    expect(news.filter((t) => t.endsWith('. '))).toEqual([]);
    expect(news.join(' ')).not.toMatch(/\b1 (provisions|textiles|metals|resins|ceramics|power cells|machine parts|electronics)\b|\ba 8\./);
  });

  test('it points at the camp that is on the lane it leads around', () => {
    const sim = newGame(1);
    setBot(sim, true);
    const bot = new Builder(sim);
    let seen = 0;
    const say = bot.say.bind(bot);
    bot.say = (text, why, at) => {
      const m = /^Led a lane around the MULEs on (.*)$/.exec(text);
      if (m && at) {
        seen++;
        const near = sim.s.lanes.filter((l) => l.name === m[1]).some((l) => l.pts.some((x, i) => i % 2 === 0 && Math.hypot(x - at.x, l.pts[i + 1] - at.y) < 25));
        expect(near).toBe(true);
      }
      say(text, why, at);
    };
    run(sim, 10, () => bot.act());
    expect(seen).toBeGreaterThan(0);
  });

  test('it adds no robots while many have nothing to do', () => {
    const sim = newGame(1);
    setBot(sim, true);
    const bot = new Builder(sim);
    Object.assign(sim.place('p0')!.stock, { parts: 200, cells: 200, metals: 200, electronics: 200 });
    const r = sim.s.robots[0];
    for (let i = 0; i < 9; i++) sim.s.robots.push({ ...structuredClone(r), id: `x${i}`, name: `X-${i}` });
    sim.s.stats.delivered = 5000;
    const n = sim.s.robots.length;
    (bot as unknown as { robots(): void }).robots();
    expect(sim.s.robots.length + sim.place('p0')!.yard.length).toBe(n);
  });
});
