import { game } from '../game';
import type { View } from '../render/view';
import { ASKS, type AskKind, oneOf } from '../sim/growth';
import { defOf } from '../sim/places';
import { H, W } from '../sim/terrain';
import { ambience, sfx, type Sfx } from './audio';

let sim: unknown = null;
let seen = 0;
let joined = 0;
let all = 0;
let cap = 0;
let kept = 0;
let offers = '';
let hauled = 0;
/** Whole days in a row with everyone well supplied, and the ones worth stopping for. */
let run = 0;
const RUNS = [3, 7, 14, 30, 60, 100];
let had = new Map<string, [number, number]>();
const last: Partial<Record<Sfx, number>> = {};
/** At high speed news comes thick and fast, so each kind of sound has a shortest gap. */
const every = (k: Sfx, ms: number) => {
  const now = performance.now();
  if (now - (last[k] ?? -1e9) < ms) return;
  last[k] = now;
  sfx(k);
};

const tally = () => (game.sim.s.stats.asks?.done ?? 0) + (game.sim.s.stats.asks?.failed ?? 0);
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
    cap = s.fleetCap();
    kept = tally();
    hauled = s.s.stats.delivered;
    run = Math.floor(s.s.stats.run?.days ?? 0);
    offers = s.s.asks?.[0]?.id ?? '';
    had = new Map(s.s.places.map((p) => [p.id, [p.trust, p.received]]));
    return;
  }
  let k: 'good' | 'warn' | 'built' | null = null;
  for (let i = s.s.log.length - 1; i >= 0 && s.s.log[i].t > seen; i--) {
    const l = s.s.log[i];
    if (l.kind === 'bad') k = 'warn';
    if (!game.botOn && / has expanded /.test(l.text)) game.say(l.text, 'good');
    else if (l.kind === 'good' && k !== 'warn') k = / is running| opened| is open| is finished| has expanded/.test(l.text) ? 'built' : (k ?? 'good');
  }
  seen = s.min;
  const days = Math.floor(s.s.stats.run?.days ?? 0);
  if (days > run && RUNS.includes(days)) {
    game.tell(`${days} days without anyone going short`, days === (s.s.stats.run!.best | 0) ? 'The longest run so far' : `The longest run so far is ${s.s.stats.run!.best.toFixed(1)} days`);
    k = 'good';
  }
  run = days;
  if (on.length > joined) {
    // The latest one to join is where the light starts.
    const p = on.reduce((a, b) => ((s.s.milestones[b.key] ?? 0) >= (s.s.milestones[a.key] ?? 0) ? b : a));
    const done = !all && !!s.s.milestones.all;
    view.wave(p.x, p.y, done);
    sfx(done ? 'all' : 'join');
    if (done) game.celebrate();
    else {
      const more = s.fleetCap() - cap;
      game.tell(`${p.name} joined the network`, `${p.kind === 'city' ? 'It is a base now, with robots of its own' : 'You can collect goods there now'}${more > 0 ? `. ${s.fleetCap()} robots allowed, ${more} more than before` : ''}`);
    }
    cap = s.fleetCap();
  } else if (k) every(k, k === 'warn' ? 5000 : 2500);
  joined = on.length;
  all = s.s.milestones.all ?? 0;
  if (tally() !== kept) {
    kept = tally();
    const l = s.s.stats.asks?.last;
    const p = l && s.place(l.node);
    if (p) {
      const a = ASKS[l.what as AskKind];
      if (l.ok) {
        view.wave(p.x, p.y, false);
        sfx('join');
        game.tell(`${p.name} has its ${a.name.toLowerCase()}`, a.gain(p));
        cap = s.fleetCap();
      } else game.tell(`The promise to ${p.name} is broken`, `No ${a.name.toLowerCase()}. People leave, and it trusts you less`, true);
    }
  }
  const o = s.s.asks?.[0]?.id ?? '';
  if (o && o !== offers && !game.botOn) {
    const [a, b] = s.s.asks!;
    game.tell(`${s.nameOf(a.node)} and ${s.nameOf(b.node)} ask for something`, `${oneOf(a.what)[0].toUpperCase()}${oneOf(a.what).slice(1)}, or ${oneOf(b.what)}. You can promise one of them, under Orders`);
    every('good', 2500);
  }
  offers = o;
  if (s.fleetCap() > cap) {
    cap = s.fleetCap();
    if (!game.botOn && !game.toast?.text.includes('set off')) game.say(`Your deliveries count: ${cap} robots allowed now`, 'good');
  }
  // The first load ever to arrive is a moment too: somebody has what they went without.
  if (!hauled && s.s.stats.delivered > 0) {
    const p = s.s.places.find((q) => !q.joined && q.received > 0);
    if (p && !game.botOn) {
      const more = Math.ceil((defOf(p.key).joinAt - p.trust) / Math.max(1, p.trust - 5));
      view.wave(p.x, p.y, false);
      sfx('join');
      game.tell(`${p.name} has its first delivery`, `${Math.round(p.received)} crates that people there were waiting for. ${more > 1 ? `About ${more} more like it` : 'One more like it'} and it joins the network`);
    }
  }
  hauled = s.s.stats.delivered;
  // What a delivery brought, where it arrived. At high speed there would be no end of them.
  for (const p of s.s.places) {
    const [trust, got] = had.get(p.id) ?? [p.trust, p.received];
    if (!p.joined && p.trust - trust >= 0.5) view.float(p.x, p.y, `+${Math.round(p.trust - trust)} trust`, '#a8d2e3');
    else if (p.joined && !p.dc && game.speed <= 3 && game.cam.z > 7 && p.received - got >= 1) view.float(p.x, p.y, `+${Math.round(p.received - got)}`, '#f0ab4e');
    had.set(p.id, [p.trust, p.received]);
  }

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
    rain: view.rainAt(x, y),
    bt: view.btPx[y * W + x],
    high: Math.min(1, s.terrain.h[y * W + x] / 900),
    near: Math.min(1, Math.max(0, (game.cam.z - 2) / 14)),
  });
}
