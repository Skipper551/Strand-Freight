import { game } from '../game';
import { capacity, centreSpot, total } from '../sim/centre';
import { GEN_RADIUS, SHELTER_RADIUS } from '../sim/graph';
import { flowOf } from '../sim/flow';
import { ASKS, type AskKind, behind, planName, planShare } from '../sim/growth';
import { amount, GOODS, kgOf, type GoodId } from '../sim/goods';
import { laid, SECTION, TRAIN_KG } from '../sim/rail';
import { batteryCap } from '../sim/robotTypes';
import { H, N, W } from '../sim/terrain';
import { defOf } from '../sim/places';
import { wayName, type Way } from '../sim/ways';
import { btAt, campReach, GH, GRID, GW, rainGrid } from '../sim/wild';
import type { Lane, Leg, Order, Place, RailLine, Robot, Struct } from '../sim/types';
import { pct } from '../sim/explain';
import { dur } from '../ui/bits';
import { GOOD_PATHS } from '../ui/icons';
import { TerrainGL } from './terrainGL';
import { glow, housesOf, layOut, litOf, nightAt, type Town } from './towns';

/** Gold is the network and its cargo, ice is what has been chosen or is on its way, coral is trouble. */
export const C = {
  net: '#f0ab4e', netDim: 'rgba(240,171,78,', ink: '#0a0e10', text: '#e6eae8', dim: '#a3b0b4',
  bad: '#f07a66', badDim: 'rgba(240,122,102,', cool: '#a8d2e3', coolDim: 'rgba(168,210,227,', hair: 'rgba(196,212,216,',
};
const MIST = 'rgba(10,14,16,';
/** Cells of lane that give way to a curve on either side of a junction. */
const TURN = 1.3;
const roadWidth = (z: number) => Math.max(2.4, Math.min(12, z * 0.55));
/** A spot along a line of points, between two of them if need be. */
const spot = (pts: number[], t: number): [number, number] => {
  const n = pts.length / 2;
  const i = Math.min(n - 1, Math.max(0, Math.floor(t)));
  const j = Math.min(n - 1, i + 1);
  const f = Math.min(1, Math.max(0, t - i));
  return [pts[2 * i] + (pts[2 * j] - pts[2 * i]) * f, pts[2 * i + 1] + (pts[2 * j + 1] - pts[2 * i + 1]) * f];
};
/** How far back from a junction a turn starts, and how far past it the turn ends, in points of each lane. */
const turnOf = (p: { a: number; b: number }, ps: number, q: { a: number; b: number }, qs: number): [number, number] => [
  Math.min(TURN / ps, Math.abs(p.b - p.a) / 2),
  Math.min(TURN / qs, Math.abs(q.b - q.a) / 2),
];
const ICON = new Map<GoodId, Path2D>();
const icon = (g: GoodId) => {
  let p = ICON.get(g);
  if (!p) ICON.set(g, (p = new Path2D(GOOD_PATHS[g])));
  return p;
};
export const FONT = '"IBM Plex Sans Condensed", "Arial Narrow", sans-serif';
export const MONO = '"IBM Plex Mono", ui-monospace, monospace';

export class View {
  gl: TerrainGL;
  x: CanvasRenderingContext2D;
  dpr = 1;
  w = 0;
  h = 0;
  private seenTrail = -1;
  private seenVer = -1;
  private seenSim: unknown = null;
  private lastDyn = 0;
  private seenSky = '';
  btPx = new Float32Array(N);
  private rainG = new Float32Array(GW * GH);
  private powerFade = 0;
  private lastSky = 0;
  private seenAhead = false;
  private lastCam = '';
  time = 0;

  constructor(private base: HTMLCanvasElement, private over: HTMLCanvasElement) {
    this.gl = new TerrainGL(base);
    this.x = over.getContext('2d')!;
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  resize() {
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.w = innerWidth;
    this.h = innerHeight;
    for (const c of [this.base, this.over]) {
      c.width = Math.round(this.w * this.dpr);
      c.height = Math.round(this.h * this.dpr);
    }
    this.lastCam = '';
  }
  sx = (x: number) => (x - game.cam.x) * game.cam.z + this.w / 2;
  sy = (y: number) => (y - game.cam.y) * game.cam.z + this.h / 2;
  toMap(px: number, py: number) {
    return { x: (px - this.w / 2) / game.cam.z + game.cam.x, y: (py - this.h / 2) / game.cam.z + game.cam.y };
  }
  minZoom() {
    return Math.max(1.2, Math.min((this.w - 60) / (W + 10), this.h / (H + 24)));
  }
  zoomAt(px: number, py: number, k: number) {
    const c = game.cam;
    const m = this.toMap(px, py);
    c.z = Math.min(42, Math.max(this.minZoom(), c.z * k));
    c.x = m.x - (px - this.w / 2) / c.z;
    c.y = m.y - (py - this.h / 2) / c.z;
    game.camTo = null;
    game.follow = '';
    this.clamp();
  }
  /** Whether any rain falls in the part of the map on screen. */
  private raining() {
    const { x, y, z } = game.cam;
    const [w, h] = [this.w / z / 2, this.h / z / 2];
    const x1 = Math.min(GW - 1, Math.ceil((x + w) / GRID));
    const y1 = Math.min(GH - 1, Math.ceil((y + h) / GRID));
    for (let j = Math.max(0, Math.floor((y - h) / GRID)); j <= y1; j++)
      for (let i = Math.max(0, Math.floor((x - w) / GRID)); i <= x1; i++) if (this.rainG[j * GW + i] > 0.08) return true;
    return false;
  }
  /** The closest view to this one that keeps the part of the screen no panel covers on the map. */
  limit(x: number, y: number, z: number): [number, number] {
    const f = game.free(true);
    const past = 64;
    const fix = (v: number, size: number, a: number, b: number, mid: number) => {
      const lo = (mid - a - past) / z;
      const hi = size - (b - past - mid) / z;
      return lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
    };
    return [fix(x, W, f.x0, f.x1, this.w / 2), fix(y, H, f.y0, f.y1, this.h / 2)];
  }
  clamp() {
    const c = game.cam;
    [c.x, c.y] = this.limit(c.x, c.y, c.z);
  }

  frame(now: number, dt: number, alpha: number) {
    this.time += dt;
    const g = game;
    const sim = g.sim;
    if (this.seenSim !== sim) {
      this.seenSim = sim;
      this.gl.setTerrain(sim.terrain);
      this.seenTrail = this.seenVer = -1;
      this.lastCam = this.seenSky = '';
      this.floats = [];
    }
    const led = g.follow ? (sim.robot(g.follow) ?? sim.train(g.follow)) : null;
    if (g.camTo && !g.camTo.fit) {
      const to = g.camTo;
      [to.x, to.y] = this.limit(to.x, to.y, to.z ?? g.cam.z);
      to.fit = true;
    }
    if (led) g.camTo = { x: led.x + (g.sel ? 186 / g.cam.z : 0), y: led.y, z: g.camTo?.z };
    if (g.camTo?.ms) {
      const to = g.camTo;
      const from = (to.from ??= { ...g.cam, t: now });
      const u = Math.min(1, (now - from.t) / to.ms!);
      const e = u * u * (3 - 2 * u);
      const far = Math.min(1, Math.hypot(to.x - from.x, to.y - from.y) / 130);
      g.cam.x = from.x + (to.x - from.x) * e;
      g.cam.y = from.y + (to.y - from.y) * e;
      // Long ways are looked at from a little higher up.
      g.cam.z = Math.max(this.minZoom(), from.z * Math.pow((to.z ?? from.z) / from.z, e) * (1 - 0.4 * far * Math.sin(Math.PI * e)));
      if (u >= 1) g.camTo = null;
    } else if (g.camTo) {
      const k = 1 - Math.exp(-dt * 6);
      const z = g.camTo.z ?? g.cam.z;
      g.cam.x += (g.camTo.x - g.cam.x) * k;
      g.cam.y += (g.camTo.y - g.cam.y) * k;
      g.cam.z *= Math.pow(z / g.cam.z, k);
      if (Math.abs(g.camTo.x - g.cam.x) + Math.abs(g.camTo.y - g.cam.y) + Math.abs(z - g.cam.z) < 0.05 && !led) g.camTo = null;
    }
    if (g.screen === 'title') {
      g.cam.z = Math.max(4, this.minZoom() * 1.6);
      g.cam.x = W / 2 + Math.sin(now / 40000) * 120;
      g.cam.y = 130 + Math.cos(now / 52000) * 40;
    }
    const sky = `${sim.weatherVersion},${g.forecast}`;
    if (this.seenSky !== sky && now - this.lastSky > 120) {
      rainGrid(sim.s.wild.fronts, sim.min + g.forecast * 60, this.rainG);
      this.gl.setRain(this.rainG);
      this.seenSky = sky;
      this.lastSky = now;
    }
    if ((this.seenTrail !== sim.trailVersion || this.seenVer !== sim.version || this.seenAhead !== !!g.forecast) && now - this.lastDyn > 600) {
      this.hazards(sim);
      this.gl.setDynamic(sim.trail, this.btPx);
      this.seenAhead = !!g.forecast;
      this.seenTrail = sim.trailVersion;
      this.seenVer = sim.version;
      this.lastDyn = now;
    }
    const showPower = g.lens === 'power' || g.tool === 'generator' || g.tool === 'draw' || g.tool === 'rail';
    const pf = this.powerFade + ((showPower ? 1 : 0) - this.powerFade) * Math.min(1, dt * 7);
    this.powerFade = Math.abs(pf - (showPower ? 1 : 0)) < 0.01 ? (showPower ? 1 : 0) : pf;
    const intro = g.introAt ? Math.min(1, (now - g.introAt) / 2600) : 1;
    // The land is only drawn whole when the view moves. Otherwise it is renewed a strip at a time for its slow motion.
    this.night = g.screen === 'play' ? nightAt(sim.min + g.forecast * 60) : 0;
    const cam = `${g.cam.x.toFixed(3)},${g.cam.y.toFixed(3)},${g.cam.z.toFixed(4)}`;
    this.gl.draw(g.cam.x, g.cam.y, g.cam.z * this.dpr, this.time, intro, this.dpr, cam !== this.lastCam || intro < 1, now, this.raining(), this.night, this.lamps());
    this.lastCam = cam;
    const x = this.x;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    x.clearRect(0, 0, this.w, this.h);
    this.mist();
    if (g.screen !== 'play') return;
    x.globalAlpha = Math.min(1, Math.max(0, (intro - 0.35) * 2.2));
    x.lineCap = 'round';
    x.lineJoin = 'round';
    const good = g.sel?.kind === 'good' ? (g.sel.id as GoodId) : null;
    if (!good) this.wild();
    if (g.lens === 'rain' || g.forecast) this.fronts();
    if (this.powerFade > 0) this.power();
    this.towns();
    for (const l of sim.s.rails) this.rail(l);
    this.roads();
    for (const s of sim.s.structs) if (s.pts) this.works(s);
    for (const l of sim.s.lanes) this.lane(l);
    this.paving();
    if (g.plan?.toDst && g.draft) this.route(g.plan);
    this.selectedRoute();
    this.arcs();
    if (good) this.rings(good);
    for (const s of sim.s.structs) if ((!s.pts && s.kind !== 'rail') || s.state !== 'done' || (s.kind === 'bridge' && s.cond <= 10)) this.struct(s);
    this.arrange();
    for (const p of sim.s.places) this.place(p);
    this.beacons();
    this.trains(alpha);
    this.robots(alpha);
    for (const p of sim.s.places) this.names(p);
    this.stroke();
    this.toolGhost();
    x.globalAlpha = 1;
    this.waves();
    this.rise();
  }

  private night = 0;
  private laidOut = new Map<string, Town>();
  private laidFor: unknown = null;
  private town(p: Place) {
    const sim = game.sim;
    if (this.laidFor !== sim) (this.laidFor = sim), this.laidOut.clear();
    let t = this.laidOut.get(p.id);
    if (!t) this.laidOut.set(p.id, (t = layOut(p, sim.terrain, sim.s.seed)));
    return t;
  }
  private lampBuf = new Float32Array(64);
  /** Towns whose lights reach the land around them, for the picture of the land. */
  private lamps() {
    const b = this.lampBuf.fill(0);
    if (!this.night) return b;
    let i = 0;
    for (const p of game.sim.s.places) {
      if ((!p.joined && litOf(p) < 0.05) || i >= 64) continue;
      const wide = p.dc ? 2.4 : 2.2 + Math.sqrt(housesOf(p)) * 0.72;
      b.set([p.x, p.y, Math.max(wide, 30 / game.cam.z), p.dc ? 0.5 : (p.joined ? 0.25 : 0) + 0.7 * litOf(p)], i);
      i += 4;
    }
    return b;
  }
  /** Houses around every place: more as it grows, lit at night where people have what they need. */
  private towns() {
    const x = this.x;
    const z = game.cam.z;
    if (z < 2) return;
    const far = Math.min(1, (z - 2) / 1.5);
    for (const p of game.sim.s.places) {
      const [px, py] = [this.sx(p.x), this.sy(p.y)];
      const reach = 12 * z;
      if (p.dc || px < -reach || py < -reach || px > this.w + reach || py > this.h + reach) continue;
      const t = this.town(p);
      const n = housesOf(p);
      const lit = litOf(p);
      const [walls, on] = [new Path2D(), new Path2D()];
      for (let i = 0; i < Math.min(n, t.houses.length); i++) {
        const q = t.houses[i];
        // The newest one is still going up.
        const k = Math.min(1, n - i);
        const [w, h] = [Math.max(1.3, q.w * z * k), Math.max(1.3, q.h * z * k)];
        const [hx, hy] = [this.sx(q.x), this.sy(q.y)];
        const box = (path: Path2D, bw: number, bh: number, dx = 0) => {
          const [ax, ay, bx, by] = [(t.cos * bw) / 2, (t.sin * bw) / 2, (-t.sin * bh) / 2, (t.cos * bh) / 2];
          const [cx, cy] = [hx + t.cos * dx, hy + t.sin * dx];
          path.moveTo(cx - ax - bx, cy - ay - by);
          path.lineTo(cx + ax - bx, cy + ay - by);
          path.lineTo(cx + ax + bx, cy + ay + by);
          path.lineTo(cx - ax + bx, cy - ay + by);
          path.closePath();
        };
        box(walls, w, h);
        if (this.night && q.luck < lit) z > 7 ? (box(on, w * 0.26, h * 0.34, -w * 0.2), q.luck < lit * 0.6 && box(on, w * 0.26, h * 0.34, w * 0.2)) : box(on, Math.max(1.2, w * 0.6), Math.max(1.2, h * 0.6));
      }
      x.fillStyle = `rgba(20,26,29,${0.72 * far})`;
      x.fill(walls);
      if (z > 4) {
        x.strokeStyle = C.hair + `${(p.joined ? 0.5 : 0.24) * far * (1 - 0.55 * this.night)})`;
        x.lineWidth = 1;
        x.stroke(walls);
      }
      if (!this.night) continue;
      x.fillStyle = `rgba(255,212,142,${0.95 * this.night * far})`;
      x.fill(on);
    }
  }
  private warm: HTMLCanvasElement | null = null;
  private beam: HTMLCanvasElement | null = null;
  private halo(px: number, py: number, r: number, a: number) {
    const x = this.x;
    x.globalAlpha = a * this.night;
    x.drawImage((this.warm ??= glow('255,205,130')), px - r, py - r, 2 * r, 2 * r);
    x.globalAlpha = 1;
  }
  /** The light a robot or a train throws ahead of itself. */
  private lamp(px: number, py: number, heading: number, r: number) {
    const x = this.x;
    x.save();
    x.translate(px, py);
    x.rotate(heading);
    x.globalAlpha *= 0.75 * this.night;
    x.drawImage((this.beam ??= glow('255,232,190', true)), -r, -r, 2 * r, 2 * r);
    x.restore();
  }
  /** Small lights at what has been built along the lanes. */
  private beacons() {
    if (!this.night) return;
    for (const s of game.sim.s.structs) {
      if ((s.kind !== 'generator' && s.kind !== 'shelter') || s.state !== 'done' || s.cond <= 10) continue;
      const [px, py] = [this.sx(s.x), this.sy(s.y)];
      if (px > -40 && py > -40 && px < this.w + 40 && py < this.h + 40) this.halo(px, py, Math.min(34, 7 + game.cam.z * 2), 0.5);
    }
  }

  private ripples: { x: number; y: number; t: number; all: boolean }[] = [];
  /** The region has no wall around it. It fades into mist. */
  private mist() {
    const x = this.x;
    const [x0, y0, x1, y1] = [this.sx(0), this.sy(0), this.sx(W), this.sy(H)];
    if (x0 < -200 && y0 < -200 && x1 > this.w + 200 && y1 > this.h + 200) return;
    const d = Math.max(50, 16 * game.cam.z);
    const side = (ax: number, ay: number, bx: number, by: number) => {
      const q = x.createLinearGradient(ax, ay, bx, by);
      q.addColorStop(0, MIST + '1)');
      q.addColorStop(0.35, MIST + '.72)');
      q.addColorStop(1, MIST + '0)');
      x.fillStyle = q;
      x.fillRect(Math.min(0, x0), Math.min(0, y0), Math.max(this.w, x1) - Math.min(0, x0), Math.max(this.h, y1) - Math.min(0, y0));
    };
    if (x0 > -d) side(x0, 0, x0 + d, 0);
    if (x1 < this.w + d) side(x1, 0, x1 - d, 0);
    if (y0 > -d) side(0, y0, 0, y0 + d);
    if (y1 < this.h + d) side(0, y1, 0, y1 - d);
  }
  /** Words that rise from a place when something good happens there. */
  private floats: { x: number; y: number; text: string; col: string; t: number }[] = [];
  float(x: number, y: number, text: string, col: string) {
    const n = this.floats.filter((f) => f.x === x && this.time - f.t < 0.9).length;
    this.floats.push({ x, y, text, col, t: this.time + n * 0.5 });
  }
  private rise() {
    const x = this.x;
    this.floats = this.floats.filter((f) => this.time - f.t < 2.6);
    for (const f of this.floats) {
      const u = (this.time - f.t) / 2.6;
      if (u < 0) continue;
      const [px, py] = [this.sx(f.x), this.sy(f.y)];
      x.save();
      x.globalAlpha = Math.min(1, u * 9) * (1 - u ** 3);
      x.beginPath();
      x.arc(px, py, 14 + 26 * Math.sqrt(u), 0, 7);
      x.strokeStyle = f.col;
      x.lineWidth = 1.6 * (1 - u);
      x.stroke();
      this.label(f.text, px + 26, py - 14 - 26 * Math.sqrt(u), f.col, 18, 400, 'left');
      x.restore();
    }
  }
  /** Light that runs out over the network from a place that has just joined. */
  wave(px: number, py: number, all: boolean) {
    for (let i = 0; i < (all ? 4 : 1); i++) this.ripples.push({ x: px, y: py, t: this.time + i * 1.5, all });
  }
  private waves() {
    if (!this.ripples.length) return;
    const c = this.x;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.ripples = this.ripples.filter((w) => !still && this.time - w.t < (w.all ? 5 : 3));
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const w of this.ripples) {
      const age = this.time - w.t;
      if (age < 0) continue;
      const reach = w.all ? 460 : 110;
      const life = w.all ? 5 : 3;
      const front = reach * (1 - (1 - age / life) ** 1.7);
      const fade = (1 - age / life) ** 0.8;
      const band = w.all ? 46 : 22;
      c.beginPath();
      c.arc(this.sx(w.x), this.sy(w.y), front * game.cam.z, 0, 7);
      c.strokeStyle = C.coolDim + 0.28 * fade + ')';
      c.lineWidth = 1.5;
      c.stroke();
      const lines = [...game.sim.s.lanes.filter((l) => !l.retired).map((l) => l.pts), ...game.sim.s.rails.map((l) => l.pts)];
      for (const [wide, a] of [[7, 0.22], [2.2, 0.85]]) {
        for (let q = 0; q < 3; q++) {
          // Three steps of brightness, strongest at the front.
          c.beginPath();
          for (const pts of lines)
            for (let i = 0; i + 3 < pts.length; i += 2) {
              const back = front - Math.hypot(pts[i] - w.x, pts[i + 1] - w.y);
              if (back < (band * q) / 3 || back >= (band * (q + 1)) / 3) continue;
              c.moveTo(this.sx(pts[i]), this.sy(pts[i + 1]));
              c.lineTo(this.sx(pts[i + 2]), this.sy(pts[i + 3]));
            }
          c.strokeStyle = `rgba(255,226,176,${a * fade * (1 - q * 0.33)})`;
          c.lineWidth = wide;
          c.stroke();
        }
      }
      for (const p of game.sim.s.places) {
        const back = front - Math.hypot(p.x - w.x, p.y - w.y);
        if (!p.joined || back < 0 || back > band * 1.6) continue;
        const k = back / (band * 1.6);
        c.beginPath();
        c.arc(this.sx(p.x), this.sy(p.y), this.radius(p) * (1 + k * 2.6), 0, 7);
        c.strokeStyle = `rgba(240,171,78,${0.8 * (1 - k) * fade})`;
        c.lineWidth = 2;
        c.stroke();
      }
    }
    c.restore();
  }

  /** Rain at a spot of the map as it is on show, 0 to 1. */
  rainAt(x: number, y: number) {
    const i = Math.min(GW - 1, Math.max(0, Math.floor(x / GRID)));
    const j = Math.min(GH - 1, Math.max(0, Math.floor(y / GRID)));
    return this.rainG[j * GW + i];
  }
  /** Spreads BT areas over the map for the shader. */
  hazards(sim: typeof game.sim) {
    const B = this.btPx;
    B.fill(0);
    if (game.forecast) return;
    for (const b of sim.s.wild.bts) {
      const r = b.r * 1.15;
      for (let y = Math.max(0, Math.floor(b.y - r)); y <= Math.min(H - 1, b.y + r); y++)
        for (let x = Math.max(0, Math.floor(b.x - r)); x <= Math.min(W - 1, b.x + r); x++) {
          const d = Math.hypot(x + 0.5 - b.x, y + 0.5 - b.y) / r;
          if (d < 1) B[y * W + x] = Math.max(B[y * W + x], Math.min(1, (1 - d) * 2.4));
        }
    }
  }

  /** Every front as it is at the time on show, with an arrow to where it will be three hours on. */
  fronts() {
    const x = this.x;
    const w = game.sim.s.wild;
    const t = game.sim.min + game.forecast * 60;
    for (const f of w.fronts) {
      if (t < f.t0 - 60 || t > f.t1) continue;
      const h = Math.max(0, t - f.t0) / 60;
      const sp = Math.hypot(f.vx, f.vy);
      const [ux, uy] = [f.vx / sp, f.vy / sp];
      const [cx, cy] = [f.x + f.vx * h, f.y + f.vy * h];
      // The leading edge, bowed like the rain itself.
      x.beginPath();
      for (let k = -10; k <= 10; k++) {
        const side = (k / 10) * f.wide * 0.96;
        const along = f.deep * Math.sqrt(Math.max(0, 1 - (side / f.wide) ** 2)) - (side * side) / (f.wide * 2.6);
        x[k === -10 ? 'moveTo' : 'lineTo'](this.sx(cx + ux * along - uy * side), this.sy(cy + uy * along + ux * side));
      }
      x.strokeStyle = C.coolDim + '.9)';
      x.lineWidth = 1.6;
      x.stroke();
      const tip = f.deep + 6;
      const [ax, ay] = [this.sx(cx + ux * tip), this.sy(cy + uy * tip)];
      const [bx, by] = [this.sx(cx + ux * (tip + sp * 3)), this.sy(cy + uy * (tip + sp * 3))];
      x.beginPath();
      x.moveTo(ax, ay);
      x.lineTo(bx, by);
      x.moveTo(bx - (ux + uy * 0.6) * 9, by - (uy - ux * 0.6) * 9);
      x.lineTo(bx, by);
      x.lineTo(bx - (ux - uy * 0.6) * 9, by - (uy + ux * 0.6) * 9);
      x.stroke();
      this.label('in 3 hours', bx + ux * 14, by + uy * 14 + 4, C.cool, 13);
    }
  }

  /** MULE ground and the names of BT areas. */
  wild() {
    const x = this.x;
    const z = game.cam.z;
    const placing = game.tool !== 'none' && game.tool !== 'edit' && game.tool !== 'connect' && game.tool !== 'target';
    for (const b of game.sim.s.wild.bts) {
      if (game.forecast) break;
      if (placing) {
        x.beginPath();
        x.arc(this.sx(b.x), this.sy(b.y), b.r * z, 0, 7);
        x.strokeStyle = C.hair + '.5)';
        x.lineWidth = 1;
        x.setLineDash([2, 5]);
        x.stroke();
        x.setLineDash([]);
      }
      const m = this.toMap(this.mouse.x, this.mouse.y);
      // The tool under the cursor says so itself.
      if (placing && Math.hypot(m.x - b.x, m.y - b.y) < b.r) continue;
      const on = game.sel?.id === b.id || game.hover?.id === b.id;
      if (on || game.lens === 'threat') {
        x.beginPath();
        x.arc(this.sx(b.x), this.sy(b.y), b.r * z, 0, 7);
        x.strokeStyle = C.hair + (on ? '.9)' : '.5)');
        x.lineWidth = 1.2;
        x.setLineDash([1, 5]);
        x.stroke();
        x.setLineDash([]);
      }
      if (on || placing || game.lens === 'threat' || z > 2.6) this.label(placing ? 'BTs, no crews' : 'BT area', this.sx(b.x), this.sy(b.y) + 5, C.dim, 13);
    }
    for (const c of game.sim.s.wild.camps) {
      const r = campReach(c) * z;
      const on = game.sel?.id === c.id || game.hover?.id === c.id;
      const ring = (cx: number, cy: number, a: number, dash: number[]) => {
        x.beginPath();
        x.arc(cx, cy, r, 0, 7);
        x.fillStyle = `rgba(240,122,102,${0.1 * a})`;
        x.fill();
        x.setLineDash(dash);
        x.strokeStyle = `rgba(240,122,102,${(on ? 0.95 : 0.6) * a})`;
        x.lineWidth = on ? 1.8 : 1.2;
        x.stroke();
        x.setLineDash([]);
      };
      const px = this.sx(c.x);
      const py = this.sy(c.y);
      ring(px, py, 1, [9, 4]);
      if (c.next) {
        const nx = this.sx(c.next.x);
        const ny = this.sy(c.next.y);
        ring(nx, ny, 0.8, [2, 6]);
        x.beginPath();
        x.moveTo(px, py);
        x.lineTo(nx, ny);
        x.strokeStyle = 'rgba(240,122,102,.4)';
        x.setLineDash([2, 6]);
        x.stroke();
        x.setLineDash([]);
        this.label('MULEs moving here', nx, ny + 4, C.bad, 13);
      }
      // Two crossed poles stand for a camp.
      const k = 6;
      x.strokeStyle = C.bad;
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(px - k, py + k * 0.8);
      x.lineTo(px + k * 0.35, py - k);
      x.moveTo(px + k, py + k * 0.8);
      x.lineTo(px - k * 0.35, py - k);
      x.stroke();
      if (on || game.lens === 'threat') this.label(game.lens === 'threat' && c.taken ? `MULE camp, ${c.taken} taken` : 'MULE camp', px, py + 21, C.bad, 13);
    }
  }

  /** Reach of every charger, drawn as one merged outline. */
  power() {
    const x = this.x;
    const spots = [
      ...game.sim.bases().map((p) => [p.x, p.y, 6]),
      ...game.sim.s.structs.filter((s) => s.kind === 'generator').map((s) => [s.x, s.y, s.state === 'done' ? GEN_RADIUS : -GEN_RADIUS]),
    ];
    const z = game.cam.z;
    for (const [px, py, r] of spots) {
      x.beginPath();
      x.arc(this.sx(px), this.sy(py), Math.abs(r) * z, 0, 7);
      x.fillStyle = C.netDim + `${(r > 0 ? 0.09 : 0.03) * this.powerFade})`;
      x.fill();
      x.strokeStyle = C.netDim + `${(r > 0 ? 0.55 : 0.35) * this.powerFade})`;
      x.lineWidth = 1.2;
      x.setLineDash(r > 0 ? [] : [4, 5]);
      x.stroke();
    }
    x.setLineDash([]);
  }

  path(pts: number[], a = 0, b = pts.length / 2 - 1, on = false) {
    const x = this.x;
    if (!on) x.beginPath();
    const n = pts.length / 2;
    const lo = Math.max(0, Math.min(a, b));
    const hi = Math.min(n - 1, Math.max(a, b));
    const at = (t: number): [number, number] => {
      const i = Math.floor(t);
      const j = Math.min(n - 1, i + 1);
      const f = t - i;
      return [this.sx(pts[2 * i] + (pts[2 * j] - pts[2 * i]) * f), this.sy(pts[2 * i + 1] + (pts[2 * j + 1] - pts[2 * i + 1]) * f)];
    };
    if (!on) x.moveTo(...at(lo));
    if (game.cam.z < 7) {
      const step = game.cam.z < 3 ? 3 : 1;
      for (let i = Math.floor(lo) + 1; i < hi; i += step) x.lineTo(this.sx(pts[2 * i]), this.sy(pts[2 * i + 1]));
    } else
      // Close up, each point pulls the line round instead of being a corner in it.
      for (let i = Math.floor(lo) + 1; i < hi; i++) {
        const [mx, my] = at(Math.min(hi, i + 0.5));
        x.quadraticCurveTo(this.sx(pts[2 * i]), this.sy(pts[2 * i + 1]), mx, my);
      }
    x.lineTo(...at(hi));
  }

  /** How lanes run into each other: how much of each end gives way to a curve, and the curves. */
  private bends: { of: unknown; trim: Map<string, [number, number]>; arcs: { l: string; p: number[]; road: number }[] } = { of: null, trim: new Map(), arcs: [] };
  private junctions() {
    const sim = game.sim;
    const g = sim.graph();
    if (this.bends.of === g) return this.bends;
    const b = (this.bends = { of: g, trim: new Map(), arcs: [] } as typeof this.bends);
    interface Arm { l: string; x: number; y: number; ux: number; uy: number; cx: number; cy: number; end: 0 | 1 | -1; cut: number }
    const at = new Map<string, Arm[]>();
    for (const [id, list] of g.stops) {
      const l = sim.lane(id)!;
      const last = l.pts.length / 2 - 1;
      for (const a of list) {
        if (sim.place(a.v)) continue;
        for (const dir of [-1, 1] as const) {
          const room = dir < 0 ? a.i : last - a.i;
          if (room * l.step < 0.8) continue;
          const cut = Math.min(TURN / l.step, room / 2);
          const [x, y] = spot(l.pts, a.i + dir * cut);
          const [cx, cy] = [l.pts[2 * a.i], l.pts[2 * a.i + 1]];
          const n = Math.hypot(x - cx, y - cy) || 1;
          const end = (dir < 0 ? last - a.i : a.i) * l.step < 0.8 ? (dir < 0 ? 1 : 0) : -1;
          if (!at.has(a.v)) at.set(a.v, []);
          at.get(a.v)!.push({ l: id, x, y, ux: (x - cx) / n, uy: (y - cy) / n, cx, cy, end, cut });
        }
      }
    }
    const roads = sim.s.structs.filter((s) => s.kind === 'road' && s.state === 'done');
    const paved = (x: number, y: number) =>
      roads.reduce((best, s) => {
        for (let i = 0; i < s.pts!.length; i += 2) if (Math.hypot(s.pts![i] - x, s.pts![i + 1] - y) < 1.5) return Math.max(best, s.cond);
        return best;
      }, 0);
    for (const arms of at.values()) {
      if (new Set(arms.map((a) => a.l)).size < 2) continue;
      for (let i = 0; i < arms.length; i++)
        for (let j = i + 1; j < arms.length; j++) {
          const [p, q] = [arms[i], arms[j]];
          const dot = p.ux * q.ux + p.uy * q.uy;
          // Nobody turns back on themselves at a junction, and straight on needs no curve.
          if (p.l === q.l || dot > 0.72) continue;
          // Lanes that only brush past each other just cross. Curves there would be a tangle.
          if (p.end < 0 && q.end < 0 && Math.abs(dot) > 0.6) continue;
          const mid = p.end < 0 ? p : q;
          b.arcs.push({ l: p.l, p: [p.x, p.y, mid.cx, mid.cy, q.x, q.y], road: Math.min(paved(p.x, p.y), paved(q.x, q.y)) });
          for (const e of [p, q])
            if (e.end >= 0) {
              const t = b.trim.get(e.l) ?? [0, 0];
              t[e.end as 0 | 1] = Math.max(t[e.end as 0 | 1], e.cut);
              b.trim.set(e.l, t);
            }
        }
    }
    return b;
  }
  /** One line along a robot's way, taking junctions as curves. */
  way(legs: { lane: string; a: number; b: number }[]) {
    const x = this.x;
    x.beginPath();
    let on = false;
    let from = 0;
    legs.forEach((l, k) => {
      const lane = game.sim.lane(l.lane);
      if (!lane) return void (on = false);
      const next = legs[k + 1] && legs[k + 1].lane !== l.lane && game.sim.lane(legs[k + 1].lane) ? legs[k + 1] : null;
      const dir = Math.sign(l.b - l.a) || 1;
      const cut = next ? turnOf(l, lane.step, next, game.sim.lane(next.lane)!.step) : null;
      const a = l.a + dir * from;
      const b = l.b - dir * (cut?.[0] ?? 0);
      const n = Math.max(2, Math.ceil(Math.abs(b - a)));
      for (let i = 0; i <= n; i++) {
        const [mx, my] = spot(lane.pts, a + ((b - a) * i) / n);
        if (on) x.lineTo(this.sx(mx), this.sy(my));
        else x.moveTo(this.sx(mx), this.sy(my));
        on = true;
      }
      from = cut?.[1] ?? 0;
      if (cut && next) {
        const [cx, cy] = spot(lane.pts, l.b);
        const [ex, ey] = spot(game.sim.lane(next.lane)!.pts, next.a + (Math.sign(next.b - next.a) || 1) * cut[1]);
        x.quadraticCurveTo(this.sx(cx), this.sy(cy), this.sx(ex), this.sy(ey));
      }
    });
  }
  /** Where a robot is drawn while it rounds a junction, as a shift from where it is on the lanes. */
  private lean(r: Robot): [number, number] {
    const l = r.legs[0];
    const lane = l && r.state === 'move' && !r.at ? game.sim.lane(l.lane) : null;
    if (!lane) return [0, 0];
    const turn = (p: Leg, q: Leg, u0: (cut: [number, number]) => number): [number, number] => {
      const [pl, ql] = [game.sim.lane(p.lane), game.sim.lane(q.lane)];
      if (!pl || !ql || p.lane === q.lane) return [0, 0];
      const cut = turnOf(p, pl.step, q, ql.step);
      const u = u0(cut);
      if (!(u > 0 && u < 1)) return [0, 0];
      const [ax, ay] = spot(pl.pts, p.b - (Math.sign(p.b - p.a) || 1) * cut[0]);
      const [cx, cy] = spot(pl.pts, p.b);
      const [bx, by] = spot(ql.pts, q.a + (Math.sign(q.b - q.a) || 1) * cut[1]);
      const v = 1 - u;
      const curve = (a: number, c: number, b: number) => v * v * a + 2 * v * u * c + u * u * b;
      const straight = (a: number, c: number, b: number) => (u < 0.5 ? a + (c - a) * u * 2 : c + (b - c) * (u * 2 - 1));
      return [curve(ax, cx, bx) - straight(ax, cx, bx), curve(ay, cy, by) - straight(ay, cy, by)];
    };
    const left = Math.abs(l.b - r.s);
    if (r.legs[1]) {
      const d = turn(l, r.legs[1], (c) => 0.5 - left / c[0] / 2);
      if (d[0] || d[1]) return d;
    }
    const gone = Math.abs(r.s - l.a);
    return r.lastLeg ? turn(r.lastLeg, l, (c) => 0.5 + gone / c[1] / 2) : [0, 0];
  }

  lane(l: Lane) {
    if (l.retired) return;
    const x = this.x;
    const sel = game.sel?.id === l.id;
    const hov = game.hover?.id === l.id;
    const J = this.junctions();
    const [t0, t1] = J.trim.get(l.id) ?? [0, 0];
    this.path(l.pts, t0, l.pts.length / 2 - 1 - t1);
    // The curve belongs to the lane that ends here, or to the first of two that cross.
    for (const c of J.arcs)
      if (c.l === l.id) {
        x.moveTo(this.sx(c.p[0]), this.sy(c.p[1]));
        x.quadraticCurveTo(this.sx(c.p[2]), this.sy(c.p[3]), this.sx(c.p[4]), this.sy(c.p[5]));
      }
    if (sel || hov) {
      x.strokeStyle = C.netDim + (sel ? '.28)' : '.16)');
      x.lineWidth = 9;
      x.stroke();
    }
    x.strokeStyle = 'rgba(9,12,15,.5)';
    x.lineWidth = 4.5;
    x.stroke();
    if (!l.closed) {
      x.strokeStyle = C.netDim + '.16)';
      x.lineWidth = 5;
      x.stroke();
    }
    x.lineWidth = sel ? 2 : 1.3;
    if (l.closed) {
      x.strokeStyle = 'rgba(240,122,102,.75)';
      x.setLineDash([3, 6]);
    } else x.strokeStyle = C.netDim + (sel || hov ? '1)' : '.72)');
    x.stroke();
    x.setLineDash([]);
  }

  /** Finished road: every edge first and then every surface, so sections and junctions run into each other. */
  roads() {
    const x = this.x;
    const w = roadWidth(game.cam.z);
    const done = game.sim.s.structs.filter((s) => s.kind === 'road' && s.state === 'done');
    for (const edge of [true, false]) {
      const paint = (cond: number) => {
        x.strokeStyle = edge ? `rgba(190,200,205,${0.42 * (cond > 60 ? 1 : 0.55)})` : 'rgba(38,44,48,1)';
        x.lineWidth = edge ? w + 2 : w;
        x.stroke();
      };
      for (const s of done) this.path(s.pts!), paint(s.cond);
      for (const c of this.junctions().arcs)
        if (c.road) {
          x.beginPath();
          x.moveTo(this.sx(c.p[0]), this.sy(c.p[1]));
          x.quadraticCurveTo(this.sx(c.p[2]), this.sy(c.p[3]), this.sx(c.p[4]), this.sy(c.p[5]));
          paint(c.road);
        }
    }
  }
  /** Bridges, wear, and whatever is only marked out. */
  works(s: Struct) {
    const x = this.x;
    const z = game.cam.z;
    const sel = game.sel?.id === s.id || game.hover?.id === s.id;
    this.path(s.pts!);
    if (s.state !== 'done') {
      x.strokeStyle = C.coolDim + (sel ? '.85)' : '.5)');
      x.lineWidth = Math.max(3, Math.min(10, z * 0.5));
      x.setLineDash([2, 5]);
      x.lineCap = 'butt';
      x.stroke();
      x.setLineDash([]);
      x.lineCap = 'round';
      return;
    }
    const w = roadWidth(z);
    const fine = s.cond > 60 ? 1 : 0.55;
    if (s.kind === 'bridge' && s.cond <= 10) {
      x.strokeStyle = C.bad;
      x.lineWidth = 3;
      x.setLineDash([4, 6]);
      x.stroke();
      x.setLineDash([]);
    } else if (s.kind === 'bridge') {
      x.lineCap = 'butt';
      x.strokeStyle = 'rgba(9,12,15,.8)';
      x.lineWidth = w + 5;
      x.stroke();
      x.strokeStyle = `rgba(214,222,226,${0.9 * fine})`;
      x.lineWidth = w + 2.5;
      x.stroke();
      x.strokeStyle = '#30383d';
      x.lineWidth = w;
      x.stroke();
      x.lineCap = 'round';
    }
    if (s.cond < (game.lens === 'wear' ? 70 : 45) && s.cond > 10) {
      // Worn through in places.
      x.strokeStyle = C.badDim + (game.lens === 'wear' ? '.95)' : '.5)');
      x.lineWidth = game.lens === 'wear' ? 2.6 : 1.4;
      x.setLineDash([2, 8]);
      x.stroke();
      x.setLineDash([]);
    }
    if (sel) {
      x.strokeStyle = C.coolDim + '.35)';
      x.lineWidth = w + 7;
      x.stroke();
    }
    if (game.lens === 'wear' && s.cond < 70) this.label(`${Math.round(s.cond)}%`, this.sx(s.x), this.sy(s.y) - 10, C.bad, 13);
  }

  /** Track: two rails and sleepers up close, a ladder line from afar. */
  rail(l: RailLine) {
    const x = this.x;
    const z = game.cam.z;
    const sel = game.sel?.id === l.id || game.hover?.id === l.id;
    const n = l.pts.length / 2;
    const [a, b] = laid(game.sim, l);
    const draw = (from: number, to: number) => {
      if (to - from < 1) return;
      const g = Math.max(1.8, Math.min(5, z * 0.2));
      this.path(l.pts, from, to);
      x.lineCap = 'butt';
      x.strokeStyle = 'rgba(9,12,15,.75)';
      x.lineWidth = g * 2 + 3;
      x.stroke();
      x.strokeStyle = 'rgba(150,160,166,.75)';
      x.lineWidth = g * 2 + 1;
      x.setLineDash([Math.max(1, z * 0.08), Math.max(3.5, z * 0.28)]);
      x.stroke();
      x.setLineDash([]);
      x.strokeStyle = sel ? '#fff' : '#d5dee2';
      x.lineWidth = g + 1.6;
      x.stroke();
      x.strokeStyle = '#1a2024';
      x.lineWidth = g;
      x.stroke();
      x.lineCap = 'round';
    };
    draw(0, a);
    draw(n - 1 - b, n - 1);
    if (a + b < n - 1) {
      this.path(l.pts, a, n - 1 - b);
      x.strokeStyle = `rgba(213,222,226,${sel ? 0.9 : 0.55})`;
      x.lineWidth = 1.6;
      x.setLineDash([1.5, 6]);
      x.stroke();
      x.setLineDash([]);
    }
    // Dark and broken stretches, marked where they matter.
    const lit = game.sim.railFeed(l);
    if (sel || game.lens === 'power' || game.tool === 'generator') {
      let from = -1;
      for (let i = 0; i <= n; i++) {
        const dark = i < n && !lit[i];
        if (dark && from < 0) from = i;
        if (!dark && from >= 0) {
          this.path(l.pts, from, i - 1);
          x.strokeStyle = 'rgba(240,122,102,.5)';
          x.lineWidth = 9;
          x.stroke();
          from = -1;
        }
      }
    }
    l.cond.forEach((c, i) => {
      if (c > 45) return;
      this.path(l.pts, i * SECTION, Math.min(n - 1, (i + 1) * SECTION));
      x.strokeStyle = c <= 5 ? C.badDim + '.95)' : C.badDim + '.6)';
      x.lineWidth = 4;
      x.setLineDash([4, 5]);
      x.stroke();
      x.setLineDash([]);
    });
  }

  trains(alpha: number) {
    const x = this.x;
    const z = game.cam.z;
    for (const t of game.sim.s.trains) {
      if (t.state === 'assembly') continue;
      const l = game.sim.rail(t.line);
      if (!l) continue;
      const sel = game.sel?.id === t.id;
      const f = game.speed ? alpha : 1;
      const back = t.state === 'run' ? (t.dir * t.v * (1 - f)) / 10 : 0;
      const n = l.pts.length / 2;
      const cars = 5;
      const gap = Math.max(0.42, 6.5 / z);
      const at = (s: number) => {
        s = Math.min(n - 1.001, Math.max(0, s));
        const i = Math.floor(s);
        const k = s - i;
        return [this.sx(l.pts[2 * i] + (l.pts[2 * i + 2] - l.pts[2 * i]) * k), this.sy(l.pts[2 * i + 1] + (l.pts[2 * i + 3] - l.pts[2 * i + 1]) * k), Math.atan2(l.pts[2 * i + 3] - l.pts[2 * i + 1], l.pts[2 * i + 2] - l.pts[2 * i])];
      };
      const head = t.s - back;
      const w = Math.max(2.6, Math.min(7, z * 0.3));
      const full = kgOf(t.cargo) / TRAIN_KG;
      if (this.night && t.state === 'run') {
        const [lx, ly, la] = at(head);
        this.lamp(lx, ly, la + (t.dir < 0 ? Math.PI : 0), Math.min(70, 12 + z * 4));
      }
      for (let c = cars - 1; c >= 0; c--) {
        const [px, py, a] = at(head - t.dir * c * gap);
        if (px < -40 || py < -40 || px > this.w + 40 || py > this.h + 40) continue;
        x.save();
        x.translate(px, py);
        x.rotate(a);
        const len = gap * z * 0.86;
        x.fillStyle = '#10161a';
        x.strokeStyle = c === 0 ? '#fff' : '#d5dee2';
        x.lineWidth = c === 0 ? 1.6 : 1.1;
        x.fillRect(-len / 2, -w / 2, len, w);
        x.strokeRect(-len / 2, -w / 2, len, w);
        if (c > 0 && full > (c - 1) / (cars - 1)) {
          const it = t.cargo[(c - 1) % Math.max(1, t.cargo.length)];
          if (it) {
            x.fillStyle = GOODS[it.good].color;
            x.fillRect(-len / 2 + 1.4, -w / 2 + 1.4, len - 2.8, w - 2.8);
          }
        }
        x.restore();
      }
      const [hx, hy] = at(head);
      if (sel) {
        x.beginPath();
        x.arc(hx, hy, 15, 0, 7);
        x.strokeStyle = '#fff';
        x.lineWidth = 1.4;
        x.stroke();
      }
      if (sel || (z > 5 && t.state === 'run')) this.label(t.name, hx, hy - 16, t.wait && t.state === 'run' ? C.bad : C.text, 13);
    }
  }

  /** The stretch picked with the road tool, and the crossing under the bridge tool. */
  paving() {
    const g = game;
    const x = this.x;
    const show = (pts: number[], col: string) => {
      this.path(pts);
      x.strokeStyle = col;
      x.lineWidth = Math.max(5, Math.min(13, g.cam.z * 0.6));
      x.stroke();
    };
    if (g.tool === 'road' && g.roadPick) for (const p of g.roadPick.plan.parts) show(p.pts, p.kind === 'bridge' ? 'rgba(255,255,255,.75)' : C.coolDim + '.5)');
    if (g.tool === 'bridge' && g.bridgePick) {
      const p = g.bridgePick;
      show(p.pts, 'rgba(255,255,255,.75)');
      const need = (Object.keys(p.need) as (keyof typeof GOODS)[]).map((k) => `${p.need[k]} ${GOODS[k].name.toLowerCase()}`).join(', ');
      this.label(`Bridge, ${Math.round((p.pts.length / 2 - 1) * 100)} m: ${need}`, this.sx(p.pts[0]), this.sy(p.pts[1]) - 16, C.text, 13);
    }
  }

  route(plan: NonNullable<typeof game.plan>) {
    const x = this.x;
    for (const [res, col] of [[plan.first?.toSrc, 'rgba(168,210,227,.8)'], [plan.first?.toDst, 'rgba(168,210,227,.8)'], [plan.toSrc, 'rgba(168,210,227,.8)'], [plan.toDst, plan.ok ? '#fff1d8' : C.bad]] as const) {
      if (!res) continue;
      this.way(res.legs);
      x.strokeStyle = col;
      x.lineWidth = 2.4;
      x.setLineDash([8, 7]);
      x.lineDashOffset = -this.time * 22;
      x.stroke();
    }
    x.setLineDash([]);
  }

  selectedRoute() {
    const s = game.sel;
    if (s?.kind !== 'robot') return;
    const r = game.sim.robot(s.id);
    if (!r) return;
    this.way(r.legs.map((l, i) => (i === 0 && !r.at ? { ...l, a: r.s } : l)));
    this.x.strokeStyle = '#fff1d8';
    this.x.lineWidth = 2;
    this.x.stroke();
  }

  label(text: string, px: number, py: number, col: string, size = 13, weight = 400, align: CanvasTextAlign = 'center', font = FONT) {
    if (this.barred(py)) return;
    const x = this.x;
    x.font = `${weight} ${size}px ${font}`;
    x.textAlign = align;
    x.lineWidth = 3.5;
    x.strokeStyle = 'rgba(9,12,15,.85)';
    x.strokeText(text, px, py);
    x.fillStyle = col;
    x.fillText(text, px, py);
  }

  // Places and their labels -----------------------------------------------------------------------

  radius(p: Place) {
    return (p.kind === 'city' ? 13 : 8.5) + Math.min(7, game.cam.z * 0.35) + (p.size - 1) * 1.6;
  }
  /** Boxes with the goods a place asks for, so the map itself can be clicked to send them. */
  tags: { x: number; y: number; w: number; h: number; order: Order }[] = [];
  private spots = new Map<string, { x: number; y: number; align: CanvasTextAlign; note: string; bad: boolean; side: number; hide: boolean }>();
  private widths = new Map<string, number>();
  private wide(t: string, size: number) {
    const k = size + t;
    let w = this.widths.get(k);
    if (w === undefined) {
      this.x.font = `400 ${size}px ${FONT}`;
      this.widths.set(k, (w = this.x.measureText(t).width));
      if (this.widths.size > 400) this.widths.clear();
    }
    return w;
  }
  /** A figure to show under a place's name while something about it is being decided. */
  private noteFor(p: Place): [string, boolean] {
    const g = game;
    const d = g.draft;
    if (d && p.joined) {
      if (d.dst === p.id) {
        const n = d.good ? g.sim.want(p.id, d.good) : 0;
        return [n >= 1 ? `wants ${Math.ceil(n)}` : '', false];
      }
      const n = d.good ? g.sim.spare(p.id, d.good) : 0;
      return [n >= 1 ? `${Math.floor(n)} spare` : '', false];
    }
    if (!d && g.sel?.kind !== 'good' && g.cam.z > 2.2) {
      const a = g.sim.s.asks?.find((q) => q.node === p.id);
      if (p.plan) return [`${planName(p.plan).toLowerCase()} ${Math.floor((p.plan.progress || planShare(p.plan)) * 100)}%`, behind(g.sim, p)];
      if (a) return [`asks: ${ASKS[a.what as AskKind].name.toLowerCase()}`, false];
    }
    if (g.sel?.kind === 'good') {
      const f = this.flow;
      const u = f?.users.find((q) => q.p.id === p.id);
      if (u) return [u.days < 0.05 ? 'none left' : `${u.days > 9 ? '9+' : u.days.toFixed(1)} days`, u.days < 1];
      const m = f?.makers.find((q) => q.p.id === p.id);
      if (m) return [`makes ${Math.round(m.a)} a day`, false];
    }
    return ['', false];
  }
  /** Finds a side for every name where it does not cover another place, name or tag. */
  private arrange() {
    const z = game.cam.z;
    const list = game.sim.s.places
      .map((p) => ({ p, px: this.sx(p.x), py: this.sy(p.y), R: this.radius(p) }))
      .filter((q) => q.px > -160 && q.py > -90 && q.px < this.w + 160 && q.py < this.h + 90);
    type Box = [number, number, number, number];
    const taken: Box[] = list.map((q) => [q.px - q.R - 5, q.py - q.R - 5, q.px + q.R + 5, q.py + q.R + 5]);
    this.tags = [];
    for (const q of list) {
      if (game.sel?.kind === 'good' || game.tool === 'connect' || z < 1.7) continue;
      const all = game.sim.s.orders.filter((o) => o.node === q.p.id && (z > 5 || o.late || o.urgent)).slice(0, 4);
      const w = 24;
      const up = q.p.plan ? 42 : 31;
      all.forEach((order, i) => this.tags.push({ x: q.px - (all.length * w) / 2 + i * w + 1, y: q.py - q.R - up, w: 22, h: 22, order }));
      if (all.length) taken.push([q.px - (all.length * w) / 2, q.py - q.R - up, q.px + (all.length * w) / 2, q.py - q.R - up + 23]);
    }
    const hit = (b: Box) => taken.reduce((n, t) => n + Math.max(0, Math.min(b[2], t[2]) - Math.max(b[0], t[0])) * Math.max(0, Math.min(b[3], t[3]) - Math.max(b[1], t[1])), 0);
    const next = new Map<string, { x: number; y: number; align: CanvasTextAlign; note: string; bad: boolean; side: number; hide: boolean }>();
    const rank = (p: Place) => (p.kind === 'city' ? 2 : p.dc ? 0 : 1);
    list.sort((a, b) => rank(b.p) - rank(a.p));
    for (const { p, px, py, R } of list) {
      const size = p.kind === 'city' ? 18 : 15;
      const [note, bad] = this.noteFor(p);
      const w = Math.max(this.wide(p.name, size), note ? note.length * 8 : 0);
      const h = size + (note ? 17 : 0);
      const near = R + (p.dc ? 4 : p.plan ? 18 : 9);
      const sides: { x: number; y: number; align: CanvasTextAlign; box: Box }[] = [
        { x: px, y: py + near + size * 0.8, align: 'center', box: [px - w / 2, py + near, px + w / 2, py + near + h] },
        { x: px + near, y: py + size * 0.32, align: 'left', box: [px + near, py - size / 2, px + near + w, py - size / 2 + h] },
        { x: px - near, y: py + size * 0.32, align: 'right', box: [px - near - w, py - size / 2, px - near, py - size / 2 + h] },
        { x: px, y: py - near - 4 - (h - size), align: 'center', box: [px - w / 2, py - near - h - 2, px + w / 2, py - near] },
      ];
      const was = this.spots.get(p.id)?.side;
      let best = 0;
      let low = 1e9;
      sides.forEach((q, i) => {
        // Staying put beats a slightly better spot, so names do not hop about while the map moves.
        const c = hit(q.box) + i * 14 - (i === was ? 90 : 0);
        if (c < low) (low = c), (best = i);
      });
      // Two names on top of each other tell nobody anything, so the lesser one waits until there is room.
      const hide = p.kind !== 'city' && hit(sides[best].box) > 24;
      if (!hide) taken.push(sides[best].box);
      next.set(p.id, { x: sides[best].x, y: sides[best].y, align: sides[best].align, note, bad, side: best, hide });
    }
    this.spots = next;
  }

  private flow: ReturnType<typeof flowOf> | null = null;
  /** Who is short of a good, and who makes it. */
  rings(g: GoodId) {
    const x = this.x;
    const f = (this.flow = flowOf(game.sim, g));
    const ring = (p: Place, r: number, col: string) => {
      x.beginPath();
      x.arc(this.sx(p.x), this.sy(p.y), this.radius(p) + r, 0, 7);
      x.fillStyle = col + '.16)';
      x.fill();
      x.strokeStyle = col + '1)';
      x.lineWidth = 1.6;
      x.stroke();
    };
    const top = Math.max(1, ...f.makers.map((m) => m.a));
    for (const m of f.makers) if (m.on) ring(m.p, 8 + 12 * (m.a / top), C.netDim);
    for (const u of f.users) if (u.days < 1.5) ring(u.p, 6 + 20 * (1 - Math.min(1, u.days / 1.5)), C.badDim);
  }

  /** Standing orders as arcs, as wide as the crates they have moved. */
  arcs() {
    const g = game;
    const c = g.sel?.kind === 'place' ? g.sim.place(g.sel.id) : null;
    const hub = g.tool === 'connect' ? g.hub : c?.dc ? c.id : '';
    if (g.tab !== 'routine' && !hub) return;
    const list = g.sim.s.standing.filter((o) => !hub || g.tab === 'routine' || o.a === hub || o.b === hub);
    const top = Math.max(1, ...list.map((o) => o.moved));
    const x = this.x;
    const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const [ax, ay, bx, by] = [this.sx(a.x), this.sy(a.y), this.sx(b.x), this.sy(b.y)];
      // Always bowed the same way, whichever end is named first.
      const k = ax < bx || (ax === bx && ay < by) ? 0.16 : -0.16;
      x.beginPath();
      x.moveTo(ax, ay);
      x.quadraticCurveTo((ax + bx) / 2 + (by - ay) * k, (ay + by) / 2 - (bx - ax) * k, bx, by);
    };
    for (const pass of [0, 1])
      for (const o of list) {
        const on = g.openOrder === o.id || (hub !== '' && (o.a === hub || o.b === hub));
        if (+on !== pass) continue;
        const a = g.sim.node(o.a);
        const b = g.sim.node(o.b);
        if (!a || !b) continue;
        curve(a, b);
        x.lineWidth = 1.2 + 6 * (o.moved / top);
        x.strokeStyle = on ? C.coolDim + '.95)' : C.netDim + (o.paused ? '.2)' : '.5)');
        if (o.paused) x.setLineDash([4, 6]);
        x.stroke();
        x.setLineDash([]);
      }
    const d = g.soDraft;
    const a = d?.a && g.sim.node(d.a);
    if (!a) return;
    const b = d.b ? g.sim.node(d.b) : this.toMap(this.mouse.x, this.mouse.y);
    if (!b) return;
    curve(a, b);
    x.lineWidth = 2.4;
    x.strokeStyle = C.cool;
    if (!d.b) x.setLineDash([7, 6]);
    x.stroke();
    x.setLineDash([]);
  }

  private barred(y: number) {
    return y < 30 || y > this.h - 26;
  }
  /** Name and order tags of a place. Drawn last, so that nothing covers them. */
  names(p: Place) {
    // Nothing is written under the bars at the top and bottom of the screen.
    if (this.barred(this.sy(p.y))) return;
    const x = this.x;
    const sel = game.sel?.id === p.id;
    const hov = game.hover?.id === p.id;
    const at = this.spots.get(p.id);
    if (at && (sel || hov || (!at.hide && (game.cam.z > 1.5 || p.kind === 'city')))) {
      this.label(p.name, at.x, at.y, p.joined ? C.text : C.dim, p.kind === 'city' ? 18 : 15, 400, at.align);
      if (at.note) this.label(at.note, at.x, at.y + 16, at.bad ? C.bad : C.text, 13, 400, at.align, MONO);
    }
    let told = null as { t: { x: number; y: number; order: Order }; way: number } | null;
    for (const t of this.tags) {
      if (t.order.node !== p.id) continue;
      const o = t.order;
      const way = Math.floor(game.sim.due(o.node, o.good));
      const covered = way >= o.qty - o.done;
      const on = Math.abs(this.mouse.x - t.x - 11) < 12 && Math.abs(this.mouse.y - t.y - 11) < 12;
      if (covered && !on) x.globalAlpha = 0.55;
      x.fillStyle = on ? 'rgba(36,52,60,.96)' : 'rgba(10,14,16,.9)';
      x.fillRect(t.x, t.y, t.w, t.h);
      x.strokeStyle = o.late ? C.bad : on ? C.cool : o.urgent ? C.text : C.hair + '.4)';
      x.lineWidth = o.late ? 1.8 : 1;
      x.strokeRect(t.x + 0.5, t.y + 0.5, t.w - 1, t.h - 1);
      x.save();
      x.translate(t.x + 3, t.y + 3);
      x.strokeStyle = GOODS[o.good].color;
      x.lineWidth = 1.4;
      x.stroke(icon(o.good));
      x.restore();
      x.globalAlpha = 1;
      if (covered) {
        x.fillStyle = C.cool;
        x.fillRect(t.x, t.y + t.h - 1, t.w, 2);
      }
      if (on) told = { t, way };
    }
    if (!told) return;
    const o = told.t.order;
    const left = o.due - game.sim.min;
    const due = o.late ? 'late' : `due in ${left < 90 ? `${Math.max(1, Math.round(left))}m` : `${Math.round(left / 60)}h`}`;
    this.label(`${amount(o.qty - o.done, o.good)}, ${due}${told.way ? `, ${told.way} on the way` : ''}`, told.t.x + 11, told.t.y - 9, C.text, 13);
  }

  place(p: Place) {
    const x = this.x;
    const px = this.sx(p.x);
    const py = this.sy(p.y);
    if (px < -160 || py < -90 || px > this.w + 160 || py > this.h + 90) return;
    const g = game;
    const city = p.kind === 'city';
    const R = this.radius(p);
    const sel = g.sel?.id === p.id || g.draft?.dst === p.id || g.draft?.src === p.id || g.soDraft?.a === p.id || g.soDraft?.b === p.id || (g.tool === 'connect' && g.hub === p.id);
    const hov = g.hover?.id === p.id;
    const shape = (r: number) => {
      x.beginPath();
      const n = city ? 6 : 4;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + (p.dc ? Math.PI / 4 : 0);
        x[i ? 'lineTo' : 'moveTo'](px + Math.cos(a) * r, py + Math.sin(a) * r);
      }
      x.closePath();
    };
    if (sel || hov) {
      x.beginPath();
      x.arc(px, py, R + 9 + (sel ? Math.sin(this.time * 4) * 1.2 : 0), 0, 7);
      x.strokeStyle = C.coolDim + (sel ? '1)' : '.5)');
      x.lineWidth = 1.6;
      x.stroke();
    }
    shape(R);
    x.fillStyle = 'rgba(10,14,16,.92)';
    x.fill();
    x.strokeStyle = p.joined ? C.net : C.dim;
    x.lineWidth = p.joined ? 1.7 : 1.2;
    if (!p.joined) x.setLineDash([4, 3]);
    x.stroke();
    x.setLineDash([]);
    if (p.dc) {
      // Three shelves, lit as they fill.
      const f = (total(p.stock) / capacity(p)) * 3;
      for (let i = 0; i < 3; i++) {
        x.fillStyle = C.netDim + '.22)';
        x.fillRect(px - R * 0.44, py + R * (0.26 - i * 0.32), R * 0.88, R * 0.17);
        x.fillStyle = C.net;
        x.fillRect(px - R * 0.44, py + R * (0.26 - i * 0.32), R * 0.88 * Math.min(1, Math.max(0, f - i)), R * 0.17);
      }
    } else {
      shape(R * 0.42);
      if (p.joined) {
        x.fillStyle = C.net;
        x.fill();
      }
      x.stroke();
      // How much of what it needs it is getting. Quiet when all is well.
      x.beginPath();
      if (p.joined) x.arc(px, py, R + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.sat);
      else x.arc(px, py, R + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p.trust / defOf(p.key).joinAt));
      x.lineWidth = 1.6;
      x.strokeStyle = !p.joined ? C.cool : p.sat > 0.72 ? C.hair + '.45)' : C.badDim + '.95)';
      x.stroke();
    }
    if (p.plan) {
      // Materials that have arrived for what is being built, then the crew's work.
      const work = p.plan.progress > 0;
      x.beginPath();
      x.arc(px, py, R + 14, 0, 7);
      x.strokeStyle = C.netDim + '.22)';
      x.lineWidth = 4;
      x.stroke();
      x.beginPath();
      x.arc(px, py, R + 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (work ? p.plan.progress : planShare(p.plan)));
      x.strokeStyle = behind(g.sim, p) ? C.bad : C.net;
      x.stroke();
    }
    // A queue is the first sign that something here cannot keep up.
    const line = g.sim.s.robots.filter((r) => r.at === p.id && r.wait.startsWith('Waiting for')).length;
    if (line > 1 && g.cam.z > 1.7) this.label(`${line} waiting`, px + R + 12, py - R * 0.7, C.bad, 13, 400, 'left');
  }

  struct(s: Struct) {
    const x = this.x;
    const px = this.sx(s.x);
    const py = this.sy(s.y);
    const sel = game.sel?.id === s.id || game.draft?.dst === s.id;
    const hov = game.hover?.id === s.id;
    if (px < -200 || py < -200 || px > this.w + 200 || py > this.h + 200) return;
    if ((s.kind === 'generator' || s.kind === 'shelter') && (sel || hov || game.tool === s.kind)) {
      x.beginPath();
      x.arc(px, py, (s.kind === 'shelter' ? SHELTER_RADIUS : GEN_RADIUS) * game.cam.z, 0, 7);
      x.strokeStyle = C.netDim + '.45)';
      x.lineWidth = 1;
      x.setLineDash([5, 5]);
      x.stroke();
      x.setLineDash([]);
    }
    // From high up a site is only a small mark, so that robots stand out from what they pass.
    if (game.cam.z < 3.6 && !sel && !hov && s.state === 'done' && s.cond > 10 && (s.kind === 'generator' || s.kind === 'shelter')) {
      x.beginPath();
      if (s.kind === 'generator') x.moveTo(px, py - 5), x.lineTo(px, py + 5);
      else x.moveTo(px - 4, py + 2), x.lineTo(px, py - 3), x.lineTo(px + 4, py + 2);
      x.lineWidth = 3.4;
      x.strokeStyle = 'rgba(11,15,18,.9)';
      x.stroke();
      x.lineWidth = 1.5;
      x.strokeStyle = C.net;
      x.stroke();
      return;
    }
    const r = Math.max(4.5, Math.min(9, game.cam.z * 0.7));
    if (sel || hov) {
      x.beginPath();
      x.arc(px, py, r + 7, 0, 7);
      x.strokeStyle = C.coolDim + (sel ? '1)' : '.5)');
      x.lineWidth = 1.5;
      x.stroke();
    }
    x.beginPath();
    x.arc(px, py, r, 0, 7);
    x.fillStyle = 'rgba(11,15,18,.90)';
    x.fill();
    x.lineWidth = 1.6;
    x.strokeStyle = s.state === 'done' ? (s.cond <= 10 || (game.lens === 'wear' && s.cond < 70) ? C.bad : C.net) : C.cool;
    if (s.state !== 'done') x.setLineDash([3, 3]);
    x.stroke();
    x.setLineDash([]);
    if (s.kind !== 'generator') {
      x.fillStyle = '#b9ccd4';
      if (s.kind === 'bridge') x.fillRect(px - r * 0.55, py - 1, r * 1.1, 2);
      else if (s.kind === 'shelter') {
        x.beginPath();
        x.moveTo(px - r * 0.6, py + r * 0.1);
        x.lineTo(px, py - r * 0.5);
        x.lineTo(px + r * 0.6, py + r * 0.1);
        x.moveTo(px - r * 0.36, py + r * 0.05);
        x.lineTo(px - r * 0.36, py + r * 0.55);
        x.moveTo(px + r * 0.36, py + r * 0.05);
        x.lineTo(px + r * 0.36, py + r * 0.55);
        x.strokeStyle = s.state === 'done' ? C.net : '#b9ccd4';
        x.lineWidth = 1.5;
        x.stroke();
      } else if (s.kind === 'dc') for (const k of [-0.42, -0.08, 0.26]) x.fillRect(px - r * 0.45, py + r * k, r * 0.9, r * 0.18);
      else if (s.kind === 'rail') for (const k of [-0.3, 0.3]) x.fillRect(px + r * k - 0.7, py - r * 0.5, 1.4, r);
      else x.fillRect(px - 1.2, py - r * 0.5, 2.4, r);
    }
    if (s.kind === 'generator') {
      x.beginPath();
      x.moveTo(px + r * 0.15, py - r * 0.65);
      x.lineTo(px - r * 0.38, py + r * 0.12);
      x.lineTo(px + r * 0.02, py + r * 0.12);
      x.lineTo(px - r * 0.12, py + r * 0.65);
      x.lineTo(px + r * 0.4, py - r * 0.14);
      x.lineTo(px, py - r * 0.14);
      x.closePath();
      x.fillStyle = s.state === 'done' ? C.net : '#b9ccd4';
      x.fill();
    }
    if (s.state !== 'done' || (s.fix && !s.pts)) {
      const f = s.state === 'build' ? s.progress : suppliedShare(s);
      x.beginPath();
      x.arc(px, py, r + 3.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f);
      x.strokeStyle = s.state === 'build' ? C.text : s.fix ? C.bad : C.net;
      x.lineWidth = 2.4;
      x.stroke();
    }
    if (game.lens === 'wear' && s.state === 'done' && s.cond < 70) this.label(`${Math.round(s.cond)}%`, px, py - r - 7, C.bad, 13);
    if ((game.cam.z > 16 && !s.pts && s.kind !== 'rail') || sel || hov) this.label(s.name, px, py + r + 17, C.dim, 13);
  }

  robots(alpha: number) {
    const x = this.x;
    const z = game.cam.z;
    const parked = new Map<string, number>();
    for (const r of game.sim.s.robots) {
      const sel = game.sel?.id === r.id;
      if (r.at) {
        const n = (parked.get(r.at) ?? 0) + 1;
        parked.set(r.at, n);
        if (!sel && r.state !== 'stranded') continue;
      }
      const f = game.speed ? alpha : 1;
      const [ox, oy] = z > 7 ? this.lean(r) : [0, 0];
      const wx = (r.px ?? r.x) + (r.x - (r.px ?? r.x)) * f + ox;
      const wy = (r.py ?? r.y) + (r.y - (r.py ?? r.y)) * f + oy;
      const px = this.sx(wx);
      const py = this.sy(wy);
      if (px < -20 || py < -20 || px > this.w + 20 || py > this.h + 20) continue;
      if (this.night && !r.at && r.state !== 'stranded') z < 6 ? this.halo(px, py, 8, 0.6) : this.lamp(px, py, r.heading, Math.min(46, z * 3));
      this.robot(r, px, py, sel, z);
      x.globalAlpha = 1;
    }
    // Parked robots as a small count beside their place.
    if (z > 2.2)
      for (const [id, n] of parked) {
        const nd = game.sim.node(id) ?? game.sim.struct(id);
        if (!nd) continue;
        const px = this.sx(nd.x) + 24 + Math.min(7, z * 0.35);
        const py = this.sy(nd.y) - 2;
        x.fillStyle = C.net;
        const k = Math.min(n, 5);
        for (let i = 0; i < k; i++) {
          x.beginPath();
          x.arc(px + 6 + i * 6, py, 2, 0, 7);
          x.fill();
        }
        if (n > 5) this.label(String(n), px + 38, py + 5, C.net, 13, 400, 'left');
      }
  }

  robot(r: Robot, px: number, py: number, sel: boolean, z: number) {
    const x = this.x;
    const col = r.state === 'stranded' ? C.bad : C.net;
    const full = r.cargo.length > 0;
    if (game.focusGroup && r.group !== game.focusGroup && !sel) x.globalAlpha = 0.25;
    if (r.state === 'stranded') {
      const t = (this.time * 0.8) % 1;
      x.beginPath();
      x.arc(px, py, 6 + t * 16, 0, 7);
      x.strokeStyle = `rgba(240,122,102,${1 - t})`;
      x.lineWidth = 2;
      x.stroke();
    }
    if (sel) {
      x.beginPath();
      x.arc(px, py, 14, 0, 7);
      x.strokeStyle = C.cool;
      x.lineWidth = 1.4;
      x.stroke();
    }
    if (z < 6 && !sel) {
      // Filled when carrying something, hollow when empty.
      const q = r.type === 'heavy' ? 3.4 : 2.7;
      x.beginPath();
      x.arc(px, py, q, 0, 7);
      x.fillStyle = full ? col : C.ink;
      x.fill();
      x.strokeStyle = full ? C.ink : col;
      x.lineWidth = 1.2;
      x.stroke();
      return;
    }
    const k = Math.max(0.85, Math.min(1.7, z / 13));
    x.save();
    x.translate(px, py);
    x.rotate(r.heading);
    x.scale(k, k);
    const walk = r.state === 'move' && game.speed ? Math.sin(this.time * 9 + r.born) : 0;
    x.strokeStyle = col;
    x.fillStyle = C.ink;
    x.lineWidth = 1.3;
    if (r.type === 'light') {
      for (const s of [-1, 1]) {
        x.beginPath();
        x.moveTo(0, s * 2);
        x.lineTo(3 + s * walk * 2.5, s * 5.5);
        x.lineTo(5 + s * walk * 3, s * 5);
        x.stroke();
      }
      x.beginPath();
      x.moveTo(5.5, 0);
      x.lineTo(0, 3);
      x.lineTo(-4.5, 2);
      x.lineTo(-4.5, -2);
      x.lineTo(0, -3);
      x.closePath();
    } else if (r.type === 'heavy') {
      for (const [lx, s, p] of [[4, -1, 1], [4, 1, -1], [-4, -1, -1], [-4, 1, 1]]) {
        x.beginPath();
        x.moveTo(lx, s * 3.5);
        x.lineTo(lx + p * walk * 1.8, s * 7.5);
        x.stroke();
      }
      x.beginPath();
      x.moveTo(8, -2);
      x.lineTo(8, 2);
      x.lineTo(5, 4.5);
      x.lineTo(-6.5, 4.5);
      x.lineTo(-6.5, -4.5);
      x.lineTo(5, -4.5);
      x.closePath();
    } else {
      x.fillStyle = col;
      for (const lx of [-4, 0, 4]) for (const s of [-1, 1]) x.fillRect(lx - 1.2, s * 4 - 0.8, 2.6, 1.7);
      x.fillStyle = C.ink;
      x.beginPath();
      x.moveTo(7.5, -1.2);
      x.lineTo(7.5, 1.2);
      x.lineTo(4, 3);
      x.lineTo(-6, 3);
      x.lineTo(-6, -3);
      x.lineTo(4, -3);
      x.closePath();
    }
    x.fill();
    x.stroke();
    if (r.cargo.length) {
      x.fillStyle = GOODS[r.cargo[0].good].color;
      const q = r.type === 'heavy' ? 5 : 3.4;
      x.fillRect(-q, -q / 2, q, q);
      if (r.cargo[1]) {
        x.fillStyle = GOODS[r.cargo[1].good].color;
        x.fillRect(0.4, -q / 2, q * 0.7, q);
      }
    }
    x.restore();
    if (r.battery < batteryCap(r) * 0.15 || r.wait) {
      x.beginPath();
      x.arc(px + 9, py - 9, 2.6, 0, 7);
      x.fillStyle = C.bad;
      x.fill();
    }
    if (sel) this.label(r.name, px, py - 20, C.text, 13, 400, 'center', MONO);
  }

  stroke() {
    const s = game.stroke;
    const x = this.x;
    if (game.tool !== 'draw' && game.tool !== 'edit' && game.tool !== 'rail') return;
    // Show where a line can start or should end.
    const d = game.draft;
    if (d && game.tool === 'draw') {
      for (const [id, on] of [[d.src, !s], [d.dst, !!s]] as const) {
        const p = id && on ? game.locate(id) : null;
        if (!p) continue;
        const t = (this.time * 0.9) % 1;
        x.beginPath();
        x.arc(this.sx(p.x), this.sy(p.y), 22 + t * 26, 0, 7);
        x.strokeStyle = `rgba(255,241,216,${0.9 * (1 - t)})`;
        x.lineWidth = 2;
        x.stroke();
      }
    }
    if (!s) return;
    const line = (pts: { x: number; y: number }[], w: number, c: string) => {
      x.beginPath();
      pts.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](this.sx(p.x), this.sy(p.y)));
      x.lineWidth = w;
      x.strokeStyle = c;
      x.stroke();
    };
    const soft = (pts: { x: number; y: number }[]) =>
      pts.map((p, i) => {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        return i === 0 || i === pts.length - 1 ? p : { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
      });
    for (const l of s.legs) {
      const p = soft(soft(l));
      line(p, 9, 'rgba(255,241,216,.13)');
      line(p, 2.6, '#ffe3b3');
    }
    const aim = s.aim;
    const ways = game.ways();
    game.wayTags = [];
    if (ways.length > 1) {
      ways.forEach((w, i) => {
        if (i === s.pick) return;
        const p = soft(soft(w.path));
        line(p, 5, 'rgba(9,12,15,.5)');
        line(p, 1.7, 'rgba(230,234,232,.62)');
      });
      const p = soft(soft(ways[s.pick].path));
      line(p, 9, C.coolDim + '.16)');
      line(p, 2.6, '#fff');
    }
    const last = s.ways[s.ways.length - 1] ?? s.from;
    if (ways.length > 1) this.wayNames(ways, s.pick);
    else if (aim?.path) {
      const p = soft(soft(aim.path));
      line(p, 9, 'rgba(255,241,216,.09)');
      x.setLineDash(game.finishing() ? [] : [7, 6]);
      line(p, 2.2, game.finishing() ? '#fff' : 'rgba(255,227,179,.8)');
      x.setLineDash([]);
    } else if (aim) {
      // Still searching, or no way through.
      x.setLineDash([2, 7]);
      line([last, aim.to], 1.6, aim.state === null ? C.bad : 'rgba(255,241,216,.4)');
      x.setLineDash([]);
      if (aim.state === null) this.label(game.tool === 'rail' ? 'Too steep for track' : 'No way through', this.sx(aim.to.x), this.sy(aim.to.y) - 14, C.bad, 13);
    }
    for (const w of [s.from, ...s.ways]) {
      x.beginPath();
      x.arc(this.sx(w.x), this.sy(w.y), 4.5, 0, 7);
      x.fillStyle = C.ink;
      x.fill();
      x.strokeStyle = '#ffe3b3';
      x.lineWidth = 2;
      x.stroke();
    }
  }

  /** A name and what it costs beside each way, where it is furthest from the others and in plain view. */
  private wayNames(ways: Way[], pick: number) {
    const x = this.x;
    const tray = document.querySelector('.tray')?.getBoundingClientRect();
    const [x0, y0, x1, y1] = [78, 60, this.w - 20, (tray && tray.height ? tray.top : this.h) - 12];
    const set: { x: number; y: number; w: number; h: number; i: number }[] = [];
    const ends = [ways[0].path[0], ways[0].path[ways[0].path.length - 1]].map((p) => [this.sx(p.x), this.sy(p.y)]);
    ways.forEach((w, i) => {
      const far = w.survey.battery > batteryCap(game.walker().kit);
      const say = `${w.km.toFixed(1)} km, ${dur(w.survey.t)}, ${pct(w.survey.fall)} falls${far ? ', needs a charger' : ''}`;
      x.font = `400 13px ${FONT}`;
      const wide = Math.max(x.measureText(say).width, 78) + 22;
      const high = 42;
      let best = null as { x: number; y: number; v: number } | null;
      w.path.forEach((p, k) => {
        const [px, py] = [this.sx(p.x), this.sy(p.y)];
        if (px < x0 || py < y0 || px > x1 || py > y1) return;
        for (const [ax, ay] of [[px + 14, py - high / 2], [px - 14 - wide, py - high / 2], [px - wide / 2, py - high - 12], [px - wide / 2, py + 12]]) {
          if (ax < x0 || ay < y0 || ax + wide > x1 || ay + high > y1) continue;
          if (set.some((o) => ax < o.x + o.w + 6 && ax + wide + 6 > o.x && ay < o.y + o.h + 6 && ay + high + 6 > o.y)) continue;
          // Both places, and what hangs above them, stay free. The panel names every way too, so a label can be left out.
          if (ends.some(([ex, ey]) => ax < ex + 40 && ax + wide > ex - 40 && ay < ey + 34 && ay + high > ey - 46)) continue;
          const v = Math.min(w.apart[k] ?? 0, 30) - Math.abs(k / w.path.length - 0.5) * 6;
          if (!best || v > best.v) best = { x: ax, y: ay, v };
        }
      });
      if (!best) return;
      set.push({ x: best.x, y: best.y, w: wide, h: high, i });
      const on = i === pick;
      x.fillStyle = on ? 'rgba(20,32,38,.95)' : 'rgba(10,14,16,.86)';
      x.fillRect(best.x, best.y, wide, high);
      x.strokeStyle = on ? C.cool : C.hair + '.3)';
      x.lineWidth = 1;
      x.strokeRect(best.x + 0.5, best.y + 0.5, wide - 1, high - 1);
      x.textAlign = 'left';
      x.font = `500 13px ${FONT}`;
      x.fillStyle = on ? '#fff' : C.text;
      x.fillText(wayName(w.kind), best.x + 11, best.y + 17);
      x.font = `400 13px ${FONT}`;
      x.fillStyle = C.dim;
      x.fillText(say, best.x + 11, best.y + 33);
    });
    game.wayTags = set.map((t) => {
      const a = this.toMap(t.x, t.y);
      return { x: a.x, y: a.y, w: t.w / game.cam.z, h: t.h / game.cam.z, i: t.i };
    });
  }

  mouse = { x: -99, y: -99 };
  toolGhost() {
    if (game.tool !== 'generator' && game.tool !== 'shelter' && game.tool !== 'dc') return;
    const reach = game.tool === 'dc' ? 6 : game.tool === 'shelter' ? SHELTER_RADIUS : GEN_RADIUS;
    const x = this.x;
    const m = this.toMap(this.mouse.x, this.mouse.y);
    const at = game.siteSpot(m.x, m.y);
    const px = this.sx(at.x);
    const py = this.sy(at.y);
    x.beginPath();
    x.arc(px, py, reach * game.cam.z, 0, 7);
    x.fillStyle = C.netDim + '.07)';
    x.fill();
    x.strokeStyle = C.netDim + '.8)';
    x.lineWidth = 1.5;
    x.stroke();
    x.beginPath();
    x.arc(px, py, 5, 0, 7);
    x.stroke();
    const bt = btAt(game.sim, at.x, at.y);
    const no = game.tool === 'dc' ? centreSpot(game.sim, at.x, at.y) : '';
    this.label(no || (bt ? 'BTs here, so crews must wait' : at.lane ? 'On a lane' : 'No lane here yet'), px, py - 14, no || bt || !at.lane ? C.bad : C.text, 13);
  }
}

export function suppliedShare(s: Struct) {
  let a = 0;
  let b = 0;
  for (const g of Object.keys(s.need) as (keyof typeof GOODS)[]) {
    a += Math.min(s.got[g] ?? 0, s.need[g]!);
    b += s.need[g]!;
  }
  return b ? a / b : 1;
}
