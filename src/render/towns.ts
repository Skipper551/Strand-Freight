import { cellAt, Ground, H, inMap, W, type Terrain } from '../sim/terrain';
import { defOf } from '../sim/places';
import type { Place } from '../sim/types';

/** How dark it is, 0 by day to 1 in the middle of the night. Dusk and dawn take three hours each. */
export function nightAt(min: number): number {
  const h = (min / 60) % 24;
  const ease = (u: number) => u * u * (3 - 2 * u);
  if (h >= 18 && h < 21) return ease((h - 18) / 3);
  if (h >= 21 || h < 4) return 1;
  if (h < 7) return 1 - ease((h - 4) / 3);
  return 0;
}

export interface House {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0..1, decides whose lights go out first when a town runs short */
  luck: number;
}
export interface Town {
  houses: House[];
  cos: number;
  sin: number;
}
const MOST = 130;
const roll = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
/** Streets and houses around a place, nearest first. A town that grows fills them in from the middle. */
export function layOut(p: Place, t: Terrain, seed: number): Town {
  const r = roll(seed * 31 + Math.round(p.x * 97 + p.y * 1013));
  const turn = r() * Math.PI;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const out: (House & { d: number })[] = [];
  for (let i = -13; i <= 13; i++)
    for (let j = -13; j <= 13; j++) {
      // Blocks of three, with a street between them.
      const u = i * 0.92 + Math.floor(i / 3) * 0.55;
      const v = j * 0.92 + Math.floor(j / 3) * 0.55;
      const [a, b, c, d] = [r(), r(), r(), r()];
      const x = p.x + u * cos - v * sin;
      const y = p.y + u * sin + v * cos;
      if (a < 0.16 || !inMap(x, y) || x < 1 || y < 1 || x > W - 2 || y > H - 2) continue;
      const cell = cellAt(x, y);
      if (t.ground[cell] >= Ground.Shallow || t.slope[cell] > 24) continue;
      out.push({ x, y, w: 0.42 + 0.36 * b, h: 0.42 + 0.36 * c, luck: d, d: Math.hypot(u, v) * (0.8 + 0.45 * a) });
    }
  out.sort((a, b) => a.d - b.d);
  return { houses: out.slice(0, MOST), cos, sin };
}
/** Houses a place has at its present size. */
export const housesOf = (p: Place) => Math.min(MOST, p.kind === 'city' ? 12 + p.size * 16 : 5 + p.size * 10);
/**
 * Share of them with a light on: all in a town that has what it needs, few in one that goes short. Before a place joins,
 * lights come on one by one as it comes to trust you.
 */
export const litOf = (p: Place) => (p.joined ? 0.12 + 0.88 * Math.max(0, (p.sat - 0.35) / 0.65) : 0.45 * Math.min(1, Math.max(0, (p.trust - 5) / (defOf(p.key).joinAt - 5))));

/** Soft light as a picture, so that many of them cost next to nothing. */
export function glow(rgb: string, cone = false): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, `rgba(${rgb},.9)`);
  g.addColorStop(0.25, `rgba(${rgb},.42)`);
  g.addColorStop(0.6, `rgba(${rgb},.12)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g;
  // A beam is several thin wedges on top of each other, so its sides are soft.
  if (cone)
    for (let i = 1; i <= 6; i++) {
      x.globalAlpha = 0.26;
      x.beginPath();
      x.moveTo(48, 48);
      x.arc(48, 48, 48, -0.09 * i, 0.09 * i);
      x.closePath();
      x.fill();
    }
  else x.fillRect(0, 0, 96, 96);
  return c;
}
