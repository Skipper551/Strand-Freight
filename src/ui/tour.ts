import { game } from '../game';
import type { View } from '../render/view';

/** How long the view rests on one thing before it moves on, in real milliseconds. */
const REST = 15000;
const GLIDE = 3600;
let seen = '';
let since = 0;
let turn = 0;

/** Takes the view somewhere, a little above the middle because the bot's card covers the bottom. */
function go(x: number, y: number, z: number, now: number) {
  game.camTo = { x, y: y + 60 / z, z, ms: GLIDE };
  since = now;
}

/** Something worth a look when the bot has nothing new: robots under way, a site, a train, the rain, the region. */
function sight(view: View): [number, number, number] | null {
  const s = game.sim.s;
  const any = <T>(l: T[]): T | undefined => l[Math.floor(Math.random() * l.length)];
  const spot = (o: { x: number; y: number } | undefined, z: number): [number, number, number] | null => (o ? [o.x, o.y, z] : null);
  switch (turn++ % 6) {
    case 0:
      return spot(any(s.robots.filter((r) => r.state === 'move' && r.cargo.length)), 17);
    case 1:
      return spot(any(s.structs.filter((q) => q.state === 'build' || q.state === 'supply')), 14);
    case 2:
      return spot(any(s.trains.filter((t) => !t.at)), 13);
    case 3:
      return spot(any(s.robots.filter((r) => r.state === 'move' && view.rainAt(r.x, r.y) > 0.3)), 15);
    case 4:
      return spot(any(s.places.filter((p) => p.joined)), 11);
    default: {
      // All it looks after so far, and at first that is more than the places that have joined.
      const on = s.places.filter((p) => p.joined || s.bot!.linked.includes(p.id));
      const mid = (k: 'x' | 'y') => (Math.min(...on.map((p) => p[k])) + Math.max(...on.map((p) => p[k]))) / 2;
      return [mid('x'), mid('y'), Math.max(view.minZoom(), 5)];
    }
  }
}

/** While the bot plays and nobody touches anything, the view goes where things happen. */
export function tour(view: View, now: number) {
  const g = game;
  if (!g.botOn) return;
  // Nobody may be here to close the last card.
  if (g.finale && now - g.finaleAt > 20000) g.endFinale();
  if (!g.tour || g.speed === 0 || g.finale || g.menu || g.help || g.sel || g.tab || g.follow || g.tray() !== 'bot' || now - g.touchedAt < 12000) return;
  if (now - since < 7000) return;
  const last = g.sim.s.bot!.said.at(-1);
  const key = last ? `${last.t} ${last.text}` : '';
  if (last && key !== seen && last.x !== undefined) {
    seen = key;
    return go(last.x, last.y!, 12, now);
  }
  if (now - since < REST) return;
  const at = sight(view);
  if (at) go(...at, now);
}
