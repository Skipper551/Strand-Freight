import { game } from '../game';
import { capacity, centreSpot, total } from '../sim/centre';
import { GEN_RADIUS, SHELTER_RADIUS } from '../sim/graph';
import { GOODS, kgOf } from '../sim/goods';
import { laid, SECTION, TRAIN_KG } from '../sim/rail';
import { batteryCap } from '../sim/robotTypes';
import { H, N, W } from '../sim/terrain';
import { btAt, campReach, GH, GRID, GW, rainGrid } from '../sim/wild';
import type { Lane, Place, RailLine, Robot, Struct } from '../sim/types';
import { TerrainGL } from './terrainGL';

export const C = {
  net: '#f5b45c', netDim: 'rgba(245,180,92,', ink: '#0b0f12', text: '#eaf0f2', dim: '#a3b1b8',
  bad: '#ee7461', warn: '#e9c874', good: '#a4d3b6', cool: '#a8d2e3', coolDim: 'rgba(168,210,227,',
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
  private rainPx = new Float32Array(N);
  private btPx = new Float32Array(N);
  private rainG = new Float32Array(GW * GH);
  private powerFade = 0;
  private lastTerrain = 0;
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
  /** The left panel covers part of the map, so its middle sits to the right. */
  get mid() {
    return this.w / 2 + (game.screen === 'play' ? 148 : 0);
  }
  sx = (x: number) => (x - game.cam.x) * game.cam.z + this.mid;
  sy = (y: number) => (y - game.cam.y) * game.cam.z + this.h / 2;
  toMap(px: number, py: number) {
    return { x: (px - this.mid) / game.cam.z + game.cam.x, y: (py - this.h / 2) / game.cam.z + game.cam.y };
  }
  minZoom() {
    return Math.max(1.2, Math.min((this.w - 296) / (W + 10), this.h / (H + 24)));
  }
  zoomAt(px: number, py: number, k: number) {
    const c = game.cam;
    const m = this.toMap(px, py);
    c.z = Math.min(42, Math.max(this.minZoom(), c.z * k));
    c.x = m.x - (px - this.mid) / c.z;
    c.y = m.y - (py - this.h / 2) / c.z;
    game.camTo = null;
    this.clamp();
  }
  clamp() {
    const c = game.cam;
    c.x = Math.min(W, Math.max(0, c.x));
    c.y = Math.min(H, Math.max(0, c.y));
  }

  frame(now: number, dt: number, alpha: number) {
    this.time += dt;
    const g = game;
    const sim = g.sim;
    if (this.seenSim !== sim) {
      this.seenSim = sim;
      this.gl.setTerrain(sim.terrain);
      this.seenTrail = this.seenVer = -1;
      this.lastCam = '';
    }
    if (g.camTo) {
      const k = 1 - Math.exp(-dt * 6);
      const z = g.camTo.z ?? g.cam.z;
      g.cam.x += (g.camTo.x - g.cam.x) * k;
      g.cam.y += (g.camTo.y - g.cam.y) * k;
      g.cam.z *= Math.pow(z / g.cam.z, k);
      if (Math.abs(g.camTo.x - g.cam.x) + Math.abs(g.camTo.y - g.cam.y) + Math.abs(z - g.cam.z) < 0.05) g.camTo = null;
    }
    if (g.screen === 'title') {
      g.cam.z = Math.max(4, this.minZoom() * 1.6);
      g.cam.x = W / 2 + Math.sin(now / 40000) * 120;
      g.cam.y = 130 + Math.cos(now / 52000) * 40;
    }
    const sky = `${sim.weatherVersion},${g.forecast}`;
    if ((this.seenTrail !== sim.trailVersion || this.seenVer !== sim.version || this.seenSky !== sky) && now - this.lastDyn > 450) {
      this.layers(sim);
      this.gl.setDynamic(sim.trail, this.rainPx, this.btPx);
      this.seenSky = sky;
      this.seenTrail = sim.trailVersion;
      this.seenVer = sim.version;
      this.lastDyn = now;
      this.lastCam = '';
    }
    const showPower = g.tool === 'generator' || g.tool === 'draw' || g.tab === 'build';
    const pf = this.powerFade + ((showPower ? 1 : 0) - this.powerFade) * Math.min(1, dt * 7);
    this.powerFade = Math.abs(pf - (showPower ? 1 : 0)) < 0.01 ? (showPower ? 1 : 0) : pf;
    const intro = g.introAt ? Math.min(1, (now - g.introAt) / 2600) : 1;
    // The land only needs redrawing when the view moves, or a few times a second for its slow motion.
    const cam = `${g.cam.x.toFixed(3)},${g.cam.y.toFixed(3)},${g.cam.z.toFixed(4)}`;
    if (cam !== this.lastCam || intro < 1 || now - this.lastTerrain > 90) {
      this.gl.draw(g.cam.x - (this.mid - this.w / 2) / g.cam.z, g.cam.y, g.cam.z * this.dpr, this.time, intro);
      this.lastCam = cam;
      this.lastTerrain = now;
    }
    const x = this.x;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    x.clearRect(0, 0, this.w, this.h);
    if (g.screen !== 'play') return;
    x.globalAlpha = Math.min(1, Math.max(0, (intro - 0.35) * 2.2));
    x.lineCap = 'round';
    x.lineJoin = 'round';
    this.wild();
    if (this.powerFade > 0) this.power();
    for (const l of sim.s.rails) this.rail(l);
    for (const s of sim.s.structs) if (s.pts) this.works(s);
    for (const l of sim.s.lanes) this.lane(l);
    this.paving();
    if (g.plan?.toDst && g.draft) this.route(g.plan);
    this.selectedRoute();
    for (const s of sim.s.structs) if ((!s.pts && s.kind !== 'rail') || s.state !== 'done' || (s.kind === 'bridge' && s.cond <= 10)) this.struct(s);
    for (const p of sim.s.places) this.place(p);
    this.trains(alpha);
    this.robots(alpha);
    this.stroke();
    this.toolGhost();
    x.globalAlpha = 1;
  }

  /** Spreads weather and BT areas over the map for the shader. */
  layers(sim: typeof game.sim) {
    const R = this.rainPx;
    const g = this.rainG;
    rainGrid(sim.s.wild.fronts, sim.min + game.forecast * 60, g);
    if (g.some((v) => v > 0)) {
      for (let y = 0; y < H; y++) {
        const fy = Math.min(GH - 1.001, Math.max(0, (y + 0.5) / GRID - 0.5));
        const j = Math.floor(fy);
        const ky = fy - j;
        for (let x = 0; x < W; x++) {
          const fx = Math.min(GW - 1.001, Math.max(0, (x + 0.5) / GRID - 0.5));
          const i = Math.floor(fx);
          const kx = fx - i;
          const o = j * GW + i;
          R[y * W + x] = (g[o] * (1 - kx) + g[o + 1] * kx) * (1 - ky) + (g[o + GW] * (1 - kx) + g[o + GW + 1] * kx) * ky;
        }
      }
    } else R.fill(0);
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

  /** MULE ground and the names of BT areas. */
  wild() {
    const x = this.x;
    const z = game.cam.z;
    const placing = game.tool !== 'none' && game.tool !== 'edit';
    for (const b of game.sim.s.wild.bts) {
      if (game.forecast) break;
      if (placing) {
        x.beginPath();
        x.arc(this.sx(b.x), this.sy(b.y), b.r * z, 0, 7);
        x.strokeStyle = 'rgba(214,196,160,.55)';
        x.lineWidth = 1;
        x.setLineDash([2, 5]);
        x.stroke();
        x.setLineDash([]);
      }
      const m = this.toMap(this.mouse.x, this.mouse.y);
      // The tool under the cursor says so itself.
      if (placing && Math.hypot(m.x - b.x, m.y - b.y) < b.r) continue;
      if (z > 1.9) this.label(placing ? 'BTs, no crews' : 'BTs', this.sx(b.x), this.sy(b.y) + 4, 'rgba(240,228,204,.95)', 14);
    }
    for (const c of game.sim.s.wild.camps) {
      const r = campReach(c) * z;
      const on = game.sel?.id === c.id || game.hover?.id === c.id;
      const ring = (cx: number, cy: number, a: number, dash: number[]) => {
        x.beginPath();
        x.arc(cx, cy, r, 0, 7);
        x.fillStyle = `rgba(238,116,97,${0.1 * a})`;
        x.fill();
        x.setLineDash(dash);
        x.strokeStyle = `rgba(238,116,97,${(on ? 0.95 : 0.6) * a})`;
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
        x.strokeStyle = 'rgba(238,116,97,.4)';
        x.setLineDash([2, 6]);
        x.stroke();
        x.setLineDash([]);
        this.label('MULEs moving here', nx, ny + 4, C.bad, 12);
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
      if (z > 1.9 || on) this.label('MULE camp', px, py + 20, C.bad, 12);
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

  path(pts: number[], a = 0, b = pts.length / 2 - 1) {
    const x = this.x;
    x.beginPath();
    const n = pts.length / 2;
    const lo = Math.max(0, Math.min(a, b));
    const hi = Math.min(n - 1, Math.max(a, b));
    const at = (t: number): [number, number] => {
      const i = Math.floor(t);
      const j = Math.min(n - 1, i + 1);
      const f = t - i;
      return [this.sx(pts[2 * i] + (pts[2 * j] - pts[2 * i]) * f), this.sy(pts[2 * i + 1] + (pts[2 * j + 1] - pts[2 * i + 1]) * f)];
    };
    const step = game.cam.z < 3 ? 3 : 1;
    x.moveTo(...at(lo));
    for (let i = Math.floor(lo) + 1; i < hi; i += step) x.lineTo(this.sx(pts[2 * i]), this.sy(pts[2 * i + 1]));
    x.lineTo(...at(hi));
  }

  lane(l: Lane) {
    if (l.retired) return;
    const x = this.x;
    const sel = game.sel?.id === l.id;
    const hov = game.hover?.id === l.id;
    this.path(l.pts);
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
      x.strokeStyle = 'rgba(238,116,97,.75)';
      x.setLineDash([3, 6]);
    } else x.strokeStyle = C.netDim + (sel || hov ? '1)' : '.72)');
    x.stroke();
    x.setLineDash([]);
  }

  /** Roads and bridges, finished or marked out. */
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
    const w = Math.max(2.4, Math.min(12, z * 0.55));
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
    } else {
      x.strokeStyle = `rgba(190,200,205,${0.42 * fine})`;
      x.lineWidth = w + 2;
      x.stroke();
      x.strokeStyle = 'rgba(38,44,48,.96)';
      x.lineWidth = w;
      x.stroke();
    }
    if (s.cond < 45 && s.cond > 10) {
      // Worn through in places.
      x.strokeStyle = 'rgba(233,200,116,.5)';
      x.lineWidth = 1.4;
      x.setLineDash([2, 8]);
      x.stroke();
      x.setLineDash([]);
    }
    if (sel) {
      x.strokeStyle = C.coolDim + '.35)';
      x.lineWidth = w + 7;
      x.stroke();
    }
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
    if (sel || game.tab === 'build' || game.tool === 'generator') {
      let from = -1;
      for (let i = 0; i <= n; i++) {
        const dark = i < n && !lit[i];
        if (dark && from < 0) from = i;
        if (!dark && from >= 0) {
          this.path(l.pts, from, i - 1);
          x.strokeStyle = 'rgba(238,116,97,.5)';
          x.lineWidth = 9;
          x.stroke();
          from = -1;
        }
      }
    }
    l.cond.forEach((c, i) => {
      if (c > 45) return;
      this.path(l.pts, i * SECTION, Math.min(n - 1, (i + 1) * SECTION));
      x.strokeStyle = c <= 5 ? 'rgba(238,116,97,.9)' : 'rgba(233,200,116,.6)';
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
      if (sel || (z > 5 && t.state === 'run')) this.label(t.name, hx, hy - 16, t.wait && t.state === 'run' ? C.warn : '#fff', 12, 500);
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
      this.label(`Bridge, ${Math.round((p.pts.length / 2 - 1) * 100)} m: ${need}`, this.sx(p.pts[0]), this.sy(p.pts[1]) - 16, '#fff', 13);
    }
  }

  route(plan: NonNullable<typeof game.plan>) {
    const x = this.x;
    for (const [res, col] of [[plan.toSrc, 'rgba(168,210,227,.8)'], [plan.toDst, plan.ok ? '#fff1d8' : C.bad]] as const) {
      if (!res) continue;
      for (const l of res.legs) {
        const lane = game.sim.lane(l.lane);
        if (!lane) continue;
        this.path(lane.pts, l.a, l.b);
        x.strokeStyle = col;
        x.lineWidth = 2.4;
        x.setLineDash([8, 7]);
        x.lineDashOffset = -this.time * 22 * (l.b >= l.a ? 1 : -1);
        x.stroke();
      }
    }
    x.setLineDash([]);
  }

  selectedRoute() {
    const s = game.sel;
    if (s?.kind !== 'robot') return;
    const r = game.sim.robot(s.id);
    if (!r) return;
    r.legs.forEach((l, i) => {
      const lane = game.sim.lane(l.lane);
      if (!lane) return;
      this.path(lane.pts, i === 0 && !r.at ? r.s : l.a, l.b);
      this.x.strokeStyle = '#fff1d8';
      this.x.lineWidth = 2;
      this.x.stroke();
    });
  }

  label(text: string, px: number, py: number, col: string, size = 13, weight = 500, align: CanvasTextAlign = 'center') {
    const x = this.x;
    x.font = `${weight} ${size}px ${FONT}`;
    x.textAlign = align;
    x.lineWidth = 3.5;
    x.strokeStyle = 'rgba(9,12,15,.85)';
    x.strokeText(text, px, py);
    x.fillStyle = col;
    x.fillText(text, px, py);
  }

  place(p: Place) {
    const x = this.x;
    const px = this.sx(p.x);
    const py = this.sy(p.y);
    if (px < -140 || py < -90 || px > this.w + 140 || py > this.h + 90) return;
    const city = p.kind === 'city';
    const R = (city ? 13 : 8.5) + Math.min(7, game.cam.z * 0.35) + (p.size - 1) * 1.6;
    const sel = game.sel?.id === p.id || game.draft?.dst === p.id || game.draft?.src === p.id;
    const hov = game.hover?.id === p.id;
    const col = p.joined ? C.net : C.cool;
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
      shape(R + 8 + (sel ? Math.sin(this.time * 4) * 1.5 : 0));
      x.strokeStyle = p.joined ? C.netDim + '.55)' : 'rgba(168,210,227,.55)';
      x.lineWidth = 1.5;
      x.stroke();
    }
    shape(R);
    x.fillStyle = 'rgba(11,15,18,.90)';
    x.fill();
    x.strokeStyle = col;
    x.lineWidth = p.joined ? 1.6 : 1.2;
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
      x.fillStyle = p.joined ? col : 'transparent';
      x.fill();
      x.stroke();
    }
    // Supply ring: how much of what it needs it is getting.
    if (!p.dc) {
      x.lineWidth = 1.6;
      x.beginPath();
      x.arc(px, py, R + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.sat);
      x.strokeStyle = p.sat > 0.8 ? 'rgba(164,211,182,.8)' : p.sat > 0.55 ? 'rgba(233,200,116,.85)' : 'rgba(238,116,97,.9)';
      x.stroke();
    }
    // A queue is the first sign that something here cannot keep up.
    const line = game.sim.s.robots.filter((r) => r.at === p.id && r.wait.startsWith('Waiting for')).length;
    if (line > 1 && game.cam.z > 1.7) this.label(`${line} waiting`, px + R + 34, py + 4, C.warn, 12);
    if (game.cam.z > 1.7 || city || sel || hov) this.label(p.name, px, py + R + 20, p.joined ? C.text : '#c3d6dd', city ? 15 : 13, city ? 500 : 400);
    // Goods it is asking for.
    const orders = game.sim.s.orders.filter((o) => o.node === p.id);
    if (orders.length && game.cam.z > 3) {
      const w = 13;
      const x0 = px - ((orders.length - 1) * w) / 2;
      orders.forEach((o, i) => {
        const cx = x0 + i * w;
        const cy = py - R - 13;
        x.beginPath();
        x.rect(cx - 4.5, cy - 4.5, 9, 9);
        x.fillStyle = GOODS[o.good].color;
        x.globalAlpha *= 0.95;
        x.fill();
        if (o.urgent || o.late) {
          x.strokeStyle = o.late ? C.bad : '#fff';
          x.lineWidth = 1.3;
          x.strokeRect(cx - 6.5, cy - 6.5, 13, 13);
        }
      });
    }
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
    const r = Math.max(4.5, Math.min(9, game.cam.z * 0.7));
    if (sel || hov) {
      x.beginPath();
      x.arc(px, py, r + 7, 0, 7);
      x.strokeStyle = C.netDim + '.6)';
      x.lineWidth = 1.5;
      x.stroke();
    }
    x.beginPath();
    x.arc(px, py, r, 0, 7);
    x.fillStyle = 'rgba(11,15,18,.90)';
    x.fill();
    x.lineWidth = 1.6;
    x.strokeStyle = s.state === 'done' ? (s.cond <= 10 ? C.bad : C.net) : '#b9ccd4';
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
      x.strokeStyle = s.state === 'build' ? C.good : C.warn;
      x.lineWidth = 2.4;
      x.stroke();
    }
    if ((game.cam.z > 7 && !s.pts && s.kind !== 'rail') || sel || hov) this.label(s.name, px, py + r + 16, C.dim, 12);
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
      const wx = (r.px ?? r.x) + (r.x - (r.px ?? r.x)) * f;
      const wy = (r.py ?? r.y) + (r.y - (r.py ?? r.y)) * f;
      const px = this.sx(wx);
      const py = this.sy(wy);
      if (px < -20 || py < -20 || px > this.w + 20 || py > this.h + 20) continue;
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
        if (n > 5) this.label(String(n), px + 38, py + 4, C.net, 12, 600, 'left');
      }
  }

  robot(r: Robot, px: number, py: number, sel: boolean, z: number) {
    const x = this.x;
    const g = r.group ? game.sim.s.groups.find((q) => q.id === r.group) : null;
    const col = r.state === 'stranded' ? C.bad : (g?.color ?? '#fff1d8');
    if (game.focusGroup && r.group !== game.focusGroup && !sel) x.globalAlpha = 0.25;
    if (r.state === 'stranded') {
      const t = (this.time * 0.8) % 1;
      x.beginPath();
      x.arc(px, py, 6 + t * 16, 0, 7);
      x.strokeStyle = `rgba(238,116,97,${1 - t})`;
      x.lineWidth = 2;
      x.stroke();
    }
    if (sel) {
      x.beginPath();
      x.arc(px, py, 13, 0, 7);
      x.strokeStyle = '#fff';
      x.lineWidth = 1.4;
      x.stroke();
    }
    if (z < 6 && !sel) {
      x.beginPath();
      x.arc(px, py, r.type === 'heavy' ? 3.2 : 2.5, 0, 7);
      x.fillStyle = C.ink;
      x.fill();
      x.beginPath();
      x.arc(px, py, r.type === 'heavy' ? 2.6 : 1.9, 0, 7);
      x.fillStyle = col;
      x.fill();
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
      x.fillStyle = r.wait ? C.warn : C.bad;
      x.fill();
    }
    if (sel) this.label(r.name, px, py - 18, '#fff', 12, 600);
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
    const last = s.ways[s.ways.length - 1] ?? s.from;
    if (aim?.path) {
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
      if (aim.state === null) this.label(game.tool === 'rail' ? 'Too steep for track' : 'No way through', this.sx(aim.to.x), this.sy(aim.to.y) - 14, C.bad, 13, 600);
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
    this.label(no || (bt ? 'BTs here, so crews must wait' : at.lane ? 'On a lane' : 'No lane here yet'), px, py - 14, no ? C.bad : bt || !at.lane ? C.warn : C.good, 13);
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
