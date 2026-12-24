import { deliverTo, loseCargo } from './economy';
import { cellInfo, findPath, GEN_RATE, spanCost, toCharger, type PathResult, type Start } from './graph';
import { GOODS, kgOf } from './goods';
import { stepCost } from './move';
import { batteryCap, payload, ROBOTS } from './robotTypes';
import { TICKS_PER_MIN } from './const';
import { fits, noteTrip } from './centre';
import { isBase } from './places';
import type { Sim } from './sim';
import { cellAt, Ground } from './terrain';
import type { Job, Leg, Robot } from './types';
import { covered } from './build';
import { cautionName, cautionOf } from './dispatch';
import { ambush, heatAt, soak, wantsShelter } from './wild';
import { whyNoRoute } from './explain';

const DT = 1 / TICKS_PER_MIN;

export const loadOf = (r: Robot) => Math.min(1.2, kgOf(r.cargo) / payload(r));
/** Parked and free to take work. */
export const isFree = (r: Robot) => !!r.at && !r.job && (r.state === 'idle' || r.state === 'charge');

/** Looks for a route and sets off. Returns false when there is none. */
export function setCourse(sim: Sim, r: Robot, goal: string, load: number, reserve = 0, strict = false): boolean {
  if (r.at === goal) {
    r.legs = [];
    return true;
  }
  let start: Start | null = r.at ? { at: r.at } : null;
  if (!r.at) {
    const leg = r.legs[0];
    if (!leg) return false;
    const lane = sim.lane(leg.lane);
    if (!lane) return false;
    if (lane.retired && !hop(sim, r)) return false;
    const l2 = sim.lane(r.legs[0].lane)!;
    start = { lane: l2.id, s: r.s * l2.step };
  }
  const opts = { caution: cautionOf(sim, r), reserve };
  let p = findPath(sim, r, start!, goal, r.battery, load, opts);
  if (!p && reserve && !strict) p = findPath(sim, r, start!, goal, r.battery, load, { ...opts, reserve: 0 });
  if (!p) return false;
  follow(sim, r, p, goal);
  return true;
}

/** Turns a planned path into the robot's legs, splitting at charging stops. */
function follow(sim: Sim, r: Robot, p: PathResult, goal: string) {
  const cap = batteryCap(r);
  r.legs = p.legs.map((l) => ({ ...l }));
  r.stops = p.stops.map((s) => s.v);
  r.target = 0;
  if (!r.legs.length && !r.stops.length) {
    // Two stops on one spot of a lane: it is there already. Without this it would arrive at the wrong one for ever.
    const j = r.job;
    Object.assign(r, { at: goal, state: 'idle', waitSince: sim.min });
    if (j && goal === (j.phase === 'toSrc' ? j.src : j.dst)) arrive(sim, r);
    return;
  }
  if (r.at && r.stops[0] === r.at) {
    r.stops.shift();
    if (r.battery < cap * 0.95) {
      r.state = 'charge';
      r.target = cap * 0.95;
      return;
    }
  }
  depart(sim, r);
}

function depart(sim: Sim, r: Robot) {
  if (!r.legs.length) return arrive(sim, r);
  r.at = null;
  r.state = 'move';
  r.wait = '';
  r.s = r.legs[0].a;
  sense(sim, r);
  if (r.state === 'move') chargeCheck(sim, r);
}

/** Moves a robot from a removed lane to a live one beside it. */
export function hop(sim: Sim, r: Robot): boolean {
  let best: { lane: string; i: number } | null = null;
  let bd = 3;
  for (const l of sim.s.lanes) {
    if (l.retired) continue;
    for (let i = 0; i < l.pts.length / 2; i++) {
      const d = Math.hypot(l.pts[2 * i] - r.x, l.pts[2 * i + 1] - r.y);
      if (d < bd) {
        bd = d;
        best = { lane: l.id, i };
      }
    }
  }
  if (!best) return false;
  r.legs = [{ lane: best.lane, a: best.i, b: best.i }];
  r.s = best.i;
  return true;
}

/** Reads the ground ahead: speed, battery use, wear and the chance of a fall. */
function sense(sim: Sim, r: Robot) {
  const leg = r.legs[0];
  const lane = sim.lane(leg.lane);
  if (!lane) {
    strand(sim, r, 'The route it was on is gone');
    return;
  }
  const geo = sim.geo(lane);
  const dir = leg.b >= leg.a ? 1 : -1;
  const i = Math.min(geo.n - 1, Math.max(0, Math.round(r.s)));
  const gi = Math.min(geo.n - 1, Math.max(0, dir > 0 ? i : i - 1));
  const cell = geo.cell[i];
  const load = loadOf(r);
  const c = cellInfo(sim, cell, geo.grade[gi] * dir);
  const paved = c.road > 0;
  const deep = c.ground === Ground.Deep && !c.bridge;
  const st = stepCost(r.type, c, load, r.cond);
  // A robot that finds itself on ground it cannot cross crawls off it instead of freezing.
  r.v = st.v > 0 ? st.v : 0.15;
  r.drain = st.v > 0 ? st.drain : ROBOTS[r.type].drain * 2;
  const fall = st.v > 0 ? st.fall : 0.01;
  if (!paved) {
    const t = sim.trail;
    t[cell] = Math.min(1, t[cell] + (r.type === 'heavy' ? 0.014 : 0.009));
    for (const j of [cell - 1, cell + 1, cell - 480, cell + 480])
      if (j >= 0 && j < t.length) t[j] = Math.min(0.75, t[j] + 0.0025);
  }
  r.cond = Math.max(0, r.cond - (paved ? 0.004 : 0.011) * (deep ? 4 : 1) * (1 + 0.4 * load));
  r.odo += lane.step;
  if (r.cargo.length) {
    sim.s.wild.heat[heatAt(r.x, r.y)] += lane.step * 0.1;
    if (ambush(sim, r, cell, lane.step)) {
      r.state = 'down';
      r.timer = sim.rng.range(6, 12);
      if (!r.cargo.length) r.job = r.job?.next ?? null;
      sim.recount();
      return;
    }
  }
  if (sim.rng.chance(fall * lane.step)) tumble(sim, r, deep);
  else if (r.cond < 25 && sim.rng.chance(0.0025 * (1 - r.cond / 25))) strand(sim, r, 'Broke down from wear');
}

function tumble(sim: Sim, r: Robot, deep: boolean) {
  const load = loadOf(r);
  sim.s.stats.falls++;
  r.state = 'down';
  r.timer = sim.rng.range(5, 14);
  r.cond = Math.max(4, r.cond - sim.rng.range(2, 8) * (1 + 0.5 * load));
  if (r.cargo.length) {
    const frag = r.cargo.reduce((s, i) => s + GOODS[i.good].fragile * i.qty, 0) / r.cargo.reduce((s, i) => s + i.qty, 0);
    const hurt = sim.rng.range(0.05, 0.3) * (0.25 + 0.75 * frag) * (deep ? 1.4 : 1);
    r.quality = Math.max(0, r.quality - hurt);
    if (hurt > 0.14)
      sim.log('warn', `${r.name} fell ${deep ? 'in deep water' : 'on rough ground'}. Cargo at ${Math.round(r.quality * 100)}%`, { ref: r.id });
  }
}

export function strand(sim: Sim, r: Robot, why: string) {
  if (r.state === 'stranded') return;
  r.state = 'stranded';
  r.wait = why;
  r.waitSince = sim.min;
  r.v = 0;
  sim.log('bad', `${r.name} is stranded. ${why}`, { ref: r.id });
}

export function stepRobot(sim: Sim, r: Robot) {
  r.px = r.x;
  r.py = r.y;
  switch (r.state) {
    case 'move': {
      const leg = r.legs[0];
      const lane = leg && sim.lane(leg.lane);
      if (!leg || !lane) {
        strand(sim, r, 'The route it was on is gone');
        return;
      }
      const dir = leg.b >= leg.a ? 1 : -1;
      const before = Math.round(r.s);
      const d = r.v * DT;
      r.s += (dir * d) / lane.step;
      r.battery -= r.drain * d;
      const done = dir > 0 ? r.s >= leg.b : r.s <= leg.b;
      if (done) r.s = leg.b;
      locate(sim, r);
      if (r.battery < batteryCap(r) * 0.04 && sim.power[cellAt(r.x, r.y)] && chargerOf(sim, r)) {
        r.state = 'charge';
        r.target = batteryCap(r) * 0.95;
        r.waitSince = sim.min;
        return;
      }
      if (r.battery <= 0) {
        r.battery = 0;
        strand(sim, r, 'Battery is empty');
        return;
      }
      if (done) {
        r.lastLeg = r.legs.shift();
        if (!r.legs.length) return arrive(sim, r);
        r.s = r.legs[0].a;
        sense(sim, r);
        // A planned stop can fall right where two lanes meet.
        if (r.state === 'move') chargeCheck(sim, r);
      } else if (Math.round(r.s) !== before) {
        sense(sim, r);
        if (r.state === 'move') chargeCheck(sim, r);
      }
      return;
    }
    case 'load':
    case 'unload':
    case 'down':
      if (r.timer > 0) {
        r.timer -= DT;
        if (r.timer <= 0) finishTimer(sim, r);
      }
      return;
  }
}

function locate(sim: Sim, r: Robot) {
  const leg = r.legs[0];
  const lane = sim.lane(leg.lane)!;
  const n = lane.pts.length / 2;
  const i = Math.min(n - 1, Math.max(0, Math.floor(r.s)));
  const j = Math.min(n - 1, i + 1);
  const f = r.s - i;
  const x = lane.pts[2 * i] + (lane.pts[2 * j] - lane.pts[2 * i]) * f;
  const y = lane.pts[2 * i + 1] + (lane.pts[2 * j + 1] - lane.pts[2 * i + 1]) * f;
  if (Math.abs(x - r.x) + Math.abs(y - r.y) > 1e-4) r.heading = Math.atan2(y - r.y, x - r.x);
  r.x = x;
  r.y = y;
}

/** Pulls in at a planned charging stop, or at any charger when nearly flat. */
function chargeCheck(sim: Sim, r: Robot) {
  const leg = r.legs[0];
  const stops = sim.graph().stops.get(leg.lane);
  if (!stops) return;
  const i = Math.round(r.s);
  const cap = batteryCap(r);
  for (const a of stops) {
    if (Math.abs(a.i - i) > 0.6) continue;
    const v = sim.graph().verts.get(a.v)!;
    const roof = r.cargo.length || !r.job ? sim.struct(a.v) : null;
    if (roof?.kind === 'shelter' && roof.state === 'done' && roof.cond > 10 && wantsShelter(sim, r, r.x, r.y, cautionName(sim, r))) {
      r.state = 'shelter';
      r.wait = '';
      r.waitSince = sim.min;
      return;
    }
    if (v.charge <= 0) continue;
    // Topping up early somewhere else can leave earlier stops behind, so look through all of them.
    const k = r.stops.indexOf(a.v);
    const planned = k >= 0;
    if (planned) r.stops.splice(0, k + 1);
    if (planned || r.battery < cap * 0.3) {
      if (r.battery > cap * 0.9) continue;
      r.state = 'charge';
      r.target = cap * 0.95;
      r.wait = '';
      return;
    }
  }
}

/** Generator or base a robot on a lane is charging from. */
export function chargerOf(sim: Sim, r: Robot): { id: string; slots: number; rate: number } | null {
  if (r.at) {
    const p = sim.place(r.at);
    if (p && isBase(p)) return { id: p.id, slots: p.bays, rate: 3.4 };
    if (!sim.chargeAt(r.at)) return null;
  }
  let best: { id: string; slots: number; rate: number } | null = null;
  let bd = 9.5;
  for (const p of sim.bases()) {
    const d = Math.hypot(p.x - r.x, p.y - r.y);
    if (d < 6) return { id: p.id, slots: p.bays, rate: 3.4 };
  }
  for (const g of sim.s.structs) {
    if (g.kind !== 'generator' || g.state !== 'done' || g.cond <= 10) continue;
    const d = Math.hypot(g.x - r.x, g.y - r.y);
    if (d < bd) {
      bd = d;
      best = { id: g.id, slots: 4, rate: GEN_RATE };
    }
  }
  return best;
}

/** Once a minute: docks, charging bays and benches hand out their slots in order of arrival. */
export function minuteRobots(sim: Sim) {
  const now = sim.min;
  const dock = new Map<string, number>();
  const plug = new Map<string, number>();
  const bench = new Map<string, number>();
  const inc = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const queue: Robot[] = [];
  for (const r of sim.s.robots) {
    soak(sim, r);
    if (r.state === 'shelter') {
      if (now - r.waitSince > 360 || !wantsShelter(sim, r, r.x, r.y, cautionName(sim, r))) {
        r.state = 'move';
        r.waitSince = now;
        if (r.legs.length) sense(sim, r);
        else if (!resume(sim, r) && !r.legs.length) sendHome(sim, r);
      }
      continue;
    }
    if (r.state === 'stranded') {
      // Out of power, and a charger has opened within reach since: that is all it needed.
      if (/attery/.test(r.wait) && chargerOf(sim, r)) {
        sim.log('good', `${r.name} is charging at ${sim.nameOf(chargerOf(sim, r)!.id)} and carries on by itself`, { ref: r.id });
        Object.assign(r, { state: 'charge', wait: '', waitSince: now, target: batteryCap(r) * 0.95, rescuer: undefined });
        queue.push(r);
        continue;
      }
      if (now - r.waitSince > 2160) liftHome(sim, r);
      continue;
    }
    if ((r.state === 'load' || r.state === 'unload') && r.at) {
      if (r.timer > 0) inc(dock, r.at);
      else queue.push(r);
    } else if (r.state === 'charge' || r.state === 'repair') queue.push(r);
    else if (r.state === 'idle') queue.push(r);
  }
  queue.sort((a, b) => a.waitSince - b.waitSince);
  for (const r of queue) {
    if (r.state === 'load' || r.state === 'unload') {
      const n = sim.node(r.at!);
      if (!n) {
        finishTimer(sim, r);
        continue;
      }
      const to = r.state === 'unload' ? sim.place(r.at!) : null;
      if (to && !fits(to, r.cargo.reduce((k, i) => k + i.qty, 0))) {
        r.wait = `Waiting for room in storage at ${n.name}`;
        continue;
      }
      if ((dock.get(r.at!) ?? 0) < n.docks) {
        inc(dock, r.at!);
        r.wait = '';
        r.timer = 4 + kgOf(r.state === 'load' ? r.job!.items : r.cargo) / 28;
      } else r.wait = `Waiting for a loading dock at ${n.name}`;
    } else if (r.state === 'charge') {
      const c = chargerOf(sim, r);
      const cap = batteryCap(r);
      if (!c) {
        r.state = r.legs.length ? 'move' : 'idle';
        if (r.legs.length && r.at) depart(sim, r);
        continue;
      }
      if ((plug.get(c.id) ?? 0) < c.slots) {
        inc(plug, c.id);
        r.wait = '';
        r.battery = Math.min(cap, r.battery + c.rate);
        if (r.battery >= Math.min(r.target || cap, cap) - 0.01) {
          if (r.legs.length) {
            if (r.at) depart(sim, r);
            else {
              r.state = 'move';
              sense(sim, r);
            }
          } else r.state = 'idle';
          r.waitSince = now;
        }
      } else r.wait = `Waiting for a charging bay at ${sim.nameOf(c.id)}`;
    } else if (r.state === 'repair') {
      const p = sim.place(r.at!);
      if (!p || !p.benches) {
        r.state = 'idle';
        continue;
      }
      if ((bench.get(p.id) ?? 0) < p.benches) {
        inc(bench, p.id);
        const parts = (p.stock.parts ?? 0) > 0.02;
        r.wait = parts ? '' : 'No machine parts in stock, so repairs are slow';
        if (parts) p.stock.parts = Math.max(0, p.stock.parts! - 0.018);
        r.cond = Math.min(100, r.cond + (parts ? 0.8 : 0.3));
        if (r.cond >= 99.5) {
          r.state = 'idle';
          r.waitSince = now;
        }
      } else r.wait = `Waiting for a repair bench at ${p.name}`;
    } else if (r.state === 'idle') idle(sim, r, now);
  }
  const wait = new Map<string, number>();
  for (const r of queue) if (r.at && r.wait.startsWith('Waiting for a ')) inc(wait, r.at + r.wait[14]);
  for (const p of sim.s.places) {
    if (!p.joined) continue;
    const f = (p.flow ??= { docks: { busy: 0, queue: 0 }, bays: { busy: 0, queue: 0 }, benches: { busy: 0, queue: 0 } });
    for (const [k, used, c] of [['docks', dock, 'l'], ['bays', plug, 'c'], ['benches', bench, 'r']] as const) {
      f[k].busy += ((p[k] ? (used.get(p.id) ?? 0) / p[k] : 0) - f[k].busy) / 720;
      f[k].queue += ((wait.get(p.id + c) ?? 0) - f[k].queue) / 720;
    }
  }
}

function idle(sim: Sim, r: Robot, now: number) {
  if (!r.at || !sim.graph().verts.has(r.at)) {
    // The site it stood at was removed. Step onto the closest lane.
    if (hop(sim, r)) {
      r.at = null;
      if (!sendHome(sim, r)) strand(sim, r, 'No open route from here');
    } else strand(sim, r, 'No lane leads here any more');
    return;
  }
  if (r.job && r.battery < batteryCap(r) * 0.9 && sim.bases().some((b) => b.id === r.at)) {
    r.state = 'charge';
    r.target = batteryCap(r);
    r.waitSince = now;
    return;
  }
  if (r.job) {
    // It has work but had no way through. Try again every few minutes.
    if (now - r.waitSince >= 8) {
      r.waitSince = now;
      resume(sim, r);
    }
    return;
  }
  const p = r.at ? sim.place(r.at) : null;
  if (p && isBase(p)) {
    if (r.cond < 70 && p.benches) {
      r.state = 'repair';
      r.waitSince = now;
    } else if (r.battery < batteryCap(r) * 0.96) {
      r.state = 'charge';
      r.target = batteryCap(r);
      r.waitSince = now;
    } else r.wait = '';
    return;
  }
  // Out at a site with nothing left to do there: top up if it can, then head for a base before long.
  if (sim.chargeAt(r.at) > 0 && r.battery < batteryCap(r) * 0.9) {
    r.state = 'charge';
    r.target = batteryCap(r) * 0.95;
    r.waitSince = now;
  } else if (now - r.waitSince >= 20) {
    r.waitSince = now;
    sendHome(sim, r);
  }
}

/** Continues a job from wherever the robot is. */
export function resume(sim: Sim, r: Robot): boolean {
  const j = r.job;
  if (!j) return false;
  const goal = j.phase === 'toSrc' ? j.src! : j.dst;
  if (!sim.node(goal) && j.kind !== 'rescue') {
    cancelJob(sim, r, 'Its destination is gone');
    return false;
  }
  if (j.kind === 'rescue') return true;
  const reserve = j.phase === 'toDst' && j.kind === 'haul' ? toCharger(sim, r, goal) * 1.12 : 0;
  const load = j.phase === 'toSrc' ? 0 : loadOf(r);
  // Arriving with too little left to reach a charger means stranding there, so top up at a base first.
  const base = nearestBase(sim, r).id;
  const low = r.battery < batteryCap(r) * 0.9 && r.at !== base;
  if (reserve && reserve < Infinity && low) {
    if (setCourse(sim, r, goal, load, reserve, true)) return true;
    if (setCourse(sim, r, base, load, 0)) return true;
  }
  const ok = setCourse(sim, r, goal, load, reserve === Infinity ? 0 : reserve);
  if (!ok) {
    // Short of charge for the whole trip: go by a base first and pick the job up again from there.
    if (low && setCourse(sim, r, base, loadOf(r), 0)) return true;
    // Standing beside a generator that is being built, or has its last parts on the way, is not trouble, only a wait. It tries again every few minutes.
    const st = r.at ? sim.struct(r.at) : null;
    if (st?.kind === 'generator' && (st.state === 'build' || (st.state === 'supply' && covered(sim, st)))) {
      r.state = 'idle';
      r.wait = `Waiting for ${st.name} to run, then it charges there`;
      return true;
    }
    if (r.at && !sim.chargeAt(r.at) && findPath(sim, r, { at: r.at }, goal, 1e6, loadOf(r), { ignoreBattery: true })) {
      strand(sim, r, `Battery too low to leave ${sim.nameOf(r.at)}`);
    } else if (r.at) {
      r.state = 'idle';
      r.wait = whyNoRoute(sim, r, r.at, goal);
    } else if (r.state === 'move' && r.legs.length) {
      // Keep going to the end of this stretch and look again there.
      return false;
    } else strand(sim, r, `No open route to ${sim.nameOf(goal)}`);
    return false;
  }
  if (r.job && r.at === goal && !r.legs.length && r.state !== 'charge' && r.state !== 'load' && r.state !== 'unload') arrive(sim, r);
  return true;
}

export function giveJob(sim: Sim, r: Robot, job: Job): boolean {
  r.job = job;
  r.waitSince = sim.min;
  if (r.state === 'charge' || r.state === 'repair') r.state = 'idle';
  const ok = resume(sim, r);
  if (!ok) {
    r.job = null;
    r.legs = [];
    r.state = 'idle';
    r.wait = '';
  }
  return ok;
}

export function cancelJob(sim: Sim, r: Robot, _why = '') {
  const j = r.job;
  r.job = null;
  if (j && r.cargo.length) {
    // Bring the goods back to a base instead of dropping them.
    const b = nearestBase(sim, r);
    r.job = { kind: 'haul', dst: b.id, src: undefined, items: [], phase: 'toDst', due: 1e12, started: sim.min };
    if (!resume(sim, r) && !r.at) return;
  } else if (!r.at) sendHome(sim, r);
  else r.state = 'idle';
}

export function nearestBase(sim: Sim, r: { x: number; y: number }) {
  return sim.bases().reduce((a, b) => (Math.hypot(b.x - r.x, b.y - r.y) < Math.hypot(a.x - r.x, a.y - r.y) ? b : a));
}

/** Sends a worn robot from a base without benches to one that has them. */
export function sendRepair(sim: Sim, r: Robot): boolean {
  const to = sim.bases().filter((b) => b.benches && b.id !== r.at).sort((a, b) => Math.hypot(a.x - r.x, a.y - r.y) - Math.hypot(b.x - r.x, b.y - r.y))[0];
  return !!to && giveJob(sim, r, { kind: 'move', dst: to.id, items: [], phase: 'toDst', due: 1e12, started: sim.min });
}

export function sendHome(sim: Sim, r: Robot): boolean {
  const g = r.group ? sim.s.groups.find((q) => q.id === r.group) : null;
  const home = g?.home && sim.node(g.home) ? g.home : nearestBase(sim, r).id;
  if (r.at === home) return true;
  const job: Job = { kind: 'move', dst: home, items: [], phase: 'toDst', due: 1e12, started: sim.min };
  if (giveJob(sim, r, job)) return true;
  const near = nearestBase(sim, r).id;
  if (near !== home && r.at !== near && giveJob(sim, r, { ...job, dst: near })) return true;
  if (r.at && !sim.chargeAt(r.at) && findPath(sim, r, { at: r.at }, near, 1e6, 0, { ignoreBattery: true }))
    strand(sim, r, `Battery too low to leave ${sim.nameOf(r.at)}`);
  return false;
}

/** Sends a robot out to a stranded one with a spare charge and a patch kit. */
export function startRescue(sim: Sim, r: Robot, t: Robot): boolean {
  if (!r.at || t.state !== 'stranded') return false;
  const cap = batteryCap(r);
  const give = cap * 0.2;
  let legs: Leg[] | null = null;
  let stops: string[] = [];
  if (t.at) {
    if (t.at !== r.at) {
      const p = findPath(sim, r, { at: r.at }, t.at, r.battery, 0, { reserve: give + toCharger(sim, r, t.at) * 1.1 });
      if (!p) return false;
      legs = p.legs;
      stops = p.stops.map((s) => s.v);
    } else legs = [];
  } else {
    if (t.legs[0] && sim.lane(t.legs[0].lane)?.retired) hop(sim, t);
    const id = t.legs[0]?.lane;
    const at = id ? sim.graph().stops.get(id) : null;
    if (!id || !at) return false;
    let bt = Infinity;
    const here = Math.round(t.s);
    const sides = [[...at].reverse().find((a) => a.i <= t.s), at.find((a) => a.i >= t.s)];
    for (const a of sides) {
      if (!a) continue;
      const c = spanCost(sim, id, a.i, here, r.type, 0);
      if (c.block) continue;
      const reserve = give + c.d * 2.2 + toCharger(sim, r, a.v) * 1.1;
      const p = a.v === r.at ? null : findPath(sim, r, { at: r.at }, a.v, r.battery, 0, { reserve });
      if (a.v !== r.at && !p) continue;
      if (!p && r.battery < reserve) continue;
      const time = (p?.t ?? 0) + c.t;
      if (time < bt) {
        bt = time;
        legs = [...(p?.legs ?? []), { lane: id, a: a.i, b: t.s }];
        stops = p?.stops.map((s) => s.v) ?? [];
      }
    }
  }
  if (!legs) return false;
  r.job = { kind: 'rescue', dst: t.id, items: [], phase: 'toDst', due: 1e12, started: sim.min };
  t.rescuer = r.id;
  r.legs = legs;
  r.stops = stops;
  if (r.stops[0] === r.at) {
    r.stops.shift();
    r.state = 'charge';
    r.target = cap * 0.95;
    r.waitSince = sim.min;
    return true;
  }
  depart(sim, r);
  return true;
}

function finishRescue(sim: Sim, r: Robot) {
  const t = sim.robot(r.job!.dst);
  r.job = null;
  if (t && t.state === 'stranded' && Math.hypot(t.x - r.x, t.y - r.y) < 6) {
    const cap = batteryCap(t);
    r.battery -= batteryCap(r) * 0.2;
    t.battery = Math.max(t.battery, cap * 0.45);
    t.cond = Math.max(t.cond, 38);
    t.rescuer = undefined;
    t.wait = '';
    sim.log('good', `${r.name} got ${t.name} going again`, { ref: t.id });
    revive(sim, t);
  }
  if (!sendHome(sim, r) && !r.at) strand(sim, r, 'Not enough battery left to get back to a base');
}

/** Puts a recovered robot back to work from where it stands. */
function revive(sim: Sim, t: Robot) {
  t.state = t.at ? 'idle' : 'move';
  t.waitSince = sim.min;
  if (t.job && t.job.kind !== 'rescue') {
    if (!resume(sim, t) && (t.state as string) !== 'stranded' && !t.legs.length) cancelJob(sim, t);
  } else {
    t.job = null;
    sendHome(sim, t);
  }
  if (t.state === 'move' && t.legs.length) sense(sim, t);
}

/** After a day and a half alone, a Bridges crew lifts the robot home. Its cargo is written off. */
function liftHome(sim: Sim, r: Robot) {
  const b = nearestBase(sim, r);
  if (r.job?.kind === 'haul') loseCargo(sim, r.job.dst, r.cargo, 'abandoned');
  sim.log('warn', `A recovery crew carried ${r.name} back to ${b.name}${r.cargo.length ? '. Its cargo was lost' : ''}`, { ref: r.id });
  Object.assign(r, { at: b.id, x: b.x, y: b.y, legs: [], stops: [], job: null, cargo: [], quality: 1, state: 'idle', wait: '', rescuer: undefined });
  r.cond = Math.min(r.cond, 30);
}

function arrive(sim: Sim, r: Robot) {
  const j = r.job;
  if (j?.kind === 'rescue') {
    r.legs = r.legs.length ? r.legs : r.lastLeg ? [{ ...r.lastLeg, a: r.lastLeg.b }] : [];
    finishRescue(sim, r);
    return;
  }
  r.legs = [];
  r.stops = [];
  r.waitSince = sim.min;
  if (!j) {
    settle(sim, r);
    return;
  }
  const goal = j.phase === 'toSrc' ? j.src! : j.dst;
  const n = sim.node(goal);
  if (!n || (r.at !== goal && Math.hypot(n.x - r.x, n.y - r.y) > n.r + 1.5)) {
    // Reached the end of an old lane rather than its goal.
    settle(sim, r);
    if (r.at || hop(sim, r)) resume(sim, r);
    else strand(sim, r, 'The route it was on is gone');
    return;
  }
  r.at = goal;
  if (j.kind === 'move') {
    r.job = null;
    r.state = 'idle';
    return;
  }
  r.state = j.phase === 'toSrc' ? 'load' : 'unload';
  r.timer = 0;
}

/** Parks at whatever node is close by. */
function settle(sim: Sim, r: Robot) {
  const n = sim.nodes().find((q) => Math.hypot(q.x - r.x, q.y - r.y) <= q.r + 0.5);
  r.at = n?.id ?? r.at;
  r.state = 'idle';
}

function finishTimer(sim: Sim, r: Robot) {
  r.timer = 0;
  if (r.state === 'down') {
    r.state = 'move';
    // Robbed of everything, so there is nothing left to deliver.
    if (!r.job) sendHome(sim, r);
    else if (r.job.phase === 'toSrc' && !r.cargo.length) resume(sim, r);
    if ((r.state as string) === 'move') sense(sim, r);
    return;
  }
  const j = r.job;
  if (!j) {
    r.state = 'idle';
    return;
  }
  if (r.state === 'load') {
    const p = sim.place(j.src!)!;
    r.cargo = [];
    r.quality = 1;
    for (const it of j.items) {
      const q = Math.min(it.qty, Math.floor(p.stock[it.good] ?? 0));
      if (q <= 0) continue;
      p.stock[it.good]! -= q;
      r.cargo.push({ good: it.good, qty: q });
    }
    j.items = r.cargo.map((c) => ({ ...c }));
    noteTrip(sim, p, j.dst, r.cargo);
    r.state = 'idle';
    if (!r.cargo.length) {
      sim.log('warn', `${r.name} found nothing to load at ${p.name}`, { ref: r.id });
      r.job = null;
      if (j.next) onward(sim, r, j.next);
      return;
    }
    j.phase = 'toDst';
    r.waitSince = sim.min;
    resume(sim, r);
    return;
  }
  // Unload
  const p = sim.place(j.dst);
  const st = sim.struct(j.dst);
  if (r.quality < 0.15) {
    sim.log('bad', `${r.name}'s cargo for ${sim.nameOf(j.dst)} was ruined`, { ref: r.id });
    loseCargo(sim, j.dst, r.cargo, 'ruined');
  } else if (p) deliverTo(sim, p, r.cargo, r.quality, r.name);
  else if (st)
    for (const it of r.cargo) {
      const q = Math.round(it.qty * r.quality);
      st.got[it.good] = (st.got[it.good] ?? 0) + q;
      sim.s.stats.delivered += q;
    }
  const n = r.cargo.reduce((s, i) => s + i.qty, 0);
  r.hauled += n;
  const so = j.so && sim.s.standing.find((q) => q.id === j.so);
  if (so) so.moved += n;
  r.cargo = [];
  r.quality = 1;
  r.job = null;
  r.state = 'idle';
  r.waitSince = sim.min;
  sim.recount();
  if (j.next && onward(sim, r, j.next)) return;
  if (!r.group) sendHome(sim, r);
}
/** Goes on to the load it was really sent for, after dropping off what it carried on the way there. */
function onward(sim: Sim, r: Robot, job: Job): boolean {
  const ok = giveJob(sim, r, { ...job, started: sim.min });
  sim.recount();
  return ok;
}
