import { addLane, buildAt, sendHaul, snapTo, spliceLane, type Snap } from './sim/commands';
import { planTrip, type TripPlan } from './sim/dispatch';
import { laneAccess, surveyLine, surveyLegs, type Survey } from './sim/explain';
import { GOODS, kgOf, type GoodId } from './sim/goods';
import { resample } from './sim/lanes';
import { isFree } from './sim/robots';
import { batteryCap, payload, ROBOTS } from './sim/robotTypes';
import { deserialize, serialize } from './sim/save';
import { newGame, type Sim } from './sim/sim';
import { H, W } from './sim/terrain';
import type { Item, Robot, RobotType } from './sim/types';
import { sfx } from './ui/audio';

export type Sel = { kind: 'place' | 'robot' | 'struct' | 'lane'; id: string } | null;
export type Tool = 'none' | 'draw' | 'edit' | 'generator';
export type Tab = 'orders' | 'fleet' | 'build' | 'log';

export interface Draft {
  dst: string;
  src: string | null;
  good: GoodId;
  qty: number;
  robot: string | null;
  order?: string;
}
export interface Stroke {
  from: Snap;
  pts: { x: number; y: number }[];
  /** index where each stroke began, for undo */
  marks: number[];
  end: Snap | null;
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
  /** lane being partly redrawn */
  editLane: string | null = null;
  hover: Sel = null;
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
    return s.place(id) ?? s.struct(id) ?? s.robot(id) ?? null;
  }
  kindOf(id: string): NonNullable<Sel>['kind'] {
    return id[0] === 'p' ? 'place' : id[0] === 'r' ? 'robot' : id[0] === 'l' ? 'lane' : 'struct';
  }

  // Dispatching ---------------------------------------------------------------------------------

  sourcesFor(dst: string, g: GoodId) {
    const s = this.sim;
    const d = s.node(dst);
    if (!d) return [];
    return s.s.places
      .filter((p) => p.id !== dst && p.joined && s.spare(p.id, g) >= 1)
      .sort((a, b) => Math.hypot(a.x - d.x, a.y - d.y) - Math.hypot(b.x - d.x, b.y - d.y));
  }
  openDraft(dst: string, good: GoodId, qty: number, order?: string) {
    const src = this.sourcesFor(dst, good)[0]?.id ?? null;
    this.draft = { dst, src, good, qty: Math.max(1, Math.ceil(qty)), robot: null, order };
    this.sel = null;
    this.cancelTool();
    this.draft.robot = this.bestRobot();
    this.fit();
    this.replan();
    this.frame();
    if (this.needsLane()) this.beginDraw();
    sfx('pick');
    this.poke();
  }
  /** Pans so both ends of the draft are in view. */
  private frame() {
    const d = this.draft;
    const a = d?.src && this.locate(d.src);
    const b = d && this.locate(d.dst);
    if (!a || !b) return;
    const z = Math.min(this.cam.z, Math.max(2.4, Math.min((innerWidth - 760) / (Math.abs(a.x - b.x) + 14), (innerHeight - 220) / (Math.abs(a.y - b.y) + 14))));
    this.camTo = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z };
  }
  freeRobots(): Robot[] {
    return this.sim.s.robots.filter(isFree);
  }
  private bestRobot(): string | null {
    const d = this.draft!;
    const src = d.src && this.sim.node(d.src);
    if (!src) return null;
    const kg = d.qty * GOODS[d.good].kg;
    const free = this.freeRobots().filter((r) => !r.group);
    const pool = free.length ? free : this.freeRobots();
    const score = (r: Robot) =>
      Math.hypot(r.x - src.x, r.y - src.y) + (payload(r) < kg ? 12 * (kg / payload(r)) : 0) + (1 - r.battery / batteryCap(r)) * 25 + ROBOTS[r.type].capacity / 40;
    return pool.sort((a, b) => score(a) - score(b))[0]?.id ?? null;
  }
  /** Keeps the amount within what the source has and the robot can lift. */
  fit() {
    const d = this.draft;
    if (!d) return;
    const r = d.robot ? this.sim.robot(d.robot) : null;
    const lift = r ? Math.floor(payload(r) / GOODS[d.good].kg) : 999;
    const have = d.src ? this.sim.spare(d.src, d.good) : 0;
    d.qty = Math.max(1, Math.min(d.qty, lift, Math.max(1, have)));
  }
  maxQty() {
    const d = this.draft!;
    const r = d.robot ? this.sim.robot(d.robot) : null;
    return Math.max(1, Math.min(r ? Math.floor(payload(r) / GOODS[d.good].kg) : 99, d.src ? this.sim.spare(d.src, d.good) : 1));
  }
  items(): Item[] {
    return this.draft ? [{ good: this.draft.good, qty: this.draft.qty }] : [];
  }
  replan() {
    const d = this.draft;
    this.plan = null;
    this.planSurvey = null;
    if (!d || !d.src || !d.robot) return;
    const r = this.sim.robot(d.robot);
    if (!r) return;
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
    this.sel = { kind: 'robot', id: r.id };
    this.poke();
  }

  // Drawing -------------------------------------------------------------------------------------

  beginDraw() {
    this.tool = 'draw';
    this.stroke = null;
    this.strokeInfo = null;
    this.editLane = null;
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
    this.editLane = null;
    this.poke();
  }
  private snap(x: number, y: number): Snap | null {
    const reach = Math.max(1.2, 14 / this.cam.z);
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
  strokeDown(x: number, y: number): boolean {
    if (!this.stroke) {
      const s = this.snap(x, y);
      if (!s) {
        this.say(this.tool === 'edit' ? 'Start on the lane you are changing' : 'Start at a place, or on a lane you already have');
        return false;
      }
      this.stroke = { from: s, pts: [{ x: s.x, y: s.y }], marks: [], end: null };
      sfx('pick');
      return true;
    }
    this.stroke.marks.push(this.stroke.pts.length);
    // Clicking away from the end runs a straight piece to there, then follows the hand again.
    this.strokeMove(x, y);
    return true;
  }
  strokeMove(x: number, y: number) {
    const s = this.stroke;
    if (!s) return;
    x = Math.min(W - 1, Math.max(1, x));
    y = Math.min(H - 1, Math.max(1, y));
    const l = s.pts[s.pts.length - 1];
    if (Math.hypot(l.x - x, l.y - y) < Math.max(0.25, 3 / this.cam.z)) return;
    s.pts.push({ x, y });
    const e = this.snap(x, y);
    const far = s.pts.length > 3 && e && (e.node ? e.node !== s.from.node : Math.hypot(e.x - s.from.x, e.y - s.from.y) > 3);
    s.end = far ? e : null;
    this.measure();
  }
  /** Works out what the line drawn so far would cost the chosen robot. */
  measure() {
    const s = this.stroke;
    if (!s || s.pts.length < 2) {
      this.strokeInfo = null;
      return;
    }
    const pts = s.end ? [...s.pts, { x: s.end.x, y: s.end.y }] : s.pts;
    const line = resample(pts);
    const r = this.draft?.robot ? this.sim.robot(this.draft.robot) : null;
    const kit = r ?? { type: 'light' as RobotType, spare: false, cover: false };
    const load = this.draft && r ? kgOf(this.items()) / payload(r) : 0.5;
    this.strokeInfo = { survey: surveyLine(this.sim, kit, line, load), access: laneAccess(this.sim, line), type: kit.type, load };
    this.poke();
  }
  undoStroke() {
    const s = this.stroke;
    if (!s) return this.cancelTool();
    const m = s.marks.pop();
    if (m === undefined) {
      this.stroke = null;
      this.strokeInfo = null;
    } else {
      s.pts.length = Math.max(1, m);
      s.end = null;
      this.measure();
    }
    this.poke();
  }
  strokeUp() {
    const s = this.stroke;
    if (!s) return;
    if (!s.end) {
      if (s.pts.length < 3 && !s.marks.length) this.stroke = null;
      this.poke();
      return;
    }
    const sim = this.sim;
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
      const n = spliceLane(sim, l.id, s.pts, idx(s.from), idx(s.end));
      this.cancelTool();
      if (n) this.sel = { kind: 'lane', id: n.id };
      sfx('lane');
      this.say('Lane redrawn. Robots will follow the new line', 'good');
      return;
    }
    if (this.strokeInfo && Object.values(this.strokeInfo.access).every((a) => a)) {
      this.say(`No robot can follow this line: ${this.strokeInfo.access.light.toLowerCase()}. Go around the red part`, 'bad');
      s.end = null;
      this.stroke = null;
      this.strokeInfo = null;
      return;
    }
    const l = addLane(sim, s.pts, s.from, s.end);
    sfx('lane');
    this.stroke = null;
    this.strokeInfo = null;
    this.tool = 'none';
    if (this.draft) {
      this.replan();
      if (this.needsLane()) {
        this.tool = 'draw';
        this.say('Lane added. The two ends are not joined yet, so keep going');
      }
    } else this.sel = { kind: 'lane', id: l.id };
    this.poke();
  }

  // Building ------------------------------------------------------------------------------------

  placeAt(x: number, y: number) {
    if (this.tool !== 'generator') return;
    const err = buildAt(this.sim, 'generator', x, y);
    if (err) return this.say(err, 'bad');
    sfx('place');
    const st = this.sim.s.structs[this.sim.s.structs.length - 1];
    this.cancelTool();
    this.sel = { kind: 'struct', id: st.id };
    this.say('Site marked. Now haul the materials to it', 'good');
  }
}

export const game = new Game();
