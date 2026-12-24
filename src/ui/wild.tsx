import { game } from '../game';
import { btAt, campReach, nearestPlace, nextRain, rainFrom } from '../sim/wild';
import type { Camp } from '../sim/types';
import { dur, many, num, Row } from './bits';

const AHEAD = [0, 3, 6, 12, 18];

/** What timefall will do to the network, in a few words. */
function outlook(): { text: string; wet: boolean } {
  const s = game.sim;
  const fr = s.s.wild.fronts;
  const t = s.min + game.forecast * 60;
  const wet = s.s.places.filter((p) => rainFrom(fr, p.x, p.y, t) > 0.08);
  if (wet.length) return { text: wet.length === 1 ? `Falling on ${wet[0].name}` : `Falling on ${wet.length} places`, wet: true };
  if (game.forecast) return { text: 'No place under it then', wet: false };
  let best: { name: string; at: number } | null = null;
  for (const p of s.s.places) {
    const n = nextRain(s, p.x, p.y);
    if (n && (!best || n.in < best.at)) best = { name: p.name, at: n.in };
  }
  if (best) return { text: `Reaches ${best.name} in ${dur(best.at)}`, wet: best.at < 180 };
  return { text: 'Clear for the next 20 hours', wet: false };
}

/** Timefall now and in the hours ahead, drawn on the map. */
export function Forecast() {
  const g = game;
  const o = outlook();
  return (
    <div class="forecast">
      <span class="t">Timefall</span>
      <div role="group" aria-label="Show timefall at">
        {AHEAD.map((h) => (
          <button key={h} class={g.forecast === h ? 'on' : ''} title={h ? `Show where it will be in ${h} hours` : 'Show it as it is now'} onClick={() => ((g.forecast = h), g.poke())}>
            {h ? `+${h}h` : 'now'}
          </button>
        ))}
      </div>
      <span class={o.wet ? 'wet' : ''}>{o.text}</span>
    </div>
  );
}

export function CampPanel({ c, close }: { c: Camp; close: preact.ComponentChildren }) {
  const s = game.sim;
  const word = c.str < 0.9 ? 'a few of them' : c.str < 1.6 ? 'well settled' : 'large and bold';
  return (
    <aside class="right">
      {close}
      <h3>MULE camp</h3>
      <p class="sub">Near {nearestPlace(s, c.x, c.y).name}. They take cargo from robots and trains that pass, and leave empty ones alone.</p>
      <Row k="Strength">{word}</Row>
      <Row k="Reach">{(campReach(c) / 10).toFixed(1)} km</Row>
      <Row k="Stolen today">{many(c.loot, 'crate')}</Row>
      <Row k="Stolen here so far">{num(c.taken)}</Row>
      {c.next ? (
        <p class="note warn">
          Packing up. In {dur(c.next.at - s.min)} they move to the ground marked near {nearestPlace(s, c.next.x, c.next.y).name}.
        </p>
      ) : (
        <p class="note">A camp grows on what it steals and shrinks when nothing comes by. Later it moves to wherever the traffic is.</p>
      )}
      <p class="note">New lanes find their own way around camps. A group set to the safest routes goes further out of its way to avoid them.</p>
    </aside>
  );
}

/** Weather line for the panel of a place or site. */
export function RainNote({ x, y }: { x: number; y: number }) {
  const n = nextRain(game.sim, x, y);
  const bt = btAt(game.sim, x, y);
  return (
    <>
      <p class="note">{!n ? 'No timefall due here within 20 hours.' : n.in < 1 ? `Under timefall for another ${dur(n.for)}.` : `Timefall in ${dur(n.in)}, for about ${dur(n.for)}.`}</p>
      {bt && <p class="note warn">BTs are around here. Crews keep out until they drift on. Robots are not bothered.</p>}
    </>
  );
}
