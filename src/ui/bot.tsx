import { useState } from 'preact/hooks';
import { game } from '../game';
import { mind } from '../sim/bot';
import { clock, Key } from './bits';

const when = (t: number) => `Day ${Math.floor(t / 1440) + 1}, ${clock(t)}`;
/** What the bot is doing and why, and the way to take the controls back. */
export function BotTray() {
  const g = game;
  const [all, setAll] = useState(false);
  const said = [...g.sim.s.bot!.said].reverse();
  const [now, ...past] = said;
  const look = (m: (typeof said)[number]) => {
    if (m.x === undefined) return;
    g.camTo = { x: m.x, y: m.y! + 60 / Math.max(11, g.cam.z), z: Math.max(11, g.cam.z), ms: 1200 };
    g.poke();
  };
  return (
    <section class="tray bot">
      <header>
        <h2>The bot is playing</h2>
        <button class="tx" aria-pressed={g.tour} title="The view goes to what the bot does, unless you have just moved it" onClick={() => ((g.tour = !g.tour), (g.touchedAt = 0), g.poke())}>
          View follows it: {g.tour ? 'on' : 'off'}
        </button>
        {past.length > 2 && (
          <button class="tx" onClick={() => setAll(!all)}>
            {all ? 'Fewer moves' : 'Earlier moves'}
          </button>
        )}
        <button class="pl" onClick={() => g.toggleBot()}>
          Take over <Key k="X" />
        </button>
      </header>
      {now ? (
        <button class="last" key={`${now.t}${now.text}`} disabled={now.x === undefined} onClick={() => look(now)}>
          <b>{now.text}</b>
          <em>{when(now.t)}</em>
          {now.why && <span>{now.why}.</span>}
        </button>
      ) : (
        <p class="last">
          <b>Looking over the region</b>
          <span>Its first moves come within the hour.</span>
        </p>
      )}
      <p class="mind">
        <em>Right now</em>
        <span>{mind(g.sim)}</span>
      </p>
      <div class={`past ${all ? 'all' : ''}`}>
        {past.slice(0, all ? 30 : 1).map((m) => (
          <button key={`${m.t}${m.text}`} title={m.why} disabled={m.x === undefined} onClick={() => look(m)}>
            <em>{when(m.t)}</em>
            {m.text}
          </button>
        ))}
      </div>
    </section>
  );
}
