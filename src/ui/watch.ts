import { game } from '../game';
import type { View } from '../render/view';
import { H, W } from '../sim/terrain';
import { ambience, sfx, type Sfx } from './audio';

let sim: unknown = null;
let seen = 0;
let joined = 0;
let all = 0;
const last: Partial<Record<Sfx, number>> = {};
/** At high speed news comes thick and fast, so each kind of sound has a shortest gap. */
const every = (k: Sfx, ms: number) => {
  const now = performance.now();
  if (now - (last[k] ?? -1e9) < ms) return;
  last[k] = now;
  sfx(k);
};

/** Turns what just happened in the region into sounds, and into a wave of light when a place joins. */
export function watch(view: View) {
  const s = game.sim;
  const on = s.s.places.filter((p) => p.joined && !p.dc);
  if (sim !== s) {
    sim = s;
    seen = s.min;
    joined = on.length;
    all = s.s.milestones.all ?? 0;
    game.finale = false;
    return;
  }
  let k: 'good' | 'warn' | 'built' | null = null;
  for (let i = s.s.log.length - 1; i >= 0 && s.s.log[i].t > seen; i--) {
    const l = s.s.log[i];
    if (l.kind === 'bad') k = 'warn';
    else if (l.kind === 'good' && k !== 'warn') k = / is running| opened| is open| is finished/.test(l.text) ? 'built' : (k ?? 'good');
  }
  seen = s.min;
  if (on.length > joined) {
    // The latest one to join is where the light starts.
    const p = on.reduce((a, b) => ((s.s.milestones[b.key] ?? 0) >= (s.s.milestones[a.key] ?? 0) ? b : a));
    const done = !all && !!s.s.milestones.all;
    view.wave(p.x, p.y, done);
    sfx(done ? 'all' : 'join');
    if (done) game.celebrate();
  } else if (k) every(k, k === 'warn' ? 5000 : 2500);
  joined = on.length;
  all = s.s.milestones.all ?? 0;

  // Footsteps, or wheels, of whatever is being followed.
  if (game.follow && game.speed > 0 && game.speed < 8) {
    const r = s.robot(game.follow);
    const t = s.train(game.follow);
    if (r && !r.at && r.legs.length && r.type !== 'wheeled') every('step', 420);
    if (t && !t.at) every('rails', 420);
  }
  const x = Math.max(0, Math.min(W - 1, Math.floor(game.cam.x)));
  const y = Math.max(0, Math.min(H - 1, Math.floor(game.cam.y)));
  ambience({
    rain: view.rainPx[y * W + x],
    bt: view.btPx[y * W + x],
    high: Math.min(1, s.terrain.h[y * W + x] / 900),
    near: Math.min(1, Math.max(0, (game.cam.z - 2) / 14)),
  });
}
