import { game, type Lens } from '../game';
import { campLane } from '../sim/explain';
import type { Camp } from '../sim/types';
import { btAt, campReach, nearestPlace, nextRain, rainFrom } from '../sim/wild';
import { dur, Figs, many, num, Sheet, short } from './bits';
import { Ic, type IconName } from './icons';

const AHEAD = 20;
let wetKey = '';
let wet: { at: number; for: number }[] = [];
/** Spells in the coming hours with timefall over some place that is on the network. */
function spells() {
  const s = game.sim;
  const key = `${s.s.seed}/${Math.floor(s.min / 15)}/${s.s.places.filter((p) => p.joined).length}`;
  if (key === wetKey) return wet;
  wetKey = key;
  wet = [];
  const list = s.s.places.filter((p) => p.joined);
  for (let i = 0; i < AHEAD * 4; i++) {
    const on = list.some((p) => rainFrom(s.s.wild.fronts, p.x, p.y, s.min + i * 15) > 0.08);
    const last = wet[wet.length - 1];
    if (!on) continue;
    if (last && Math.abs(last.at + last.for - i / 4) < 0.01) last.for += 0.25;
    else wet.push({ at: i / 4, for: 0.25 });
  }
  return wet;
}

/** What timefall will do to the network, in a few words. */
function outlook(): string {
  const s = game.sim;
  const fr = s.s.wild.fronts;
  const t = s.min + game.forecast * 60;
  const under = s.s.places.filter((p) => rainFrom(fr, p.x, p.y, t) > 0.08);
  if (game.forecast) return under.length ? `In ${dur(game.forecast * 60)}: ${under.length === 1 ? short(under[0].name) : `${under.length} places`}` : `In ${dur(game.forecast * 60)}: clear`;
  if (under.length) return under.length === 1 ? `Timefall on ${short(under[0].name)}` : `Timefall on ${under.length} places`;
  let best: { name: string; at: number } | null = null;
  for (const p of s.s.places) {
    const n = nextRain(s, p.x, p.y);
    if (n && (!best || n.in < best.at)) best = { name: p.name, at: n.in };
  }
  return best ? `${short(best.name)}, timefall in ${best.at < 90 ? `${Math.round(best.at)}m` : `${Math.round(best.at / 60)}h`}` : 'No place gets timefall for 20h';
}

/** The next 20 hours as a line. Pointing along it shows the map as it will be then. */
export function Timefall() {
  const g = game;
  const set = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    const b = el.getBoundingClientRect();
    const h = ((e.clientX - b.left) / b.width) * AHEAD;
    g.forecast = h < 0.7 ? 0 : Math.min(AHEAD, Math.round(h * 2) / 2);
    g.poke();
  };
  return (
    <div class="fc">
      <span class="t">{outlook()}</span>
      <div
        class="line"
        role="slider"
        aria-label="Hours ahead"
        aria-valuemin={0}
        aria-valuemax={AHEAD}
        aria-valuenow={g.forecast}
        tabIndex={0}
        title="Drag to see where timefall will be"
        onPointerDown={(e) => ((e.currentTarget as HTMLElement).setPointerCapture(e.pointerId), set(e))}
        onPointerMove={(e) => e.buttons & 1 && set(e)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!d) return;
          e.stopPropagation();
          g.forecast = Math.max(0, Math.min(AHEAD, g.forecast + d));
          g.poke();
        }}
      >
        {spells().map((w) => (
          <u key={w.at} style={{ left: `${(w.at / AHEAD) * 100}%`, width: `${(w.for / AHEAD) * 100}%` }} />
        ))}
        <i style={{ left: `${(g.forecast / AHEAD) * 100}%` }} />
      </div>
      <button class={g.forecast ? 'on' : ''} disabled={!g.forecast} onClick={() => ((g.forecast = 0), g.poke())}>
        Now
      </button>
    </div>
  );
}

const LENSES: [Lens, IconName, string][] = [
  ['routes', 'routes', 'Routes: lanes, roads and robots'],
  ['power', 'power', 'Power: where robots can charge'],
  ['rain', 'rain', 'Timefall: where it falls and where it is heading'],
  ['threat', 'threat', 'Threats: MULE camps and Beached Things (BTs)'],
  ['wear', 'wear', 'Wear: roads and sites that need repair'],
];
export function Lenses() {
  const g = game;
  return (
    <div class="lens" role="group" aria-label="Map layer">
      {LENSES.map(([k, i, t]) => (
        <button key={k} class={g.lens === k ? 'on' : ''} title={t} aria-label={t} aria-pressed={g.lens === k} onClick={() => ((g.lens = g.lens === k ? 'routes' : k), g.poke())}>
          <Ic k={i} />
        </button>
      ))}
    </div>
  );
}

export function CampPanel({ c }: { c: Camp }) {
  const g = game;
  const s = g.sim;
  const lane = campLane(s, c);
  return (
    <Sheet
      kind={`Near ${nearestPlace(s, c.x, c.y).name}`}
      name="MULE camp"
      foot={
        lane && (
          <button class="go" onClick={() => g.detour(lane.id)}>
            Lead a lane around it
          </button>
        )
      }
    >
      {c.next && (
        <div class="why warn">
          <p>
            <b>Packing up.</b> In {dur(c.next.at - s.min)} they move to the ground marked near {nearestPlace(s, c.next.x, c.next.y).name}.
          </p>
        </div>
      )}
      <Figs
        list={[
          { v: String(c.loot), k: 'crates since 06:00', bad: c.loot > 0 },
          { v: num(c.taken), k: 'crates in all' },
          { v: (campReach(c) / 10).toFixed(1), k: 'km reach' },
        ]}
      />
      <p class="hint">{c.str < 0.9 ? 'A few of them.' : c.str < 1.6 ? 'Well settled.' : 'Large and bold.'} They take cargo from robots and trains that pass, and leave empty ones alone. A camp grows on what it steals, and later moves to wherever the traffic is.</p>
      <p class="hint">{lane ? `${lane.name} is the busiest lane past it.` : 'No lane passes it.'}</p>
    </Sheet>
  );
}

export function BtPanel({ id }: { id: string }) {
  const s = game.sim;
  const b = s.s.wild.bts.find((q) => q.id === id)!;
  const held = s.s.structs.filter((q) => q.state !== 'done' && Math.hypot(q.x - b.x, q.y - b.y) < b.r);
  return (
    <Sheet kind={`Near ${nearestPlace(s, b.x, b.y).name}`} name="Beached Things (BTs)">
      {held.length > 0 && (
        <div class="why bad">
          <p>
            <b>Holding up {many(held.length, 'site')}.</b> {held.map((q) => q.name).join(', ')}.
          </p>
        </div>
      )}
      <Figs list={[{ v: (b.r / 10).toFixed(1), k: 'km reach' }]} />
      <p class="hint">Robots walk through unharmed. Crews are people, so nothing gets built or repaired in here until they drift on with the weather.</p>
    </Sheet>
  );
}

/** Weather line for the panel of a place or site. */
export function RainNote({ x, y }: { x: number; y: number }) {
  const n = nextRain(game.sim, x, y);
  return (
    <>
      <p class="hint">{!n ? 'No timefall here for 20 hours.' : n.in < 1 ? `Under timefall for another ${dur(n.for)}.` : `Timefall in ${dur(n.in)}, for about ${dur(n.for)}.`}</p>
      {btAt(game.sim, x, y) && <p class="hint bad">Beached Things (BTs) are around here. Crews keep out until they drift on.</p>}
    </>
  );
}
