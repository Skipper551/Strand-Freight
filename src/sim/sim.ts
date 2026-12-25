import { DAY, TICKS_PER_MIN } from './const';
import { BASE_RATE, buildGraph, GEN_RADIUS, GEN_RATE, SHELTER_RADIUS, SITE_REACH, type Graph } from './graph';
import { GOODS, type GoodId, type Stock } from './goods';
import { laneGeo, type LaneGeo } from './lanes';
import { centreWant, otherWay, pull, shareOf, through, worksNeed } from './centre';
import { defOf, isBase, PLACE_DEFS } from './places';
import { Rng } from './rng';
import { generateTerrain, H, N, W, type Terrain } from './terrain';
import type { Lane, LogEntry, Place, RailLine, Robot, RobotType, State, Struct, Wild } from './types';
import { bulk, economyTick, initialStock, useMul } from './economy';
import { eventsTick } from './events';
import { askTick, HALL_ROOM, makesOf, planLack, thriftOf } from './growth';
import { upkeepHour } from './upkeep';
import { GRID, GH, GW, muleField, newWild, rainGrid, wildTick } from './wild';
import { minuteRobots, stepRobot } from './robots';
import { autoDispatch } from './dispatch';
import { buildTick } from './build';
import { feed, isOpen, isStation, minuteTrains, stepTrain } from './rail';
import { ROBOTS, batteryCap } from './robotTypes';

export { DAY, TICKS_PER_MIN };

export interface Node {
  id: string;
  name: string;
  x: number;
  y: number;
  /** a lane passing this close joins up */
  r: number;
  /** charging speed, 0 when it has none */
  charge: number;
  docks: number;
  kind: 'city' | 'settlement' | 'site' | 'dc';
}

export class Sim {
  terrain: Terrain;
  trail = new Float32Array(N);
  road = new Float32Array(N);
  bridge = new Uint8Array(N);
  /** 1 where a base or generator can charge robots */
  power = new Uint8Array(N);
  rng: Rng;
  /** goods promised to and from each node, from live jobs */
  incoming = new Map<string, Stock>();
  reserved = new Map<string, Stock>();
  /** bumps when lanes or structures change, so views can redraw */
  version = 0;
  trailVersion = 0;
  pathCache = new Map<string, number>();
  whyCache = new Map<string, string>();
  /** crates a day beyond each centre, good for one tick */
  flowCache = new Map<string, number>();
  /** What centres pass on in a day. It only changes with the economy, every ten minutes, or when links do. */
  steady = new Map<string, number>();
  flowAt = -1;
  linkCache = new Map<string, string[]>();
  serveCache = new Map<string, Place[]>();
  holdCache = new Map<string, GoodId[]>();
  private _graph: Graph | null = null;
  private _nodes: Node[] | null = null;
  private _geo = new Map<string, LaneGeo>();
  private _lanes = new Map<string, Lane>();
  private _feed = new Map<string, Uint8Array>();
  /** stations with a working line, which keep deeper stocks */
  hubs = new Set<string>();
  /** timefall now, by 400 m block */
  rain = new Float32Array(GW * GH);
  /** cells under a shelter's roof */
  dry = new Uint8Array(N);
  mule = new Float32Array(N);
  weatherVersion = 0;

  constructor(public s: State, terrain?: Terrain) {
    this.terrain = terrain ?? generateTerrain(s.seed, s.layout ?? 1);
    this.rng = new Rng(s.rng);
    s.wild ??= newWild(s.seed, this.terrain, s.places[0], this.min);
    // Rain moves on every five minutes, so a loaded game picks up from the last of those and not from this minute.
    rainGrid(s.wild.fronts, Math.floor(this.min / 5) * 5, this.rain);
    muleField(this, this.mule);
    this.refresh();
    this.recount();
  }

  get min() {
    return this.s.tick / TICKS_PER_MIN;
  }
  get day() {
    return Math.floor(this.min / DAY) + 1;
  }

  id(prefix: string) {
    return prefix + this.s.nextId++;
  }

  lane(id: string) {
    let l = this._lanes.get(id);
    if (!l) {
      l = this.s.lanes.find((q) => q.id === id);
      if (l) this._lanes.set(id, l);
    }
    return l;
  }
  rail(id: string) {
    return this.s.rails.find((l) => l.id === id);
  }
  train(id: string) {
    return this.s.trains.find((t) => t.id === id);
  }
  /** Which samples of a line have power. */
  railFeed(l: RailLine) {
    let f = this._feed.get(l.id);
    if (!f) this._feed.set(l.id, (f = feed(this, l.pts, true)));
    return f;
  }
  geo(l: Lane) {
    let g = this._geo.get(l.id);
    if (!g) this._geo.set(l.id, (g = laneGeo(this.terrain, l)));
    return g;
  }
  graph() {
    return (this._graph ??= buildGraph(this));
  }

  /** Call after any change to lanes, sites or structures. */
  refresh() {
    this._graph = null;
    this._nodes = null;
    this._lanes.clear();
    this.pathCache.clear();
    this.whyCache.clear();
    this.links();
    for (const k of [...this._geo.keys()]) if (!this.s.lanes.some((l) => l.id === k)) this._geo.delete(k);
    this.road.fill(0);
    this.bridge.fill(0);
    this.power.fill(0);
    this.dry.fill(0);
    const cover = (x: number, y: number, r: number, m = this.power) => {
      for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(H - 1, y + r); yy++)
        for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(W - 1, x + r); xx++)
          if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) <= r) m[yy * W + xx] = 1;
    };
    for (const p of this.s.places) {
      if (isBase(p)) cover(p.x, p.y, 6);
      if (p.dc) cover(p.x, p.y, 3.5, this.dry);
    }
    for (const st of this.s.structs) {
      if (st.state !== 'done') continue;
      if (st.cond <= 10) continue;
      if (st.kind === 'generator') cover(st.x, st.y, GEN_RADIUS);
      if (st.kind === 'shelter') cover(st.x, st.y, SHELTER_RADIUS, this.dry);
      if (st.kind === 'road' || st.kind === 'bridge')
        for (const c of st.cells!) {
          const q = 0.4 + 0.6 * Math.min(1, st.cond / 70);
          this.road[c] = Math.max(this.road[c], q);
          if (st.kind === 'bridge') this.bridge[c] = 1;
        }
    }
    this._feed.clear();
    this.hubs.clear();
    for (const l of this.s.rails) if (isOpen(this, l)) for (const p of [l.a, l.b]) if (isStation(this.place(p)!)) this.hubs.add(p);
    this.version++;
  }

  nodes(): Node[] {
    if (this._nodes) return this._nodes;
    const out: Node[] = this.s.places.map((p) => ({
      id: p.id, name: p.name, x: p.x, y: p.y, r: p.kind === 'city' ? 5 : 3.5,
      charge: isBase(p) ? BASE_RATE : 0, docks: p.docks, kind: p.kind,
    }));
    for (const s of this.s.structs)
      if (s.state === 'supply' || s.fix) out.push({ id: s.id, name: s.name, x: s.x, y: s.y, r: s.kind === 'rail' ? 7 : SITE_REACH, charge: s.kind === 'generator' && s.state === 'done' && s.cond > 10 ? GEN_RATE : 0, docks: s.kind === 'rail' ? 4 : 2, kind: 'site' });
    return (this._nodes = out);
  }
  node(id: string) {
    return this.nodes().find((n) => n.id === id);
  }
  /** Charging speed at a stop, 0 when it has none. */
  chargeAt(id: string) {
    return this.graph().verts.get(id)?.charge ?? 0;
  }
  place(id: string) {
    return this.s.places.find((p) => p.id === id);
  }
  struct(id: string) {
    return this.s.structs.find((p) => p.id === id);
  }
  robot(id: string) {
    return this.s.robots.find((r) => r.id === id);
  }
  nameOf(id: string) {
    return this.place(id)?.name ?? this.struct(id)?.name ?? this.rail(id)?.name ?? 'a removed site';
  }

  /** Rain intensity 0..1 over a cell. Filled in by the weather system. */
  rainAt(cell: number): number {
    return this.dry[cell] ? 0 : this.rain[Math.floor(cell / W / GRID) * GW + Math.floor((cell % W) / GRID)];
  }
  /** Chance per cell of a MULE ambush. */
  muleAt(cell: number): number {
    return this.mule[cell];
  }
  /** Camps have moved or changed, so routes past them are worth another look. */
  hazardsMoved() {
    muleField(this, this.mule);
    this._graph = null;
    this.pathCache.clear();
    this.whyCache.clear();
    this.version++;
  }

  log(kind: LogEntry['kind'], text: string, at?: { ref?: string; x?: number; y?: number }) {
    const last = this.s.log[this.s.log.length - 1];
    if (last && last.text === text && this.min - last.t < 240) {
      last.n = (last.n ?? 1) + 1;
      last.t = this.min;
      return;
    }
    this.s.log.push({ t: this.min, kind, text, ...at });
    if (this.s.log.length > 160) this.s.log.splice(0, 40);
  }

  /** Recounts goods on their way in and promised out. */
  private countAt = -1;
  recount() {
    this.countAt = this.s.tick;
    this.incoming.clear();
    this.reserved.clear();
    const add = (m: Map<string, Stock>, n: string, g: GoodId, q: number) => {
      let s = m.get(n);
      if (!s) m.set(n, (s = {}));
      s[g] = (s[g] ?? 0) + q;
    };
    for (const r of this.s.robots) {
      const n = r.job?.next;
      if (n) for (const i of n.items) add(this.reserved, n.src!, i.good, i.qty), add(this.incoming, n.dst, i.good, i.qty);
      if (r.job?.kind === 'haul') {
        if (r.job.phase === 'toSrc') for (const i of r.job.items) add(this.reserved, r.job.src!, i.good, i.qty);
        for (const i of r.job.phase === 'toSrc' ? r.job.items : r.cargo) add(this.incoming, r.job.dst, i.good, i.qty);
      }
    }
    for (const t of this.s.trains) {
      const l = this.rail(t.line);
      if (!l || !t.cargo.length) continue;
      // Goods still being unloaded belong to the station it stands at.
      const to = t.at ? (t.timer > 0 ? t.at : t.at === l.a ? l.b : l.a) : t.dir > 0 ? l.b : l.a;
      for (const i of t.cargo) add(this.incoming, to, i.good, i.qty);
    }
  }
  // Counted afresh the first time anyone asks in a tick, so a loaded game sees just what the saved one saw.
  due(node: string, g: GoodId) {
    if (this.countAt !== this.s.tick) this.recount();
    return this.incoming.get(node)?.[g] ?? 0;
  }
  held(node: string, g: GoodId) {
    if (this.countAt !== this.s.tick) this.recount();
    return this.reserved.get(node)?.[g] ?? 0;
  }

  /** Crates a place aims to keep of something it uses. */
  target(p: Place, g: GoodId) {
    return p.dc ? Math.max(1, shareOf(this, p, g) + worksNeed(p, g)) : this.keep(p, g) + planLack(p, g);
  }
  /** The part of that which is for daily use, and not for something being built. */
  keep(p: Place, g: GoodId) {
    const def = defOf(p.key);
    return Math.max(4, (def.uses[g] ?? 0) * bulk(p) * useMul(p, g) * (this.hubs.has(p.id) ? 3 : 2));
  }
  /** Crates still wanted at a node, counting what is on the way. */
  want(node: string, g: GoodId, from = ''): number {
    const p = this.place(node);
    if (p) {
      if (p.dc) return centreWant(this, p, g, from);
      const def = defOf(p.key);
      if (!def.uses[g] && !planLack(p, g)) return 0;
      return Math.max(0, this.target(p, g) - (p.stock[g] ?? 0) - this.due(node, g));
    }
    const s = this.struct(node);
    if (s && (s.state === 'supply' || s.fix)) return Math.max(0, (s.need[g] ?? 0) - (s.got[g] ?? 0) - this.due(node, g));
    return 0;
  }
  /** Crates a place can give away right now. */
  spare(node: string, g: GoodId): number {
    const p = this.place(node);
    if (!p || !p.joined) return 0;
    const def = defOf(p.key);
    const keep = (def.uses[g] ?? 0) * bulk(p) * thriftOf(p, g) * (p.appetite ?? 1) * 0.5 + planLack(p, g);
    return Math.max(0, Math.floor((p.stock[g] ?? 0) - keep - this.held(node, g)));
  }

  /**
   * Crates one place would pass on to another in regular traffic. Goods only move from where they last longer
   * to where they run out sooner, so two places never send the same crates back and forth.
   */
  give(from: string, to: string, g: GoodId): number {
    const a = this.place(from);
    const b = this.place(to);
    if (!a || !b) return this.spare(from, g);
    // Between two that only use it, nobody keeps a reserve: the one with less for its size gets some, however little
    // there is. Otherwise a hub that never has enough would let everyone behind it go without.
    const both = !a.dc && !b.dc && a.joined && b.joined && !!defOf(b.key).uses[g] && !!defOf(a.key).uses[g] && makesOf(a, g) <= (defOf(a.key).uses[g] ?? 0) * useMul(a, g);
    const spare = both ? Math.max(0, Math.floor((a.stock[g] ?? 0) - planLack(a, g) - this.held(from, g))) : this.spare(from, g);
    if (!spare) return spare;
    if (b.dc && worksNeed(b, g) > 0) return spare;
    // A centre stands in for the places behind it.
    const use = (p: Place) => (p.dc ? through(this, p, g, p === a ? to : from) : (defOf(p.key).uses[g] ?? 0) * bulk(p) * useMul(p, g));
    const net = makesOf(a, g) * bulk(a) - use(a);
    const ua = use(a);
    const ub = use(b);
    if (a.dc && !b.dc && makesOf(b, g) * bulk(b) > ub && !planLack(b, g)) return 0;
    if (a.dc && !b.dc && !otherWay(this, b, g, a.id)) {
      // Goods on a shelf are there to be used. When they cannot cover everyone who is short, each gets a fair part.
      const short = pull(this, a, g, '');
      return short <= spare ? spare : Math.ceil((spare * Math.min(short, this.want(to, g))) / short);
    }
    // Nobody behind the centre uses it, or the giver got it from that centre, so it only takes what is too much there.
    if (b.dc && ua && net <= 0 && (!ub || (!a.dc && !otherWay(this, a, g, b.id)))) return Math.max(0, Math.min(spare, Math.floor((a.stock[g] ?? 0) - this.held(from, g) - this.target(a, g))));
    if (net > 0 || !ua || !ub || !b.joined) return spare;
    const even = ((a.stock[g] ?? 0) - this.held(from, g)) * ub - ((b.stock[g] ?? 0) + this.due(to, g) - planLack(b, g)) * ua;
    return Math.max(0, Math.min(spare, Math.floor(even / (ua + ub))));
  }

  fleetCap() {
    const j = this.s.places.filter((p) => p.joined);
    const cities = j.filter((p) => p.kind === 'city').length - 1;
    const towns = j.filter((p) => p.kind === 'settlement').length;
    return Math.min(140, 4 + towns * 3 + cities * 12 + HALL_ROOM * j.reduce((n, p) => n + (p.gifts?.hall ?? 0), 0) + Math.floor(Math.sqrt(this.s.stats.delivered / 14)));
  }
  cities() {
    return this.s.places.filter((p) => p.kind === 'city' && p.joined);
  }
  /** Cities, and centres where robots can charge. */
  bases() {
    return this.s.places.filter(isBase);
  }
  /** A flow figure worked out earlier this tick, if there is one. */
  flow(key: string) {
    if (this.flowAt !== this.s.tick) {
      this.flowAt = this.s.tick;
      this.flowCache.clear();
    }
    return this.flowCache.get(key);
  }
  /** Forgets which places a centre serves. Call after changing standing orders. */
  links() {
    this.serveCache.clear();
    this.steady.clear();
    this.flowCache.clear();
    this.linkCache.clear();
    this.holdCache.clear();
  }

  spawnRobot(type: RobotType, at: string, cond = 100): Robot {
    const n = this.node(at)!;
    const num = this.s.robots.filter((r) => r.type === type).reduce((m, r) => Math.max(m, +r.name.split('-')[1]), 0) + 1;
    const r: Robot = {
      id: this.id('r'), type, name: `${ROBOTS[type].code}-${String(num).padStart(2, '0')}`, group: null,
      battery: ROBOTS[type].battery, cond, spare: false, cover: false, at, x: n.x, y: n.y, heading: 0,
      state: 'idle', timer: 0, wait: '', waitSince: 0, legs: [], s: 0, v: 0, drain: 0, job: null, cargo: [],
      quality: 1, odo: 0, hauled: 0, born: this.min, target: 0, stops: [],
    };
    r.battery = batteryCap(r);
    this.s.robots.push(r);
    return r;
  }

  step() {
    const s = this.s;
    s.tick++;
    for (const r of s.robots) stepRobot(this, r);
    for (const t of s.trains) stepTrain(this, t);
    if (s.tick % TICKS_PER_MIN === 0) {
      const m = s.tick / TICKS_PER_MIN;
      minuteRobots(this);
      if (s.trains.length) minuteTrains(this);
      if (m % 5 === 0) {
        rainGrid(s.wild.fronts, m, this.rain);
        this.weatherVersion++;
      }
      autoDispatch(this);
      if (m % 10 === 0) {
        wildTick(this, 10);
        eventsTick(this);
        askTick(this);
        buildTick(this, 10);
        economyTick(this, 10);
        this.steady.clear();
      }
      if (m % 60 === 0) {
        // Trails fade slowly when nobody walks them.
        for (let i = 0; i < N; i++) if (this.trail[i] > 0) this.trail[i] = Math.max(0, this.trail[i] * 0.9965 - 0.00005);
        this.trailVersion++;
        this.dropRetired();
        upkeepHour(this);
      }
      if (m % DAY === 0) this.endDay();
    }
    s.rng = this.rng.s;
  }

  private dropRetired() {
    const used = new Set<string>();
    for (const r of this.s.robots) for (const l of r.legs) used.add(l.lane);
    const before = this.s.lanes.length;
    this.s.lanes = this.s.lanes.filter((l) => !l.retired || used.has(l.id));
    if (this.s.lanes.length !== before) this._lanes.clear();
  }

  private endDay() {
    const s = this.s;
    const j = s.places.filter((p) => p.joined);
    const avg = (f: (p: Place) => number) => j.reduce((a, p) => a + f(p), 0) / j.length;
    s.stats.days.push({
      day: this.day - 1, delivered: s.stats.delivered, robots: s.robots.length,
      size: s.places.reduce((a, p) => a + p.size, 0), sat: avg((p) => p.sat), trust: avg((p) => p.trust),
    });
    for (const p of s.places) {
      p.sizeHist.push(+p.size.toFixed(2));
      if (p.sizeHist.length > 60) p.sizeHist.shift();
    }
  }
}

export function newGame(seed: number): Sim {
  const terrain = generateTerrain(seed);
  const places: Place[] = PLACE_DEFS.map((d, i) => ({
    id: `p${i}`, key: d.key, name: d.name, kind: d.kind, x: terrain.sites[i].x, y: terrain.sites[i].y,
    size: 1, trust: i === 0 ? 45 : 5, joined: i === 0, stock: initialStock(d, i === 0), fill: {}, sat: 0.6,
    effects: [], docks: d.kind === 'city' ? 6 : 3, bays: d.kind === 'city' ? 6 : 0, benches: d.kind === 'city' ? 2 : 0,
    yard: [], auto: null, received: 0, sizeHist: [],
  }));
  const s: State = {
    v: 1, layout: 2, seed, tick: 8 * 60 * TICKS_PER_MIN, rng: seed ^ 0x9e3779b9, nextId: 1, places, structs: [], lanes: [], robots: [],
    orders: [], groups: [], standing: [], rails: [], trains: [], wild: undefined as unknown as Wild, log: [],
    stats: { delivered: 0, lost: 0, kgkm: 0, late: 0, onTime: 0, falls: 0, days: [] }, milestones: {},
  };
  const sim = new Sim(s, terrain);
  sim.spawnRobot('light', 'p0');
  sim.spawnRobot('light', 'p0');
  sim.spawnRobot('heavy', 'p0');
  economyTick(sim, 0);
  sim.s.rng = sim.rng.s;
  return sim;
}

export function canAfford(p: Place, cost: Stock) {
  return (Object.keys(cost) as GoodId[]).every((g) => (p.stock[g] ?? 0) >= cost[g]!);
}
export const stockText = (c: Stock) =>
  (Object.keys(c) as GoodId[]).filter((g) => c[g]).map((g) => `${Math.ceil(c[g]!)} ${GOODS[g].name.toLowerCase()}`).join(', ');
export type { Struct };
