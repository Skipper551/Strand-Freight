import { FIRST, placeCentre } from './sim/centre';
import { bridgeAt, pave, planBridge, planPave, type Part } from './sim/build';
import { alerts, offLane, type Act, type Alert } from './sim/alerts';
import { addRail, railSide, isStation, planRail, railBed, railCost, type RailPlan } from './sim/rail';
import { addGroup, addLane, addStanding, buildAt, KNOWN_AT, knows, removeLane, removeStanding, rescue, restoreLane, sendHaul, snapTo, spliceLane, standingOpen, staff, type Snap } from './sim/commands';
import { Builder, setBot } from './sim/bot';
import { alongs, pack, planBoth, planTrip, rankSources, type Along, type TripPlan } from './sim/dispatch';
import { laneAccess, laneTrouble, surveyLine, surveySpans, type Survey, type Trouble } from './sim/explain';
import { GOODS, kgOf, type GoodId } from './sim/goods';
import { laneGeo, resample } from './sim/lanes';
import { isFree } from './sim/robots';
import { batteryCap, payload, ROBOT_TYPES, ROBOTS } from './sim/robotTypes';
import { sectionOf, spansOf, type Section } from './sim/section';
import { robotCost, RouteField, routeThrough, smoothRoute, type Pt } from './sim/route';
import { deserialize, serialize } from './sim/save';
import { WayFinder, type Way } from './sim/ways';
import { SITE_REACH } from './sim/graph';
import { newGame, type Sim } from './sim/sim';
import { H, W } from './sim/terrain';
import type { Item, Lane, Order, Robot, RobotType, Mods } from './sim/types';
import { flows } from './sim/flow';
import { accept, ASKS, type AskKind, dropPlan, expand, planName, promised } from './sim/growth';
import { sfx } from './ui/audio';

export type Sel = { kind: 'place' | 'robot' | 'struct' | 'lane' | 'rail' | 'train' | 'camp' | 'bt' | 'good'; id: string } | null;
export type Tool = 'none' | 'draw' | 'edit' | 'generator' | 'shelter' | 'road' | 'bridge' | 'rail' | 'dc' | 'connect' | 'target';
export type Tab = 'orders' | 'fleet' | 'routine' | 'log';
/** What the map puts forward. */
export type Lens = 'routes' | 'power' | 'rain' | 'threat' | 'wear';
/** Width of the dock, and what the other fixed parts take from the map. */
export const DOCK = 60;
const DRAWER = 344;
const INSPECTOR = 372;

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
  /** place that gets something on the way out, or nothing */
  along?: string;
  /** how much of a full mixed load to take, in quarters */
  quarters?: number;
}
/** How long the ways to choose from stay when the pointer is on none of them. */
const LINGER = 700;
/** A lane being laid out: fixed waypoints, and the router's line between them. */
export interface Stroke {
  from: Snap;
  ways: Snap[];
  /** routed line for each finished stretch */
  legs: Pt[][];
  field: RouteField;
  /** where the cursor is, and the way there from the last waypoint */
  aim: { to: Snap; path: Pt[] | null; state: 'ok' | 'wait' | null } | null;
  /** other ways to the same end, looked for once the pointer rests on it */
  finder: WayFinder | null;
  /** which of them is picked, and since when the pointer has been on the end or off all of them */
  pick: number;
  rest: number;
  left: number;
  over: Pt | null;
}

/** Your network and the one a bot started are kept apart, so watching never costs you anything. */
export type Slot = 'mine' | 'bot';
// Version 1 lives on the same site and has its own saves under other names. This version only ever reads those.
const KEYS: Record<Slot, string> = { mine: 'strand-freight-2.save', bot: 'strand-freight-2.bot' };
const PREFS = 'strand-freight-2.prefs';
const FIRST_VERSION = 'strand-freight.save';
export const SPEEDS = [0, 1, 3, 8, 20];

class Game {
  sim!: Sim;
  screen: 'title' | 'play' = 'title';
  speed = 1;
  lastSpeed = 1;
  sel: Sel = null;
  tool: Tool = 'none';
  tab: Tab | null = null;
  /** the building tools are out */
  building = false;
  lens: Lens = 'routes';
  /** centre whose standing orders are being set by clicking places */
  hub = '';
  /** robot that will take the next place clicked */
  sender = '';
  /** where a change to a lane would rejoin it, when the game suggested one */
  rejoin: Pt | null = null;
  /** robot the view stays with */
  follow = '';
  /** which part of the fleet drawer is open */
  fleetView: 'cells' | 'table' | 'yard' = 'cells';
  /** standing order with its controls open */
  openOrder = '';
  draft: Draft | null = null;
  plan: (TripPlan & { first?: TripPlan }) | null = null;
  planSurvey: Survey | null = null;
  stroke: Stroke | null = null;
  strokeInfo: { survey: Survey; access: Record<RobotType, string>; type: RobotType; load: number; section: Section } | null = null;
  planSection: Section | null = null;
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
  /** good whose expansion a place's panel should open on */
  expandFor: GoodId | null = null;
  toast: { text: string; tone: 'info' | 'bad' | 'good'; at: number; back?: () => void } | null = null;
  help = false;
  menu = false;
  sound = true;
  music = true;
  /** The card for the day the last place joins. */
  finale = false;
  cam = { x: W / 2, y: H / 2, z: 3 };
  /** Where the view is headed. With ms it takes that long and eases in and out, otherwise it hurries there. */
  camTo: { x: number; y: number; z?: number; ms?: number; from?: { x: number; y: number; z: number; t: number }; fit?: boolean } | null = null;
  slot: Slot = 'mine';
  /** when the player last moved the view or clicked on the map */
  touchedAt = 0;
  /** whether the view goes along with what the bot does */
  tour = true;
  finaleAt = 0;
  /** how fast things ran before the last card slowed them down */
  private finaleSpeed = 1;
  endFinale() {
    this.finale = false;
    if (this.speed === 1 && this.finaleSpeed > 1) this.setSpeed(this.finaleSpeed);
    this.poke();
  }
  private bot: Builder | null = null;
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
      this.music = p.music ?? true;
    } catch {
      this.storageOk = false;
    }
    this.sim = newGame(Math.floor(Math.random() * 1e6));
  }
  savePrefs() {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ sound: this.sound, music: this.music }));
    } catch {
      this.storageOk = false;
    }
  }
  hasSave(slot: Slot = 'mine') {
    try {
      return !!localStorage.getItem(KEYS[slot]);
    } catch {
      return false;
    }
  }
  save(quiet = true) {
    if (this.screen !== 'play') return;
    try {
      localStorage.setItem(KEYS[this.slot], serialize(this.sim));
      this.storageOk = true;
      if (!quiet) this.say('Saved in this browser', 'good');
    } catch {
      if (this.storageOk || !quiet) this.say('This browser would not store the save. The game goes on, but will not be kept', 'bad');
      this.storageOk = false;
    }
    this.savedAt = performance.now();
  }
  load(slot: Slot = 'mine'): boolean {
    try {
      const t = localStorage.getItem(KEYS[slot]);
      if (!t) return false;
      this.enter(deserialize(t), slot);
      this.speed = 0;
      this.lastSpeed = 1;
      return true;
    } catch (e) {
      console.error(e);
      this.say('The saved game could not be read', 'bad');
      return false;
    }
  }
  /** A network saved in version 1 that can be copied here. The original stays as it is. */
  hasOld() {
    try {
      return !this.hasSave() && !!localStorage.getItem(FIRST_VERSION);
    } catch {
      return false;
    }
  }
  bringOver() {
    try {
      localStorage.setItem(KEYS.mine, localStorage.getItem(FIRST_VERSION)!);
    } catch {
      return this.say('This browser does not let the game save anything', 'bad');
    }
    this.load();
  }
  start(seed: number, slot: Slot = 'mine') {
    this.enter(newGame(seed), slot);
    this.speed = 1;
    // Both ends of the first delivery have to be in sight, wherever this region put them.
    const [h, ...rest] = this.sim.s.places;
    const near = rest.reduce((a, b) => (Math.hypot(b.x - h.x, b.y - h.y) < Math.hypot(a.x - h.x, a.y - h.y) ? b : a));
    this.show([h, near], 13, 150);
    if (this.camTo) Object.assign(this.cam, { x: this.camTo.x, y: this.camTo.y, z: this.camTo.z ?? 13 });
    this.camTo = null;
    this.introAt = performance.now();
  }
  /** Opens the network the bot looks after, or gives it a new one. */
  watchBot(seed: number | null) {
    if (seed !== null || !this.load('bot')) this.start(seed ?? Math.floor(Math.random() * 1e6), 'bot');
    this.setBot(true);
    this.speed = this.lastSpeed = 3;
    this.tour = true;
    this.touchedAt = 0;
    this.poke();
  }
  get botOn() {
    return !!this.sim.s.bot?.on;
  }
  setBot(on: boolean) {
    setBot(this.sim, on);
    this.bot = on ? new Builder(this.sim) : null;
    this.touchedAt = performance.now();
    if (on) this.closeDraft(), this.cancelTool(), (this.building = false), (this.soDraft = null);
    else this.camTo = null;
    this.poke();
  }
  toggleBot() {
    const on = !this.botOn;
    this.setBot(on);
    this.say(on ? 'The bot plays from here. It takes nothing of yours away, and you can take over at any time' : 'You have the controls. What the bot built and set up stays', 'good');
  }
  private enter(sim: Sim, slot: Slot) {
    this.sim = sim;
    this.slot = slot;
    this.bot = sim.s.bot?.on ? new Builder(sim) : null;
    this.screen = 'play';
    this.sel = null;
    this.tool = 'none';
    this.draft = null;
    this.stroke = null;
    this.plan = null;
    this.menu = false;
    this.finale = false;
    this.moment = null;
    this.focusGroup = null;
    this.soDraft = null;
    this.picked.clear();
    this.tab = null;
    this.building = false;
    this.lens = 'routes';
    this.forecast = 0;
    this.follow = '';
    this.openOrder = '';
    const h = sim.s.places[0];
    this.cam = { x: h.x + 16, y: h.y, z: 13 };
    this.camTo = null;
    this.savedAt = performance.now();
    this.poke();
  }

  /** One line at the bottom. With `back` it stays longer and offers to undo what was just done. */
  say(text: string, tone: 'info' | 'bad' | 'good' = 'info', back?: () => void) {
    this.toast = { text, tone, at: performance.now(), back };
    if (tone === 'bad') sfx('deny');
    this.poke();
  }

  /** News shown large for a few seconds. */
  moment: { title: string; text: string; at: number; bad?: boolean } | null = null;
  tell(title: string, text: string, bad = false) {
    this.moment = { title, text, at: performance.now(), bad };
    this.poke();
  }
  /** The last place has joined: step back to see the whole network, and show what it took. */
  celebrate() {
    this.finale = true;
    this.finaleSpeed = this.speed;
    this.finaleAt = performance.now();
    this.sel = null;
    this.tab = null;
    this.building = false;
    if (this.speed > 1) this.speed = 1;
    const on = this.sim.s.places;
    const xs = on.map((q) => q.x);
    const ys = on.map((q) => q.y);
    const [w, h] = [Math.max(...xs) - Math.min(...xs) + 60, Math.max(...ys) - Math.min(...ys) + 60];
    const z = Math.min((innerWidth - DOCK) / w, (innerHeight - 330) / h);
    // The card covers the lower part of the screen, so the region sits above it.
    this.camTo = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 + 120 / z, z };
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
  advance(dt: number, budget = 24, most = 0.1): number {
    if (this.screen !== 'play' || this.speed === 0 || this.menu || this.help) return this.acc;
    this.acc += Math.min(dt, most) * 10 * this.speed;
    const t0 = performance.now();
    while (this.acc >= 1) {
      this.sim.step();
      if (this.bot && this.sim.s.tick % 300 === 0) this.bot.act();
      this.acc -= 1;
      // Never let a slow machine spiral: drop time instead of falling behind.
      if (performance.now() - t0 > budget) {
        this.acc = Math.min(this.acc, 1);
        break;
      }
    }
    if (performance.now() - this.savedAt > 30000) this.save();
    return this.acc;
  }

  // What is open, and the part of the map it leaves free ------------------------------------------

  private list: Alert[] = [];
  private listAt = -1;
  /** Things that need attention. Worked out once per moment, however many panels ask. */
  alerts(): Alert[] {
    const at = this.sim.s.tick + this.sim.version * 1e7;
    if (at !== this.listAt) (this.listAt = at), (this.list = alerts(this.sim));
    return this.list;
  }
  tray(): 'send' | 'lane' | 'build' | 'note' | 'bot' | null {
    if (this.draft) return 'send';
    if (this.tool === 'draw' || this.tool === 'edit') return 'lane';
    if (this.tool === 'connect' || this.tool === 'target') return 'note';
    return this.building || this.tool !== 'none' ? 'build' : this.botOn && !this.finale && !this.sel ? 'bot' : null;
  }
  /** the one good the list of orders is about, or all of them */
  ordersOf: GoodId | null = null;
  toggleTab(t: Tab) {
    this.tab = this.tab === t ? null : t;
    this.ordersOf = null;
    if (this.tab && innerWidth < 1360 && this.tray() && this.tray() !== 'bot') (this.draft = null), (this.building = false), this.cancelTool();
    if (this.tab !== 'routine') this.soDraft = null;
    else if (!this.sim.s.standing.length && standingOpen(this.sim)) return this.openStanding();
    this.poke();
  }
  private makeRoom() {
    if (innerWidth < 1400) this.tab = null;
  }
  toggleBuild() {
    const on = this.building || (this.tray() === 'build');
    this.draft = null;
    this.sel = null;
    this.cancelTool();
    this.building = !on;
    if (!on) this.makeRoom();
    this.poke();
  }
  /** The part of the screen that nothing covers. */
  free(edge = false) {
    const t = this.tray();
    // The list of alerts covers the top left corner of the map.
    const rows = edge ? 0 : Math.min(t ? 1 : 3, this.alerts().length);
    return {
      x0: DOCK + (this.tab ? DRAWER : 0),
      y0: 48 + (rows > 1 ? rows * 26 : 0),
      x1: innerWidth - (this.sel && !t ? INSPECTOR : 0),
      y1: innerHeight - 40 - (t === 'send' || t === 'lane' ? (innerHeight < 801 ? 232 : 292) : t ? 176 : 0),
    };
  }
  /** Moves the view so that all of these are in the free part of the map. */
  show(pts: Pt[], closest = this.cam.z, room = 70) {
    if (!pts.length) return;
    const f = this.free();
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [ax, bx, ay, by] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const z = Math.min(closest, Math.max(1.6, Math.min((f.x1 - f.x0 - 2 * room) / (bx - ax + 2), (f.y1 - f.y0 - 2 * room) / (by - ay + 2))));
    this.camTo = { x: (ax + bx) / 2 - ((f.x0 + f.x1) / 2 - innerWidth / 2) / z, y: (ay + by) / 2 - ((f.y0 + f.y1) / 2 - innerHeight / 2) / z, z };
  }
  /** Moves the view only as far as it takes to bring a spot out from under a panel. */
  nudge(p: Pt, room = 60) {
    const f = this.free();
    const { x, y, z } = this.cam;
    const sx = (p.x - x) * z + innerWidth / 2;
    const sy = (p.y - y) * z + innerHeight / 2;
    const dx = Math.min(0, sx - f.x0 - room) + Math.max(0, sx - f.x1 + room);
    const dy = Math.min(0, sy - f.y0 - room) + Math.max(0, sy - f.y1 + room);
    if (dx || dy) this.camTo = { x: x + dx / z, y: y + dy / z };
  }
  /** Brings places out from under a panel that has just opened, so that a lane can end there. */
  private uncover() {
    const f = this.free();
    const { x, y, z } = this.camTo ? { ...this.cam, ...this.camTo } : this.cam;
    const at = (p: Pt) => [(p.x - x) * z + innerWidth / 2, (p.y - y) * z + innerHeight / 2];
    const seen = this.sim.s.places.filter((p) => {
      const [sx, sy] = at(p);
      return sx > f.x0 && sx < f.x1 && sy > 48 && sy < innerHeight - 40;
    });
    const low = Math.max(0, ...seen.map((p) => at(p)[1] + 44 - f.y1));
    if (!low) return;
    // Moving the map is enough as long as nothing leaves at the top. Otherwise it takes a step back as well.
    if (seen.every((p) => at(p)[1] - low > f.y0 + 30)) this.camTo = { x, y: y + low / z, z };
    else this.show(seen, z, 46);
  }
  /** Goes to the next thing that needs attention. */
  private lastSignal = '';
  nextSignal() {
    const l = this.alerts();
    if (!l.length) {
      const f = flows(this.sim).filter((q) => q.used && q.days < 1).sort((a, b) => a.days - b.days)[0];
      if (!f) return this.say('Nothing needs you right now', 'good');
      this.select({ kind: 'good', id: f.good }, true);
      return this.say(`Nothing is urgent. ${GOODS[f.good].name} would run out first`);
    }
    const i = l.findIndex((a) => a.key === this.lastSignal);
    this.openAlert(l[(i + 1) % l.length]);
  }
  openAlert(a: Alert) {
    this.lastSignal = a.key;
    this.cancelTool();
    this.building = false;
    if (a.ref) this.select({ kind: this.kindOf(a.ref), id: a.ref }, true);
    else if (a.act) this.act(a.act);
    if (a.refs && a.refs.length > 1 && a.ref && GOODS[a.ref as GoodId]) this.show(a.refs.map((r) => this.locate(r)!).filter(Boolean), 6);
    this.poke();
  }
  /** Does what an alert suggests. */
  act(a: Act) {
    const sim = this.sim;
    switch (a.do) {
      case 'help': {
        const e = rescue(sim, a.id!);
        return this.say(e || `Help is on its way to ${sim.robot(a.id!)!.name}`, e ? 'bad' : 'good');
      }
      case 'change':
        return this.detour(a.id!);
      case 'reach': {
        const n = this.locate(a.id!);
        if (!n) return;
        this.sel = null;
        this.beginDraw();
        this.startAt({ node: a.id!, lane: null, x: n.x, y: n.y });
        this.nudge(n, 120);
        return this.poke();
      }
      case 'good':
        return this.select({ kind: 'good', id: a.good! }, true);
      case 'fleet':
        this.fleetView = a.label === 'Assemble' ? 'yard' : 'cells';
        this.tab = 'fleet';
        this.sel = null;
        return this.poke();
      case 'staff':
        return this.staff(a.id!);
      case 'expand':
        this.select({ kind: 'place', id: a.id! }, true);
        this.expandFor = a.good!;
        return this.poke();
      case 'asks':
        this.tab = 'orders';
        this.ordersOf = null;
        this.sel = null;
        return this.poke();
      case 'order':
        return this.openStanding(a.id!, a.to!, a.good!);
      case 'first': {
        const o = sim.s.standing.find((q) => q.id === a.id);
        if (!o) return;
        (o.priority = 3), (o.level = 1), (o.paused = false);
        return this.say(`${sim.nameOf(o.a)} to ${sim.nameOf(o.b)} goes first now`, 'good');
      }
      case 'crews':
      case 'routine':
        this.tab = 'routine';
        this.sel = null;
        if (a.id) this.openOrder = a.id;
        return this.poke();
      case 'send':
        return this.sourcesFor(a.id!, a.good ?? null).length ? this.openDraft(a.id!, a.good ?? null, 99) : this.say('Nobody on the network can spare what it needs', 'bad');
      case 'generator':
        return this.useTool('generator');
      default:
    }
  }
  /** Starts an expansion, and shows the place so its materials can be sent. */
  expand(id: string, key: string) {
    const e = expand(this.sim, id, key);
    if (e) return this.say(e, 'bad');
    const p = this.sim.place(id)!;
    this.select({ kind: 'place', id }, true);
    sfx('lane');
    this.say(`${planName(p.plan!)} for ${p.name}. Standing orders bring what they can, and you can send the rest`, 'good');
  }
  promise(id: string) {
    const e = accept(this.sim, id);
    if (e) return this.say(e, 'bad');
    const p = promised(this.sim)!;
    sfx('lane');
    this.say(`Promised. ${ASKS[p.plan!.what as AskKind].name} for ${p.name}, and the clock is running`, 'good');
  }
  callOff(id: string) {
    const p = this.sim.place(id)!;
    const text = p.plan!.kind === 'ask' ? '' : `Called off. The materials went into the stores of ${p.name}`;
    dropPlan(this.sim, id);
    if (text) this.say(text);
    this.poke();
  }
  /** Sends the robots nobody is using to work in a group. */
  staff(id: string) {
    const n = staff(this.sim, id);
    const q = this.sim.s.groups.find((c) => c.id === id)!;
    sfx('lane');
    this.say(n ? `${n} robot${n > 1 ? 's' : ''} now work${n > 1 ? '' : 's'} for ${q.name}` : 'Every robot has work already', n ? 'good' : 'bad');
    this.poke();
  }
  /** Opens a lane at its worst stretch with both ends of a way around it already set. */
  detour(id: string) {
    const l = this.sim.lane(id);
    if (!l) return;
    const t = laneTrouble(this.sim, l, this.laneType) ?? laneTrouble(this.sim, l);
    const ends = t && this.wayAround(l, t);
    if (t && !ends) {
      this.select({ kind: 'lane', id }, true);
      return this.say(t.kind === 'mule' ? 'No way around is open to every robot that uses this lane. Lay a second lane past the camp instead' : 'No robot can get around that stretch from here. Lay another lane to it instead', 'bad');
    }
    this.sel = null;
    this.beginEdit(id);
    if (ends && ends[2] !== this.laneType) (this.lent = this.laneType), (this.laneType = ends[2]);
    if (!ends) return this.show(this.linePts(l.pts), 8);
    const [a, b] = ends;
    this.startAt({ node: null, lane: id, ...a });
    this.rejoin = b;
    this.show([a, b], 14, 130);
    this.aimAt(b.x, b.y);
    this.poke();
  }
  /** Kinds of robot the player owns that can use a lane from end to end. */
  private usersOf(l: Lane): RobotType[] {
    const acc = laneAccess(this.sim, l);
    return ROBOT_TYPES.filter((k) => !acc[k] && this.sim.s.robots.some((r) => r.type === k));
  }
  /**
   * Two points of a lane with a way between them that keeps clear of the trouble, closest first, and the robot to route
   * it for. Whoever can use the lane now must still be able to afterwards.
   */
  private wayAround(l: Lane, t: Trouble): [Pt, Pt, RobotType] | null {
    const keep = this.usersOf(l);
    if (t.kind === 'block' || !keep.length) keep.push(this.laneType);
    // What the pickiest of them can use will often do for the rest, so it is tried first.
    for (const k of [...ROBOT_TYPES].reverse()) {
      if (!keep.includes(k)) continue;
      const way = this.wayFor(l, t, k, keep);
      if (way) return way;
    }
    return null;
  }
  private wayFor(l: Lane, t: Trouble, type: RobotType, keep: RobotType[]): [Pt, Pt, RobotType] | null {
    const sim = this.sim;
    const n = l.pts.length / 2;
    const pt = (i: number) => ({ x: l.pts[2 * i], y: l.pts[2 * i + 1] });
    const risk = (cells: number[]) => cells.reduce((a, c) => a + sim.muleAt(c), 0);
    const was = risk([...sim.geo(l).cell.slice(t.from, t.to + 1)]) * l.step;
    let last = '';
    const cost = robotCost(sim, type);
    let best: { ends: [Pt, Pt]; risk: number } | null = null;
    for (const pad of [10, 24, 45, 80]) {
      const [i, j] = [Math.max(0, t.from - pad), Math.min(n - 1, t.to + pad)];
      if (last === `${i}/${j}`) break;
      last = `${i}/${j}`;
      const way = routeThrough(sim, [pt(i), pt(j)], cost);
      if (!way || way.length < 2) continue;
      const line = resample(smoothRoute(sim, way, cost), 3);
      const acc = laneAccess(sim, line);
      if (keep.some((k) => acc[k])) continue;
      if (t.kind !== 'mule') return [pt(i), pt(j), type];
      // The first way that keeps well clear will do. Failing that, the one that goes least near them.
      const now = risk([...laneGeo(sim.terrain, line).cell]) * line.step;
      if (now < (best?.risk ?? was * 0.5)) best = { ends: [pt(i), pt(j)], risk: now };
      if (now < was * 0.08) break;
    }
    if (best && best.risk >= was * 0.08) this.say('This way still passes the edge of their ground. Click further out to keep clear of it');
    return best && [...best.ends, type];
  }
  private linePts(pts: number[]): Pt[] {
    const out: Pt[] = [];
    for (let i = 0; i < pts.length; i += 2) out.push({ x: pts[i], y: pts[i + 1] });
    return out;
  }
  /** Accepts the way around that the game suggested. */
  takeDetour() {
    const b = this.rejoin;
    if (!b) return;
    this.aimAt(b.x, b.y);
    this.clickAt(b.x, b.y);
  }

  select(s: Sel, focus = false) {
    if (s && this.building) this.building = false;
    this.follow = '';
    this.expandFor = null;
    this.sel = s;
    this.draft = null;
    this.plan = null;
    if (this.tool !== 'none') this.cancelTool();
    const p = s && s.kind !== 'good' ? this.locate(s.id) : null;
    if (p && focus) this.show([p], Math.max(this.cam.z, 8));
    else if (p && s!.kind !== 'lane' && s!.kind !== 'rail') this.nudge(p);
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
    if (GOODS[id as GoodId]) return 'good';
    return this.sim.place(id) ? 'place' : id[0] === 'r' ? 'robot' : id[0] === 'l' ? 'lane' : id[0] === 'w' ? 'rail' : id[0] === 't' ? 'train' : id[0] === 'm' ? 'camp' : id[0] === 'z' ? 'bt' : 'struct';
  }

  // Dispatching ---------------------------------------------------------------------------------

  sourcesFor(dst: string, g: GoodId | null, qty = 1) {
    return rankSources(this.sim, dst, g, qty).map((id) => this.sim.place(id)!);
  }
  /** Opens the send form for an order, or the place itself when nobody has any to spare. */
  openOrderCard(o: Order) {
    const left = o.qty - o.done;
    const way = Math.min(this.sim.due(o.node, o.good), left);
    if (this.sourcesFor(o.node, o.good, left).length) return this.openDraft(o.node, o.good, left - way > 0 ? left - way : left, o.id);
    this.select({ kind: 'good', id: o.good });
    this.say(`No connected place can spare ${GOODS[o.good].name.toLowerCase()} right now`);
  }
  openDraft(dst: string, good: GoodId | null, qty: number, order?: string, robot?: string) {
    const src = this.sourcesFor(dst, good, qty)[0]?.id ?? null;
    this.draft = { dst, src, good, qty: Math.max(1, Math.ceil(qty)), robot: null, order };
    this.sel = null;
    this.building = false;
    this.makeRoom();
    this.cancelTool();
    this.draft.robot = robot ?? this.ableRobot() ?? this.bestRobot();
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
    if (a && b) this.show([a, b], Math.max(this.cam.z, 5), 90);
  }
  /** Collects from another place, when it has what is asked for. */
  setSource(id: string) {
    const d = this.draft;
    if (!d || id === d.dst) return;
    if (!this.sourcesFor(d.dst, d.good).some((p) => p.id === id)) return this.say(`${this.sim.nameOf(id)} has ${d.good ? `no ${GOODS[d.good].name.toLowerCase()}` : 'nothing it needs'} to spare`);
    d.src = id;
    d.along = undefined;
    this.fit();
    this.replan();
    this.frame();
    sfx('pick');
    if (this.needsLane() && d.robot) this.beginDraw();
    this.poke();
  }
  /** Working robots, those closest to finishing first, with a rough time for each. */
  nextFree(): { r: Robot; min: number }[] {
    const sim = this.sim;
    return sim.s.robots
      .filter((r) => r.job && r.state !== 'stranded')
      .map((r) => {
        let d = 0;
        r.legs.forEach((l, i) => (d += Math.abs(l.b - (i === 0 && !r.at ? r.s : l.a)) * (sim.lane(l.lane)?.step ?? 1)));
        const j = r.job!;
        if (j.kind === 'haul' && j.phase === 'toSrc' && j.src) {
          const a = sim.node(j.src);
          const b = sim.node(j.dst);
          if (a && b) d += Math.hypot(a.x - b.x, a.y - b.y) * 1.25;
        }
        return { r, min: d / (ROBOTS[r.type].speed * 0.62) + 8 };
      })
      .sort((a, b) => a.min - b.min);
  }
  /** Raises every standing order that brings this to a place, so the next free robots go there. */
  putFirst(dst: string, good: GoodId | null) {
    const list = this.sim.s.standing.filter((o) => (o.b === dst || (o.both && o.a === dst)) && (!o.good || !good || o.good === good));
    if (!list.length) return this.openStanding(undefined, dst);
    for (const o of list) (o.priority = 3), (o.paused = false), (o.level = 1);
    this.say(`Standing orders to ${this.sim.nameOf(dst)} go first now`, 'good');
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
  /** Starts a standing order. Ends that are not given yet are clicked on the map. */
  openStanding(a = '', b = '', good: GoodId | '' = '') {
    const sim = this.sim;
    if (!standingOpen(sim)) return this.say('Standing orders open up once a first settlement joins the network');
    if (!sim.s.groups.length) addGroup(sim, 'Couriers');
    if (!a && b) [a, b] = [b, ''];
    this.draft = null;
    this.sel = null;
    this.building = false;
    this.cancelTool();
    this.soDraft = { a, b, good, group: sim.s.groups[0].id, both: !good };
    this.tab = 'routine';
    this.poke();
  }
  /** A place clicked while a standing order is being set up. */
  pickEnd(id: string) {
    const d = this.soDraft!;
    if (!this.sim.place(id)) return;
    if (!knows(this.sim, id)) return this.say(`${this.sim.nameOf(id)} takes regular traffic after ${KNOWN_AT} crates delivered by hand`);
    if (!d.a || (d.a && d.b)) (d.a = id), (d.b = '');
    else if (d.a !== id) d.b = id;
    sfx('pick');
    this.poke();
  }
  confirmStanding() {
    const d = this.soDraft;
    if (!d) return;
    if (!d.a || !d.b) return this.say('Click the two places it should run between');
    const r = addStanding(this.sim, d.a, d.b, d.group, d.good || null, d.both);
    if (typeof r === 'string') return this.say(r, 'bad');
    this.soDraft = null;
    this.openOrder = r.id;
    sfx('lane');
    const idle = this.sim.s.robots.filter((q) => q.group === d.group).length;
    this.say(idle ? 'Standing order set. The group will keep it going' : 'Standing order set. Now put some robots in the group, from the fleet', 'good');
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
    const all = r && d.src ? pack(this.sim, r, d.src, d.dst, null).items : [];
    const part = (d.quarters ?? 4) / 4;
    return part < 1 ? all.map((i) => ({ ...i, qty: Math.floor(i.qty * part + 0.5) })).filter((i) => i.qty > 0) : all;
  }
  replan() {
    const d = this.draft;
    this.plan = null;
    this.planSurvey = null;
    this.planSection = null;
    if (!d || !d.src || !d.robot) return;
    const r = this.sim.robot(d.robot);
    if (!r || !this.items().length) return;
    this.plannedAt = this.sim.min;
    // Something for the way out, when the robot has to walk to the load anyway.
    this.extras = alongs(this.sim, r, d.src);
    if (this.takesAlong && d.along === undefined) d.along = this.extras[0]?.dst;
    const along = this.carry();
    const plan: TripPlan & { first?: TripPlan } = along ? planBoth(this.sim, r, along, d.src, d.dst, this.items()) : planTrip(this.sim, r, d.src, d.dst, this.items());
    this.plan = plan;
    const to = plan.toDst;
    if (!to) return;
    // The whole trip, as the figures count it: out with something, on to the load, and there with it.
    const load = kgOf(this.items()) / payload(r);
    const s = this.sim;
    const out = plan.first?.toDst;
    const spans = [
      ...(out ? spansOf(s, out.legs, kgOf(along!.items) / payload(r)) : []),
      ...(plan.toSrc ? spansOf(s, plan.toSrc.legs, 0, out ? s.nameOf(along!.dst) : undefined) : []),
      ...spansOf(s, to.legs, load, out || plan.toSrc ? s.nameOf(d.src) : undefined),
    ];
    this.planSurvey = surveySpans(s, r, spans, load);
    this.planSection = sectionOf(s, r, spans, load, r.battery, [...(out?.stops ?? []), ...(plan.toSrc?.stops ?? []), ...to.stops]);
  }
  /** Loads the robot could carry on its way out, best first. */
  extras: Along[] = [];
  /** Whether the last choice was to take something along. It stays that way for the next load. */
  private takesAlong = false;
  private plannedAt = 0;
  carry(): Along | undefined {
    return this.draft?.along ? this.extras.find((a) => a.dst === this.draft!.along) : undefined;
  }
  setAlong(dst: string) {
    this.draft!.along = dst;
    this.takesAlong = !!dst;
    this.replan();
    this.poke();
  }
  /** Stock and batteries move on while the form is open, so the plan follows. */
  keepUp() {
    const d = this.draft;
    if (!d || (this.sim.min - this.plannedAt < 6 && !(d.good && d.qty > this.maxQty()))) return;
    this.fit();
    this.replan();
    this.plannedAt = this.sim.min;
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
    const err = sendHaul(this.sim, d.robot, d.src, d.dst, this.items(), o?.due, this.carry());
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
  /** the player's own choice, while a suggested way is planned for another robot */
  private lent: RobotType | null = null;
  /** Kinds of robot that use the lane being changed and could not use it afterwards. */
  shutOut(): RobotType[] {
    const l = this.tool === 'edit' ? this.sim.lane(this.editLane!) : null;
    return l && this.strokeInfo ? this.usersOf(l).filter((k) => this.strokeInfo!.access[k]) : [];
  }
  setLaneType(t: RobotType) {
    this.lent = null;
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
  /** Lets places be joined to a centre by clicking them. */
  beginConnect(id: string) {
    this.sel = null;
    this.draft = null;
    this.building = false;
    this.cancelTool();
    if (!standingOpen(this.sim)) return this.say('Standing orders open up once a first settlement joins the network');
    this.tool = 'connect';
    this.hub = id;
    this.show(this.sim.s.places.filter((p) => knows(this.sim, p.id)), 8, 60);
    this.poke();
  }
  hubLinks() {
    return this.sim.s.standing.filter((o) => o.a === this.hub || o.b === this.hub);
  }
  /** Switches the standing order between the centre and a place on or off. */
  toggleLink(id: string) {
    const sim = this.sim;
    if (id === this.hub || !sim.place(id)) return;
    const on = this.hubLinks().filter((o) => o.a === id || o.b === id);
    if (on.length) {
      for (const o of on) removeStanding(sim, o.id);
      this.say(`${sim.nameOf(id)} no longer trades with ${sim.nameOf(this.hub)}`);
    } else {
      if (!sim.s.groups.length) addGroup(sim, 'Couriers');
      const crew = sim.s.groups.find((q) => q.home === this.hub) ?? sim.s.groups[0];
      const r = addStanding(sim, this.hub, id, crew.id, null, true);
      if (typeof r === 'string') return this.say(r, 'bad');
      this.say(`${sim.nameOf(id)} connected, looked after by ${crew.name}`, 'good');
    }
    sfx('pick');
    this.poke();
  }
  /** Sends the picked robot to a place, with whatever that place lacks most. */
  sendRobot(dst: string) {
    const r = this.sender;
    if (!this.sourcesFor(dst, null).length) return this.say(`Nothing ${this.sim.nameOf(dst)} needs can be spared right now`);
    this.openDraft(dst, null, 1, undefined, r);
  }
  /** A mixed load of what a place lacks most. */
  supply(id: string) {
    if (this.sourcesFor(id, null).length) this.openDraft(id, null, 1);
    else this.say('Nothing it needs can be spared right now');
  }
  toggleFollow() {
    const s = this.sel;
    if (!this.follow && (s?.kind === 'robot' || s?.kind === 'train')) this.follow = s.id;
    else this.follow = '';
    this.poke();
  }
  /** Steps back out of whatever is open, one thing at a time. */
  back() {
    if (this.finale) this.endFinale();
    else if (this.menu || this.help) this.menu = this.help = false;
    else if (this.stroke && !this.rejoin && (this.stroke.ways.length || !this.draft)) return this.undoStroke();
    else if (this.draft) return this.closeDraft();
    else if (this.tool !== 'none') return this.cancelTool();
    else if (this.soDraft) this.soDraft = null;
    else if (this.sel) return this.select(null);
    else if (this.building) this.building = false;
    else if (this.tab) this.tab = null;
    else this.forecast = 0;
    this.poke();
  }
  closeDraft() {
    const laid = this.draft?.laid;
    this.draft = null;
    this.plan = null;
    this.cancelTool();
    if (laid) this.say('Nothing was sent. The new lane stays, and you can remove it by clicking it');
  }
  /** The main button of whatever is open. */
  confirm() {
    if (this.finale) this.endFinale();
    else if (this.rejoin) this.takeDetour();
    else if (this.finishing()) this.ways().length ? this.takeWay(this.stroke!.pick) : this.clickAt(this.stroke!.aim!.to.x, this.stroke!.aim!.to.y);
    else if (this.draft) this.send();
    else if (this.soDraft) this.confirmStanding();
    else if (this.tool === 'connect') this.cancelTool();
  }
  /** The next place clicked is where this robot goes. */
  beginTarget(robot: string) {
    this.sel = null;
    this.cancelTool();
    this.tool = 'target';
    this.sender = robot;
    this.poke();
  }
  /** Picks a building tool, or puts it down when it is already in hand. */
  useTool(t: Tool) {
    const on = this.tool === t && !this.draft;
    this.draft = null;
    this.plan = null;
    this.sel = null;
    this.cancelTool();
    if (on) return this.poke();
    this.makeRoom();
    if (t === 'draw') return this.beginDraw();
    if (t === 'rail' && this.sim.s.places.filter(isStation).length < 2) return this.say('Track runs between two bases. Connect a second city or build a distribution centre first');
    this.tool = t;
    if (t === 'rail') this.uncover();
    this.poke();
  }
  beginDraw() {
    this.tool = 'draw';
    this.sel = null;
    this.makeRoom();
    this.stroke = null;
    this.strokeInfo = null;
    this.editLane = null;
    // With an order open the start is known, so the first click can already be the destination.
    const src = this.draft?.src ? this.sim.node(this.draft.src) : null;
    if (src) this.startAt({ node: src.id, lane: null, x: src.x, y: src.y });
    else this.uncover();
    this.poke();
  }
  beginEdit(lane: string) {
    this.tool = 'edit';
    this.sel = null;
    this.building = false;
    this.makeRoom();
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
    this.rejoin = null;
    if (this.lent) this.laneType = this.lent;
    this.lent = null;
    this.sender = '';
    this.poke();
  }
  private startAt(from: Snap) {
    this.stroke = { from, ways: [], legs: [], field: this.field(from), aim: null, finder: null, pick: 0, rest: 0, left: 0, over: null };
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
    if (this.ways().length > 1) {
      // The pointer may go from the end to one of the ways without losing them.
      const hit = this.wayAt(x, y);
      if (hit >= 0) {
        s.left = 0;
        return this.pickWay(hit);
      }
      if (to.node === s.aim!.to.node && Math.hypot(to.x - s.aim!.to.x, to.y - s.aim!.to.y) < 1) {
        s.left = 0;
        return;
      }
      s.left ||= performance.now();
      s.over = { x, y };
      if (!this.ends(to) && performance.now() - s.left < LINGER) return;
    }
    if (s.aim && Math.floor(s.aim.to.x * 2) === Math.floor(to.x * 2) && Math.floor(s.aim.to.y * 2) === Math.floor(to.y * 2) && s.aim.to.node === to.node) return;
    s.aim = { to, path: null, state: 'wait' };
    s.finder?.drop();
    s.pick = s.left = 0;
    s.rest = performance.now();
    this.tickRoute();
  }
  /** Places on the map where the ways carry their names, in cells. Set by the view. */
  wayTags: { x: number; y: number; w: number; h: number; i: number }[] = [];
  /** The ways to choose between, the quickest first. */
  ways(): Way[] {
    const s = this.stroke;
    return s?.finder?.to && this.finishing() ? s.finder.list : [];
  }
  private wayAt(x: number, y: number): number {
    const s = this.stroke!;
    const tag = this.wayTags.find((t) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h);
    if (tag) return tag.i;
    const end = s.aim!.to;
    const reach = Math.max(0.8, 9 / this.cam.z);
    if (Math.hypot(x - end.x, y - end.y) < Math.max(4, 22 / this.cam.z)) return -1;
    const near = this.ways().map((w) => Math.min(...w.path.map((p) => Math.hypot(p.x - x, p.y - y))));
    if (near[s.pick] < reach) return s.pick;
    const best = near.indexOf(Math.min(...near));
    return near[best] < reach ? best : -1;
  }
  pickWay(i: number) {
    const s = this.stroke;
    if (!s || s.pick === i || !this.ways()[i]) return;
    s.pick = i;
    this.measure();
  }
  /** Lays the lane along one of the ways. */
  takeWay(i: number) {
    const s = this.stroke;
    const w = this.ways()[i];
    if (!s || !w) return;
    s.legs.push(w.path);
    s.ways.push(s.aim!.to);
    s.aim = null;
    this.finishLane(w.line);
  }
  /** Looks for other ways once the pointer has rested on an end for a moment. */
  private seekWays() {
    const s = this.stroke!;
    if (this.tool === 'rail' || this.rejoin || !this.finishing()) return;
    const now = performance.now();
    if (s.left && s.over && now - s.left >= LINGER) return this.aimAt(s.over.x, s.over.y);
    if (now - s.rest < 200) return;
    if (!s.finder) {
      const { kit, load } = this.walker();
      s.finder = new WayFinder(this.sim, kit, s.field.from, s.legs, load);
    }
    if (!s.finder.to) s.finder.aim(s.aim!.to, s.aim!.path!);
    if (s.finder.busy && s.finder.grow(7)) this.measure();
  }
  /** Grows the search a little and refreshes the preview. Called every frame. */
  tickRoute() {
    const s = this.stroke;
    if (!s) return;
    const goal = s.aim && s.aim.state === 'wait' ? s.aim.to : null;
    if (!goal && s.aim) this.seekWays();
    if (this.stroke !== s) return;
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
    if (this.ways().length > 1) {
      const hit = this.wayAt(x, y);
      if (hit >= 0) return this.takeWay(hit);
      if (to.node === s.aim!.to.node && Math.hypot(to.x - s.aim!.to.x, to.y - s.aim!.to.y) < 1) return this.takeWay(s.pick);
    }
    const leg = s.field.path(to, true);
    if (!leg && this.tool === 'rail') return this.say('Too steep for track all the way round that point. Trains need gentle ground', 'bad');
    if (!leg) return this.say(`A ${ROBOTS[this.routeType()].name} has no way through to there. ${this.routeType() === 'wheeled' ? 'Try a legged robot, or another point' : 'Try another point'}`, 'bad');
    s.legs.push(leg);
    s.ways.push(to);
    s.aim = null;
    if (this.ends(to)) return this.finishLane();
    s.field = this.field(to);
    s.finder = null;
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
      s.finder = null;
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
    const raw = this.ways()[s?.pick ?? 0]?.line ?? (s ? [...s.legs, ...(s.aim?.path ? [s.aim.path] : [])].flat() : []);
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
    const { r, kit, load } = this.walker();
    this.measureLoss(line);
    const end = line.pts.length / 2 - 1;
    this.strokeInfo = { survey: surveyLine(this.sim, kit, line, load), access: laneAccess(this.sim, line), type: kit.type, load, section: sectionOf(this.sim, kit, [{ ...line, a: 0, b: end }], load, r?.battery ?? batteryCap(kit)) };
    this.poke();
  }
  /** Who the open lane is judged for, and how full. */
  walker() {
    const r = this.draft?.robot ? this.sim.robot(this.draft.robot) : null;
    return { r, kit: r ?? { type: this.laneType, spare: false, cover: false }, load: this.draft && r ? kgOf(this.items()) / payload(r) : 0.5 };
  }
  /** Kilometres of road a change to a lane would leave behind. */
  leaves = 0;
  private measureLoss(line: Pick<Lane, 'pts' | 'step'>) {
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
    // Road that the new line runs along as well is not lost.
    const still = new Set<number>();
    for (const c of laneGeo(this.sim.terrain, line).cell) for (const d of [0, 1, -1, W, -W]) still.add(c + d);
    for (let i = a; i < b; i++) if (this.sim.road[cell[i]] > 0 && !still.has(cell[i])) this.leaves += l.step / 10;
  }
  private finishLane(ready?: Pt[]) {
    const s = this.stroke!;
    const sim = this.sim;
    const end = s.ways[s.ways.length - 1];
    if (this.tool === 'rail') {
      const w = addRail(sim, s.legs.flat(), s.from.node!, end.node!);
      this.cancelTool();
      if (typeof w === 'string') return this.say(w, 'bad');
      this.building = false;
      this.sel = { kind: 'rail', id: w.id };
      sfx('lane');
      return this.say('Line marked out. Haul the materials to the depot at each end and the crews lay track outward', 'good');
    }
    const line = ready ?? smoothRoute(sim, s.legs.flat(), this.cost());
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
      const out = this.shutOut().map((k) => `${ROBOTS[k].name}s`);
      const was = { ...l, pts: [...l.pts] };
      const n = spliceLane(sim, l.id, line, idx(s.from), idx(end));
      this.cancelTool();
      if (!n) return;
      this.sel = { kind: 'lane', id: n.id };
      sfx('lane');
      const back = () => this.putBack(was, n.id);
      if (out.length) this.say(`Lane changed, but ${out.join(' and ')} cannot use it any more`, 'bad', back);
      else this.say('Lane changed. Robots will follow the new line', 'good', back);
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
    } else if (!this.building) this.sel = { kind: 'lane', id: l.id };
    this.poke();
  }

  /** Undoes a change to a lane, or its removal. */
  private putBack(was: Lane, now?: string) {
    if (now && this.sim.lane(now)?.retired !== false) return this.say('That lane has changed again since', 'bad');
    this.sel = { kind: 'lane', id: restoreLane(this.sim, was, now).id };
    sfx('lane');
    this.say(`${was.name} is back as it was`, 'good');
  }
  removeLane(id: string) {
    const l = this.sim.lane(id);
    if (!l) return;
    const was = { ...l, pts: [...l.pts] };
    removeLane(this.sim, id);
    this.select(null);
    this.say(`${was.name} is gone`, 'info', () => this.putBack(was));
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
      this.building = false;
      this.sel = { kind: 'struct', id: b.id };
      return offLane(this.sim, b) ? this.say('Bridge site marked, but no lane reaches it. Lay one to the marked bank') : this.say('Bridge site marked. Haul the materials to the bank', 'good');
    }
    if (this.tool === 'dc') {
      const at = this.siteSpot(x, y);
      const s = placeCentre(this.sim, at.x, at.y, this.mods);
      if (typeof s === 'string') return this.say(s, 'bad');
      sfx('place');
      this.cancelTool();
      this.building = false;
      this.sel = { kind: 'struct', id: s.id };
      return this.say(at.lane ? (railSide(this.sim, s) ? 'Centre marked out. Track crews bring the materials, and robots can help' : 'Centre marked out. Send the materials to it') : 'Centre marked out, but no lane reaches it. Lay one to it first', at.lane ? 'good' : undefined);
    }
    if (this.tool !== 'generator' && this.tool !== 'shelter') return;
    const at = this.siteSpot(x, y);
    const err = buildAt(this.sim, this.tool, at.x, at.y);
    if (err) return this.say(err, 'bad');
    sfx('place');
    const st = this.sim.s.structs[this.sim.s.structs.length - 1];
    this.cancelTool();
    this.building = false;
    this.sel = { kind: 'struct', id: st.id };
    if (railSide(this.sim, st)) return this.say('Site marked beside the track. Its crews bring the materials from the bases at either end', 'good');
    this.say(at.lane ? 'Site marked. Now haul the materials to it' : 'Site marked away from any lane. It needs a lane of its own before you can supply it', 'good');
  }
}

export const game = new Game();
