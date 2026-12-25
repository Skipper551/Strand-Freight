import { describe, expect, it } from 'vitest';
import { alerts } from '../src/sim/alerts';
import { usage } from '../src/sim/economy';
import { laneTrouble } from '../src/sim/explain';
import { BROUGHT, daysLeft, flowOf, verdict } from '../src/sim/flow';
import { newGame } from '../src/sim/sim';
import { sectionOf, spansOf } from '../src/sim/section';
import { addLane } from '../src/sim/commands';

describe('one good across the network', () => {
  it('adds up what connected places make and use', () => {
    const sim = newGame(41);
    for (const p of sim.s.places) p.joined = true;
    const f = flowOf(sim, 'medicine');
    expect(f.makers.length).toBeGreaterThan(0);
    expect(f.users.length).toBeGreaterThan(0);
    expect(f.made).toBeCloseTo(f.makers.reduce((n, m) => n + m.a, 0), 6);
    expect(f.used).toBeCloseTo(f.users.reduce((n, u) => n + usage(u.p, 'medicine') * BROUGHT, 0), 6);
    const have = f.users.reduce((n, u) => n + (u.p.stock.medicine ?? 0), 0);
    expect(f.days).toBeCloseTo(have / f.used, 6);
    // Whoever runs out first is listed first.
    expect(f.users.map((u) => u.days)).toEqual([...f.users.map((u) => u.days)].sort((a, b) => a - b));
  });
  it('leaves out makers that are not connected, and says so', () => {
    const sim = newGame(41);
    const f = flowOf(sim, 'medicine');
    expect(f.makers.every((m) => m.on === m.p.joined)).toBe(true);
    expect(f.made).toBeCloseTo(f.makers.filter((m) => m.on).reduce((n, m) => n + m.a, 0), 6);
    if (!f.makers.some((m) => m.on) && f.users.length) expect(verdict(sim, f).head).toMatch(/Nobody connected makes it/);
  });
  it('raises one signal for a good that runs out everywhere, with a way to look into it', () => {
    const sim = newGame(41);
    for (const p of sim.s.places) p.joined = true;
    const users = flowOf(sim, 'medicine').users.map((u) => u.p);
    for (const p of users) (p.stock.medicine = 0), (p.fill.medicine = 0.3);
    expect(daysLeft(users[0], 'medicine')).toBe(0);
    const about = alerts(sim).filter((a) => /medicine/i.test(a.text));
    expect(about).toHaveLength(1);
    expect(about[0].act).toMatchObject({ do: 'good', good: 'medicine' });
    expect(about[0].refs).toHaveLength(users.length);
  });
});

describe('a route from the side', () => {
  it('covers the whole way and only ever drains the battery between stops', () => {
    const sim = newGame(41);
    const [a, b] = [sim.s.places[0], sim.s.places[1]];
    const at = (p: typeof a) => ({ node: p.id, lane: null, x: p.x, y: p.y });
    const l = addLane(sim, [a, b].map((p) => ({ x: p.x, y: p.y })), at(a), at(b));
    const n = l.pts.length / 2 - 1;
    const s = sectionOf(sim, { type: 'light', spare: false, cover: false }, spansOf(sim, [{ lane: l.id, a: 0, b: n }]), 0.5, 1e6);
    expect(s.km).toBeCloseTo((n * l.step) / 10, 6);
    expect(s.h.length).toBeGreaterThan(10);
    expect(s.bat.every((v, i) => !i || v <= s.bat[i - 1] + 1e-9)).toBe(true);
    // What it draws as blocked is what the lane check calls blocked.
    expect(s.bands.some((q) => q.kind === 'block')).toBe(laneTrouble(sim, l)?.kind === 'block');
  });
});

it('a hub that never has enough still shares with a place behind it, by how much each uses', () => {
  const sim = newGame(1);
  const [a, b] = ['harrow', 'tallow'].map((k) => sim.s.places.find((p) => p.key === k)!);
  b.joined = true;
  a.size = 5;
  a.stock.medicine = 70;
  b.stock.medicine = 0;
  expect(sim.spare(a.id, 'medicine')).toBe(0);
  const q = sim.give(a.id, b.id, 'medicine');
  expect(q).toBeGreaterThanOrEqual(1);
  expect(q).toBeLessThan(45);
  // Once both have as many days left as each other, nothing moves either way.
  a.stock.medicine -= q;
  b.stock.medicine = q;
  expect(sim.give(a.id, b.id, 'medicine')).toBeLessThanOrEqual(1);
  expect(sim.give(b.id, a.id, 'medicine')).toBeLessThanOrEqual(1);
});

describe('why a good is short', () => {
  const net = () => {
    const sim = newGame(41);
    for (const p of sim.s.places) Object.assign(p, { joined: true, trust: 60 }), Object.keys(p.fill).forEach((g) => (p.fill[g as 'metals'] = 1));
    sim.refresh();
    return sim;
  };
  it('says where it lies when one place has plenty and another lives from hand to mouth', () => {
    const sim = net();
    const [salt, sel] = ['saltmarsh', 'selwyn'].map((k) => sim.s.places.find((p) => p.key === k)!);
    for (const p of sim.s.places) p.stock.medicine = usage(p, 'medicine') * 3;
    sel.stock.medicine = usage(sel, 'medicine') * 0.3;
    salt.stock.medicine = 1100;
    const v = verdict(sim, flowOf(sim, 'medicine'));
    expect(v.tone).toBe('warn');
    expect(v.head).toContain(salt.name);
    expect(v.move).toMatchObject({ a: salt.id, b: sel.id });
  });
  it('blames a fire while there is one, and does not advise building', () => {
    const sim = net();
    const f0 = flowOf(sim, 'provisions');
    const p = f0.makers[0].p;
    for (const q of sim.s.places) (q.stock.provisions = usage(q, 'provisions') * 0.6), (q.appetite = (f0.made / f0.used) * 0.9);
    p.effects.push({ kind: 'fire', label: `Workshop fire at ${p.name}`, until: sim.min + 1800, makeMul: 0.35 });
    const f = flowOf(sim, 'provisions');
    expect(f.made).toBeLessThan(f.used * 0.97);
    const v = verdict(sim, f);
    expect(v.head).toMatch(/workshop fire/);
    expect(v.fix).toBeUndefined();
  });
});
