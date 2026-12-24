import { FIRST, placeCentre } from './sim/centre';
import { bridgeAt, pave, planBridge, planPave, type Part } from './sim/build';
import { offLane } from './sim/alerts';
import { addRail, railSide, isStation, planRail, railBed, railCost, type RailPlan } from './sim/rail';
import { addGroup, addLane, addStanding, buildAt, knows, sendHaul, snapTo, spliceLane, standingOpen, type Snap } from './sim/commands';
import { pack, planTrip, rankSources, type TripPlan } from './sim/dispatch';
import { laneAccess, surveyLine, surveyLegs, type Survey } from './sim/explain';
import { GOODS, kgOf, type GoodId } from './sim/goods';
import { resample } from './sim/lanes';
import { isFree } from './sim/robots';
import { batteryCap, payload, ROBOT_TYPES, ROBOTS } from './sim/robotTypes';
import { robotCost, RouteField, smoothRoute, type Pt } from './sim/route';
import { deserialize, serialize } from './sim/save';
import { SITE_REACH } from './sim/graph';
import { newGame, type Sim } from './sim/sim';
import { H, W } from './sim/terrain';
import type { Item, Robot, RobotType, Mods } from './sim/types';
import { sfx } from './ui/audio';

export type Sel = { kind: 'place' | 'robot' | 'struct' | 'lane' | 'rail' | 'train' | 'camp' | 'bt'; id: string } | null;
export type Tool = 'none' | 'draw' | 'edit' | 'generator' | 'shelter' | 'road' | 'bridge' | 'rail' | 'dc';
export type Tab = 'orders' | 'fleet' | 'routine' | 'build' | 'log';

export interface Draft {
  dst: string;
  src: string | null;
  /** null sends a mixed load of whatever is most needed */
  good: GoodId | null;
  qty: number;
  robot: string | null;
  order?: string;
  /** a lane was laid while this was open */
  laid?: boolean;
}
/** A lane being laid out: fixed waypoints, and the router's line between them. */
export interface Stroke {
  from: Snap;
  ways: Snap[];
  /** routed line for each finished stretch */
  legs: Pt[][];
  field: RouteField;
  /** where the cursor is, and the way there from the last waypoint */
  aim: { to: Snap; path: Pt[] | null; state: 'ok' | 'wait' | null } | null;
}

const KEY = 'strand-freight.save';
const PREFS = 'strand-freight.prefs';
export const SPEEDS = [0, 1, 3, 8, 20];

class Game {
  sim!: Sim;
  screen: 'title' | 'play' = 'title';
  speed = 1;
  lastSpeed = 1;
  sel: Sel = null;
  tool: Tool = 'none';
  tab: Tab = 'orders';
  draft: Draft | null = null;
  plan: TripPlan | null = null;
  planSurvey: Survey | null = null;
  stroke: Stroke | null = null;
  strokeInfo: { survey: Survey; access: Record<RobotType, string>; type: RobotType; load: number } | null = null;
  railInfo: RailPlan | null = null;
  /** hours ahead that the map shows timefall for */
  forecast = 0;
  /** stretch of lane picked for paving, up to the cursor */
  roadPick: { lane: string; ia: number; ib: number; plan: ReturnType<typeof planPave> } | null = null;
  bridgePick: Part | null = null;
  /** group that newly assembled robots join */
  yardGroup: string | null | undefined = undefined;
  /** lane being partly redrawn */
  editLane: string | null = null;
  laneType: RobotType = 'light';
  hover: Sel = null;
  /** group whose robots stand out on the map */
  focusGroup: string | null = null;
  /** ends of a standing order being set up */
  soDraft: { a: string; b: string; good: GoodId | ''; group: string; both: boolean } | null = null;
  picked = new Set<string>();
  toast: { text: string; tone: 'info' | 'bad' | 'good'; at: number } | null = null;
  help = false;
  menu = false;
  sound = true;
  cam = { x: W / 2, y: H / 2, z: 3 };
  camTo: { x: number; y: number; z?: number } | null = null;
  introAt = 0;
  storageOk = true;
  error = '';
  private subs = new Set<() => void>();
  private acc = 0;
  private savedAt = 0;

  sub(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  poke() {
    this.subs.forEach((f) => f());
  }

  boot() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}');
      this.sound = p.sound ?? true;
    } catch {
      this.storageOk = false;
    }
    this.sim = newGame(Math.floor(Math.random() * 1e6));
  }
  savePrefs() {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ sound: this.sound }));
    } catch {
      this.storageOk = false;
    }
  }
  hasSave() {
    try {
      return !!localStorage.getItem(KEY);
    } catch {
      return false;
    }
  }
  save(quiet = true) {
    if (this.screen !== 'play') return;
    try {
      localStorage.setItem(KEY, serialize(this.sim));
      this.storageOk = true;
      if (!quiet) this.say('Saved in this browser', 'good');
    } catch {
      if (this.storageOk || !quiet) this.say('This browser would not store the save. The game goes on, but will not be kept', 'bad');
      this.storageOk = false;
    }
    this.savedAt = performance.now();
  }
  load(): boolean {
    try {
      const t = localStorage.getItem(KEY);
      if (!t) return false;
      this.enter(deserialize(t));
      this.speed = 0;
      this.lastSpeed = 1;
      return true;
    } catch (e) {
      console.error(e);
      this.say('The saved game could not be read', 'bad');
      return false;
    }
  }
  start(seed: number) {
    this.enter(newGame(seed));
    this.speed = 1;
    this.introAt = performance.now();
  }
  private enter(sim: Sim) {
    this.sim = sim;
    this.screen = 'play';
    this.sel = null;
    this.tool = 'none';
    this.draft = null;
    this.stroke = null;
    this.plan = null;
    this.menu = false;
    this.focusGroup = null;
    this.soDraft = null;
    this.picked.clear();
    this.tab = 'orders';
    const h = sim.s.places[0];
    this.cam = { x: h.x + 16, y: h.y, z: 13 };
    this.camTo = null;
    this.savedAt = performance.now();
    this.poke();
  }

  say(text: string, tone: 'info' | 'bad' | 'good' = 'info') {
    this.toast = { text, tone, at: performance.now() };
    if (tone === 'bad') sfx('deny');
    this.poke();
  }

  setSpeed(v: number) {
    if (v !== 0) this.lastSpeed = v;
    this.speed = v;
    this.poke();
  }
  togglePause() {
    this.setSpeed(this.speed === 0 ? this.lastSpeed : 0);
  }

  /** Advances the fixed-step simulation by real time. Returns how far we are into the next tick. */
  advance(dt: number): number {
    if (this.screen !== 'play' || this.speed === 0) return this.acc;
    this.acc += Math.min(dt, 0.1) * 10 * this.speed;
    const t0 = performance.now();
    while (this.acc >= 1) {
      this.sim.step();
      this.acc -= 1;
      // Never let a slow machine spiral: drop time instead of falling behind.
      if (performance.now() - t0 > 24) {
        this.acc = Math.min(this.acc, 1);
        break;
      }
    }
    if (performance.now() - this.savedAt > 30000) this.save();
    return this.acc;
  }

  select(s: Sel, focus = false) {
    this.sel = s;
    this.draft = null;
    this.plan = null;
    if (this.tool === 'edit') this.cancelTool();
    if (focus && s) {
      const p = this.locate(s.id);
      if (p) this.camTo = { x: p.x, y: p.y, z: Math.max(this.cam.z, 8) };
    }
    this.poke();
  }
  locate(id: string): { x: number; y: number } | null {
    const s = this.sim;
    const l = s.lane(id);
    if (l) {
      const m = (l.pts.length >> 2) * 2;
      return { x: l.pts[m], y: l.pts[m + 1] };
    }
    const w = s.rail(id);
    if (w) {
      const m = (w.pts.length >> 2) * 2;
      return { x: w.pts[m], y: w.pts[m + 1] };
    }
    return s.place(id) ?? s.struct(id) ?? s.robot(id) ?? s.train(id) ?? s.s.wild.camps.find((c) => c.id === id) ?? s.s.wild.bts.find((c) => c.id === id) ?? null;
  }
  kindOf(id: string): NonNullable<Sel>['kind'] {
    return this.sim.place(id) ? 'place' : id[0] === 'r' ? 'robot' : id[0] === 'l' ? 'lane' : id[0] === 'w' ? 'rail' : id[0] === 't' ? 'train' : id[0] === 'm' ? 'camp' : id[0] === 'z' ? 'bt' : 'struct';
  }

  // Dispatching ---------------------------------------------------------------------------------

  sourcesFor(dst: string, g: GoodId | null, qty = 1) {
    return rankSources(this.sim, dst, g, qty).map((id) => this.sim.place(id)!);
  }
  openDraft(dst: string, good: GoodId | null, qty: number, order?: string) {
    const src = this.sourcesFor(dst, good, qty)[0]?.id ?? null;
    this.draft = { dst, src, good, qty: Math.max(1, Math.ceil(qty)), robot: null, order };
    this.sel = null;
    this.cancelTool();
    this.draft.robot = this.ableRobot() ?? this.bestRobot();
    this.fit();
    this.replan();
    this.frame();
    if (this.needsLane() && this.draft.robot) this.beginDraw();
    sfx('pick');
    this.poke();
  }
  /** Pans so both ends of the draft are in view. */
  private frame() {
    const d = this.draft;
    const a = d?.src && this.locate(d.src);
    const b = d && this.locate(d.dst);
    if (!a || !b) return;
    const z = Math.min(this.cam.z, Math.max(2.4, Math.min((innerWidth - 700) / (Math.abs(a.x - b.x) + 14), (innerHeight - 220) / (Math.abs(a.y - b.y) + 14))));
    this.camTo = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z };
  }
  freeRobots(): Robot[] {
    return this.sim.s.robots.filter(isFree);
  }
  /** The closest robots of each type, tried on the whole trip, so the form opens on one that can do it. */
  private ableRobot(): string | null {
    const d = this.draft!;
    const src = d.src && this.sim.node(d.src);
    if (!src) return null;
    const near = this.freeRobots().sort((a, b) => Math.hypot(a.x - src.x, a.y - src.y) - Math.hypot(b.x - src.x, b.y - src.y));
    const own = near.some((r) => !r.group) ? near.filter((r) => !r.group) : near;
    let best = '';
    let top = 0;
    for (const list of [own, near]) {
      for (const t of ROBOT_TYPES)
        for (const r of list.filter((q) => q.type === t).slice(0, 3)) {
          d.robot = r.id;
          const qty = d.qty;
          this.fit();
          const items = this.items();
          const p = items.length ? planTrip(this.sim, r, src.id, d.dst, items) : null;
          d.qty = qty;
          const score = p?.ok ? kgOf(items) / (p.time + 30) : 0;
          if (score > top) (top = score), (best = r.id);
        }
      if (best) break;
    }
    return best || null;
  }
  private bestRobot(): string | null {
    const d = this.draft!;
    const src = d.src && this.sim.node(d.src);
    if (!src) return null;
    const kg = d.good ? d.qty * GOODS[d.good].kg : 200;
    const free = this.freeRobots().filter((r) => !r.group);
    const pool = free.length ? free : this.freeRobots();
    const score = (r: Robot) =>
      Math.hypot(r.x - src.x, r.y - src.y) + (payload(r) < kg ? 12 * (kg / payload(r)) : 0) + (1 - r.battery / batteryCap(r)) * 25 + ROBOTS[r.type].capacity / 40;
    return pool.sort((a, b) => score(a) - score(b))[0]?.id ?? null;
  }
  openStanding(a?: string, b?: string, good: GoodId | '' = '') {
    const sim = this.sim;
    const j = sim.s.places.filter((p) => knows(sim, p.id));
    if (!standingOpen(sim)) return this.say('Standing orders open up once a first settlement joins the network');
    if (!sim.s.groups.length) addGroup(sim, 'Couriers');
    const from = a ?? j[0].id;
    this.soDraft = { a: from, b: b ?? j.find((p) => p.id !== from)!.id, good, group: sim.s.groups[0].id, both: !good };
    this.tab = 'routine';
    this.draft = null;
    this.cancelTool();
  }
  confirmStanding() {
    const d = this.soDraft;
    if (!d) return;
    const r = addStanding(this.sim, d.a, d.b, d.group, d.good || null, d.both);
    if (typeof r === 'string') return this.say(r, 'bad');
    this.soDraft = null;
    sfx('lane');
    const idle = this.sim.s.robots.filter((q) => q.group === d.group).length;
    this.say(idle ? 'Standing order set. The group will keep it going' : 'Standing order set. Now put some robots in the group, in the Fleet tab', 'good');
  }
  /** Keeps the amount within what the source has and the robot can lift. */
  fit() {
    const d = this.draft;
    if (!d?.good) return;
    const r = d.robot ? this.sim.robot(d.robot) : null;
    const lift = r ? Math.floor(payload(r) / GOODS[d.good].kg) : 999;
    const have = d.src ? this.sim.spare(d.src, d.good) : 0;
    d.qty = Math.max(1, Math.min(d.qty, lift, Math.max(1, have)));
  }
  maxQty() {
    const d = this.draft!;
    if (!d.good) return 1;
    const r = d.robot ? this.sim.robot(d.robot) : null;
    return Math.max(1, Math.min(r ? Math.floor(payload(r) / GOODS[d.good].kg) : 99, d.src ? this.sim.spare(d.src, d.good) : 1));
  }
  items(): Item[] {
    const d = this.draft;
    if (!d) return [];
    if (d.good) return [{ good: d.good, qty: d.qty }];
    const r = d.robot ? this.sim.robot(d.robot) : null;
    return r && d.src ? pack(this.sim, r, d.src, d.dst, null).items : [];
  }
  replan() {
    const d = this.draft;
    this.plan = null;
    this.planSurvey = null;
    if (!d || !d.src || !d.robot) return;
    const r = this.sim.robot(d.robot);
    if (!r || !this.items().length) return;
    this.plan = planTrip(this.sim, r, d.src, d.dst, this.items());
    if (this.plan.toDst) this.planSurvey = surveyLegs(this.sim, r, this.plan.toDst.legs, kgOf(this.items()) / payload(r));
  }
  /** True when no line of any kind joins the two ends yet. */
  needsLane() {
    const d = this.draft;
    if (!d?.src) return false;
    const g = this.sim.graph();
    const seen = new Set([d.src]);
    const q = [d.src];
    while (q.length) {
      const v = q.pop()!;
      if (v === d.dst) return false;
      for (const e of g.verts.get(v)?.edges ?? []) {
        const o = e.a === v ? e.b : e.a;
        if (!seen.has(o)) {
          seen.add(o);
          q.push(o);
        }
      }
    }
    return true;
  }
  send(force = false) {
    const d = this.draft;
    if (!d || !d.src || !d.robot || !this.plan) return;
    if (!this.plan.ok && !(force && this.plan.toDst)) return;
    const o = this.sim.s.orders.find((q) => q.id === d.order);
    const err = sendHaul(this.sim, d.robot, d.src, d.dst, this.items(), o?.due);
    if (err) return this.say(err, 'bad');
    sfx('send');
    const r = this.sim.robot(d.robot)!;
    this.say(`${r.name} is on its way`, 'good');
    this.draft = null;
    this.plan = null;
    this.sel = null;
    this.poke();
  }

  // Laying out lanes ----------------------------------------------------------------------------

  /** Robot type the router plans for: the one being sent, or the one picked in the panel. */
  routeType(): RobotType {
    const r = this.draft?.robot ? this.sim.robot(this.draft.robot) : null;
    return r?.type ?? this.laneType;
  }
  setLaneType(t: RobotType) {
    this.laneType = t;
    this.reroute();
  }
  private cost() {
    return this.tool === 'rail' ? railCost(this.sim) : robotCost(this.sim, this.routeType());
  }
  private field(from: Pt) {
    return new RouteField(this.sim, from, this.cost(), this.tool === 'rail' ? railBed(this.sim.terrain) : undefined);
  }
  /** Points the open line at a base, for when a panel or the edge of the screen is in the way. */
  railTo(id: string) {
    const p = this.sim.place(id)!;
    if (!this.stroke) this.clickAt(p.x, p.y);
    else {
      this.aimAt(p.x, p.y);
      this.clickAt(p.x, p.y);
    }
  }
  /** Picks a building tool, or puts it down when it is already in hand. */
  useTool(t: Tool) {
    const on = this.tool === t && !this.draft;
    this.draft = null;
    this.plan = null;
    this.sel = null;
    this.cancelTool();
    if (on) return;
    if (t === 'draw') return this.beginDraw();
    if (t === 'rail' && this.sim.s.places.filter(isStation).length < 2) return this.say('Track runs between two bases. Connect a second city or build a distribution centre first');
    this.tool = t;
    this.poke();
  }
  beginDraw() {
    this.tool = 'draw';
    this.stroke = null;
    this.strokeInfo = null;
    this.editLane = null;
    // With an order open the start is known, so the first click can already be the destination.
    const src = this.draft?.src ? this.sim.node(this.draft.src) : null;
    if (src) this.startAt({ node: src.id, lane: null, x: src.x, y: src.y });
    this.poke();
  }
  beginEdit(lane: string) {
    this.tool = 'edit';
    this.stroke = null;
    this.strokeInfo = null;
    this.editLane = lane;
    this.poke();
  }
  cancelTool() {
    this.tool = 'none';
    this.stroke = null;
    this.strokeInfo = null;
    this.railInfo = null;
    this.roadPick = null;
    this.roadStart = null;
    this.bridgePick = null;
    this.editLane = null;
    this.poke();
  }
  private startAt(from: Snap) {
    this.stroke = { from, ways: [], legs: [], field: this.field(from), aim: null };
  }
  private snap(x: number, y: number): Snap | null {
    const reach = Math.max(1.2, 14 / this.cam.z);
    if (this.tool === 'rail') {
      const p = this.sim.s.places.find((q) => isStation(q) && Math.hypot(q.x - x, q.y - y) < Math.max(4, 22 / this.cam.z));
      return p ? { node: p.id, lane: null, x: p.x, y: p.y } : null;
    }
    if (this.tool === 'edit') {
      const l = this.sim.lane(this.editLane!);
      if (!l) return null;
      let best: Snap | null = null;
      let bd = reach * 1.4;
      for (let i = 0; i < l.pts.length; i += 2) {
        const d = Math.hypot(l.pts[i] - x, l.pts[i + 1] - y);
        if (d < bd) {
          bd = d;
          best = { node: null, lane: l.id, x: l.pts[i], y: l.pts[i + 1] };
        }
      }
      return best;
    }
    return snapTo(this.sim, x, y, reach);
  }
  /** Whether a snapped point would finish the lane, rather than being the start again. */
  private ends(s: Snap): boolean {
    const f = this.stroke!.from;
    if (!s.node && !s.lane) return false;
    return s.node ? s.node !== f.node : Math.hypot(s.x - f.x, s.y - f.y) > 3;
  }
  private target(x: number, y: number): Snap {
    const p = { x: Math.min(W - 2, Math.max(1.5, x)), y: Math.min(H - 2, Math.max(1.5, y)) };
    const s = this.snap(p.x, p.y);
    return s && this.ends(s) ? s : { node: null, lane: null, ...p };
  }
  finishing() {
    const a = this.stroke?.aim;
    return !!a && a.state === 'ok' && this.ends(a.to);
  }
  /** Cursor moved while a lane is being laid out. */
  aimAt(x: number, y: number) {
    const s = this.stroke;
    if (!s) return;
    const to = this.target(x, y);
    if (s.aim && Math.floor(s.aim.to.x * 2) === Math.floor(to.x * 2) && Math.floor(s.aim.to.y * 2) === Math.floor(to.y * 2) && s.aim.to.node === to.node) return;
    s.aim = { to, path: null, state: 'wait' };
    this.tickRoute();
  }
  /** Grows the search a little and refreshes the preview. Called every frame. */
  tickRoute() {
    const s = this.stroke;
    if (!s) return;
    const goal = s.aim && s.aim.state === 'wait' ? s.aim.to : null;
    if (!s.field.done) {
      const t0 = performance.now();
      while (!s.field.done && performance.now() - t0 < 7 && !(goal && s.field.state(goal) === 'ok')) s.field.grow(1200);
    }
    if (!goal || !s.aim) return;
    s.aim.state = s.field.state(goal);
    if (s.aim.state === 'wait') return;
    s.aim.path = s.field.path(goal);
    this.measure();
  }
  /** A click: start, add a waypoint, or finish on a place or lane. */
  clickAt(x: number, y: number) {
    const s = this.stroke;
    if (!s) {
      const from = this.snap(x, y);
      if (!from) return this.say(this.tool === 'rail' ? 'Start at a base that is on the network' : this.tool === 'edit' ? 'Start on the lane you are changing' : 'Start at a place, or on a lane you already have');
      this.startAt(from);
      sfx('pick');
      this.poke();
      return;
    }
    const to = this.target(x, y);
    const leg = s.field.path(to, true);
    if (!leg && this.tool === 'rail') return this.say('Too steep for track all the way round that point. Trains need gentle ground', 'bad');
    if (!leg) return this.say(`A ${ROBOTS[this.routeType()].name} has no way through to there. ${this.routeType() === 'wheeled' ? 'Try a legged robot, or another point' : 'Try another point'}`, 'bad');
    s.legs.push(leg);
    s.ways.push(to);
    s.aim = null;
    if (this.ends(to)) return this.finishLane();
    s.field = this.field(to);
    sfx('pick');
    this.measure();
    this.poke();
  }
  undoStroke() {
    const s = this.stroke;
    if (!s) return this.cancelTool();
    if (!s.ways.length) this.stroke = null;
    else {
      s.ways.pop();
      s.legs.pop();
      s.aim = null;
      s.field = this.field(s.ways[s.ways.length - 1] ?? s.from);
    }
    this.measure();
    this.poke();
  }
  /** Routes the same waypoints again, after the robot type changed. */
  reroute() {
    const s = this.stroke;
    if (!s) return this.poke();
    const ways = s.ways;
    this.startAt(s.from);
    for (const w of ways) {
      const st = this.stroke!;
      const leg = st.field.path(w, true);
      if (!leg) {
        this.say(`A ${ROBOTS[this.routeType()].name} cannot get past here`, 'bad');
        break;
      }
      st.legs.push(leg);
      st.ways.push(w);
      st.field = this.field(w);
    }
    this.measure();
    this.poke();
  }
  /** Works out what the line so far, with the stretch under the cursor, costs the robot. */
  measure() {
    const s = this.stroke;
    const raw = s ? [...s.legs, ...(s.aim?.path ? [s.aim.path] : [])].flat() : [];
    this.railInfo = null;
    if (raw.length < 2) {
      this.strokeInfo = null;
      return;
    }
    const line = resample(raw, this.tool === 'rail' ? 2 : 3);
    if (this.tool === 'rail') {
      this.railInfo = planRail(this.sim, line);
      return this.poke();
    }
    const r = this.draft?.robot ? this.sim.robot(this.draft.robot) : null;
    const kit = r ?? { type: this.laneType, spare: false, cover: false };
    const load = this.draft && r ? kgOf(this.items()) / payload(r) : 0.5;
    this.measureLoss();
    this.strokeInfo = { survey: surveyLine(this.sim, kit, line, load), access: laneAccess(this.sim, line), type: kit.type, load };
    this.poke();
  }
  /** Kilometres of road a change to a lane would leave behind. */
  leaves = 0;
  private measureLoss() {
    this.leaves = 0;
    const s = this.stroke;
    const l = this.tool === 'edit' ? this.sim.lane(this.editLane!) : null;
    const end = s?.aim?.to ?? s?.ways[s.ways.length - 1];
    if (!l || !s || !end || !this.finishing()) return;
    const at = (p: { x: number; y: number }) => {
      let b = 0;
      let bd = 1e9;
      for (let i = 0; i < l.pts.length / 2; i++) {
        const d = Math.hypot(l.pts[2 * i] - p.x, l.pts[2 * i + 1] - p.y);
        if (d < bd) (bd = d), (b = i);
      }
      return b;
    };
    const [a, b] = [at(s.from), at(end)].sort((p, q) => p - q);
    const cell = this.sim.geo(l).cell;
    for (let i = a; i < b; i++) if (this.sim.road[cell[i]] > 0) this.leaves += l.step / 10;
  }
  private finishLane() {
    const s = this.stroke!;
    const sim = this.sim;
    const end = s.ways[s.ways.length - 1];
    if (this.tool === 'rail') {
      const w = addRail(sim, s.legs.flat(), s.from.node!, end.node!);
      this.cancelTool();
      if (typeof w === 'string') return this.say(w, 'bad');
      this.sel = { kind: 'rail', id: w.id };
      sfx('lane');
      return this.say('Line marked out. Haul the materials to the depot at each end and the crews lay track outward', 'good');
    }
    const line = smoothRoute(sim, s.legs.flat(), this.cost());
    this.leaves = 0;
    if (this.tool === 'edit') {
      const l = sim.lane(this.editLane!)!;
      const idx = (p: Snap) => {
        let b = 0;
        let bd = 1e9;
        for (let i = 0; i < l.pts.length / 2; i++) {
          const d = Math.hypot(l.pts[2 * i] - p.x, l.pts[2 * i + 1] - p.y);
          if (d < bd) {
            bd = d;
            b = i;
          }
        }
        return b;
      };
      const n = spliceLane(sim, l.id, line, idx(s.from), idx(end));
      this.cancelTool();
      if (n) this.sel = { kind: 'lane', id: n.id };
      sfx('lane');
      this.say('Lane changed. Robots will follow the new line', 'good');
      return;
    }
    const l = addLane(sim, line, s.from, end);
    sfx('lane');
    this.stroke = null;
    this.strokeInfo = null;
    this.tool = 'none';
    if (this.draft) {
      this.draft.laid = true;
      this.replan();
      if (this.needsLane()) {
        this.beginDraw();
        this.say('Lane added. The two ends are not joined yet, so keep going');
      }
    } else this.sel = { kind: 'lane', id: l.id };
    this.poke();
  }

  // Building ------------------------------------------------------------------------------------

  /** Pulls a building spot onto a lane close by, so the site needs no lane of its own. */
  /** Modules the next distribution centre will open with. */
  mods: Mods = { ...FIRST };
  siteSpot(x: number, y: number): { x: number; y: number; lane: string | null } {
    const reach = Math.max(SITE_REACH, 16 / this.cam.z);
    let best = { x, y, lane: null as string | null };
    let bd = reach;
    for (const l of this.sim.s.lanes) {
      if (l.retired) continue;
      for (let i = 0; i < l.pts.length; i += 2) {
        const d = Math.hypot(l.pts[i] - x, l.pts[i + 1] - y);
        if (d < bd) {
          bd = d;
          best = { x: l.pts[i], y: l.pts[i + 1], lane: l.id };
        }
      }
    }
    // Close enough already: leave it exactly where it was put.
    return bd < SITE_REACH * 0.8 ? { x, y, lane: best.lane } : best;
  }
  /** Cursor moved with the road or bridge tool in hand. */
  toolMove(x: number, y: number) {
    if (this.tool === 'bridge') {
      this.bridgePick = planBridge(this.sim, x, y, Math.max(3, 26 / this.cam.z));
      return;
    }
    if (this.tool !== 'road') return;
    let bd = this.roadStart ? 1e9 : Math.max(2, 26 / this.cam.z);
    let hit: { lane: string; i: number } | null = null;
    for (const l of this.sim.s.lanes) {
      if (l.retired || (this.roadStart && this.roadStart.lane !== l.id)) continue;
      for (let i = 0; i < l.pts.length / 2; i++) {
        const d = Math.hypot(l.pts[2 * i] - x, l.pts[2 * i + 1] - y);
        if (d < bd) (bd = d), (hit = { lane: l.id, i });
      }
    }
    if (!hit) {
      if (!this.roadStart) this.roadPick = null;
      return;
    }
    const l = this.sim.lane(hit.lane)!;
    // Before the first click the whole lane is offered, afterwards the stretch up to the cursor.
    const ia = this.roadStart ? this.roadStart.i : 0;
    const ib = this.roadStart ? hit.i : l.pts.length / 2 - 1;
    if (this.roadPick && this.roadPick.lane === l.id && this.roadPick.ia === ia && this.roadPick.ib === ib) return;
    this.roadPick = { lane: l.id, ia, ib, plan: planPave(this.sim, l, ia, ib) };
    this.poke();
  }
  roadStart: { lane: string; i: number } | null = null;
  /** Paves the picked stretch, or a whole lane. */
  paveNow(lane: string, ia: number, ib: number) {
    const e = pave(this.sim, lane, ia, ib);
    this.cancelTool();
    if (e) return this.say(e, 'bad');
    sfx('place');
    this.say('Road marked out in parts. Each part opens as soon as its materials arrive', 'good');
  }
  placeAt(x: number, y: number) {
    if (this.tool === 'road') {
      this.toolMove(x, y);
      const r = this.roadPick;
      if (!r) return this.say('Roads follow lanes. Click a lane');
      if (!this.roadStart) {
        const l = this.sim.lane(r.lane)!;
        let i = 0;
        let bd = 1e9;
        for (let k = 0; k < l.pts.length / 2; k++) {
          const d = Math.hypot(l.pts[2 * k] - x, l.pts[2 * k + 1] - y);
          if (d < bd) (bd = d), (i = k);
        }
        this.roadStart = { lane: r.lane, i };
        this.roadPick = null;
        this.toolMove(x, y);
        sfx('pick');
        return this.poke();
      }
      return this.paveNow(r.lane, r.ia, r.ib);
    }
    if (this.tool === 'bridge') {
      const b = bridgeAt(this.sim, x, y, Math.max(3, 26 / this.cam.z));
      if (typeof b === 'string') return this.say(b, 'bad');
      sfx('place');
      this.cancelTool();
      this.sel = { kind: 'struct', id: b.id };
      return offLane(this.sim, b) ? this.say('Bridge site marked, but no lane reaches it. Lay one to the marked bank') : this.say('Bridge site marked. Haul the materials to the bank', 'good');
    }
    if (this.tool === 'dc') {
      const at = this.siteSpot(x, y);
      const s = placeCentre(this.sim, at.x, at.y, this.mods);
      if (typeof s === 'string') return this.say(s, 'bad');
      sfx('place');
      this.cancelTool();
      this.sel = { kind: 'struct', id: s.id };
      return this.say(at.lane ? 'Centre marked out. Haul the materials to it' : 'Centre marked out, but no lane reaches it. Lay one to it first', at.lane ? 'good' : undefined);
    }
    if (this.tool !== 'generator' && this.tool !== 'shelter') return;
    const at = this.siteSpot(x, y);
    const err = buildAt(this.sim, this.tool, at.x, at.y);
    if (err) return this.say(err, 'bad');
    sfx('place');
    const st = this.sim.s.structs[this.sim.s.structs.length - 1];
    this.cancelTool();
    this.sel = { kind: 'struct', id: st.id };
    if (railSide(this.sim, st)) return this.say('Site marked beside the track. Its crews bring the materials from the bases at either end', 'good');
    this.say(at.lane ? 'Site marked. Now haul the materials to it' : 'Site marked away from any lane. It needs a lane of its own before you can supply it', 'good');
  }
}

export const game = new Game();
