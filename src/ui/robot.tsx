import { game } from '../game';
import { recall, rescue, setGroup, setKit, standingOpen } from '../sim/commands';
import { batteryCap, payload, ROBOTS } from '../sim/robotTypes';
import { isFree } from '../sim/robots';
import type { Robot } from '../sim/types';
import { Chip, dur, Figs, Key, num, Row, Sheet, Why } from './bits';
import { Model } from './model';
import { robotStatus } from './status';

/** How far along its present trip a robot is, 0 to 1, and the minutes left. */
function progress(r: Robot): { f: number; min: number } | null {
  const j = r.job;
  if (!j || !r.legs.length) return null;
  const sim = game.sim;
  let left = 0;
  r.legs.forEach((l, i) => (left += Math.abs(l.b - (i === 0 && !r.at ? r.s : l.a)) * (sim.lane(l.lane)?.step ?? 1)));
  const min = left / (ROBOTS[r.type].speed * 0.7);
  const gone = Math.max(1, sim.min - j.started);
  return { f: Math.min(0.98, gone / (gone + min)), min };
}

export function RobotPanel({ r }: { r: Robot }) {
  const g = game;
  const sim = g.sim;
  const sp = ROBOTS[r.type];
  const st = robotStatus(r);
  const go = progress(r);
  const so = r.job?.so ? sim.s.standing.find((o) => o.id === r.job!.so) : null;
  const kit = (sv: boolean, cv: boolean) => {
    const e = setKit(sim, r.id, sv, cv);
    if (e) g.say(e, 'bad');
    g.poke();
  };
  const kg = r.cargo.reduce((n, c) => n + c.qty, 0);
  return (
    <Sheet
      kind={`${sp.name}, ${r.type === 'light' ? 'light legged' : r.type === 'heavy' ? 'heavy legged' : 'fast wheeled'}`}
      name={r.name}
      note={sp.blurb}
      foot={
        <>
          {isFree(r) ? (
            <button class="go" onClick={() => g.beginTarget(r.id)}>
              Send it
            </button>
          ) : (
            <button
              onClick={() => {
                const e = recall(sim, r.id);
                g.say(e || `${r.name} is coming back`, e ? 'bad' : 'good');
              }}
            >
              Call back
            </button>
          )}
          <button class={g.follow === r.id ? 'on' : ''} onClick={() => g.toggleFollow()}>
            {g.follow === r.id ? 'Following' : 'Follow'} <Key k="V" />
          </button>
        </>
      }
    >
      <Model r={r} />
      <p class={`say ${st.tone === 'bad' || st.tone === 'warn' ? 'bad' : ''}`}>{st.text}</p>
      {r.cargo.length > 0 && (
        <p class="mix">
          {r.cargo.map((c) => (
            <Chip key={c.good} g={c.good} q={c.qty} />
          ))}
        </p>
      )}
      {go && (
        <div class="leg" title={`About ${dur(go.min)} to go`}>
          <i style={{ width: `${go.f * 100}%` }} />
          <u style={{ left: `calc(${go.f * 100}% - 5px)` }} />
        </div>
      )}
      <Figs
        list={[
          { v: `${Math.round((r.battery / batteryCap(r)) * 100)}%`, k: 'battery', bad: r.battery / batteryCap(r) < 0.15 },
          { v: `${Math.round(r.cond)}%`, k: 'condition', bad: r.cond < 45 },
          ...(kg ? [{ v: `${Math.round(r.quality * 100)}%`, k: 'cargo intact', bad: r.quality < 0.75 }] : [{ v: `${Math.round(payload(r))}`, k: 'kg it can carry' }]),
        ]}
      />
      {r.job?.next && (
        <p class="mix">
          <span class="dimt">Then from {sim.nameOf(r.job.next.src!)} to {sim.nameOf(r.job.next.dst)}</span>
          {r.job.next.items.map((c) => (
            <Chip key={c.good} g={c.good} q={c.qty} />
          ))}
        </p>
      )}
      {r.state === 'stranded' && !r.rescuer ? (
        <div class="why bad">
          <p>
            <b>It cannot go on.</b> Another robot can bring it power.
          </p>
          <button
            onClick={() => {
              const e = rescue(sim, r.id);
              g.say(e || `Help is on its way to ${r.name}`, e ? 'bad' : 'good');
            }}
          >
            Send help
          </button>
        </div>
      ) : (
        <Why id={r.id} />
      )}
      {r.cond < 70 && r.state !== 'stranded' && (
        <p class="hint">
          Worn robots fall more often{r.cond < 40 ? ' and walk slower' : ''}. {r.group ? `It goes to a repair bench by itself ${r.cond < 45 ? 'when it is free' : 'the next time it waits at a base'}.` : 'Call it back to a base and the bench there repairs it.'}
        </p>
      )}
      {standingOpen(sim) && (
        <Row k="Group">
          <select value={r.group ?? ''} onChange={(e) => (setGroup(sim, [r.id], (e.target as HTMLSelectElement).value || null), g.poke())}>
            <option value="">None, by hand only</option>
            {sim.s.groups.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>
        </Row>
      )}
      {so && (
        <Row k="Order">
          <button class="a" onClick={() => ((g.openOrder = so.id), (g.tab = 'routine'), g.poke())}>
            {sim.nameOf(so.a)} and {sim.nameOf(so.b)}
          </button>
        </Row>
      )}
      <Row k="So far">
        {num(r.hauled)} crates, {(r.odo / 10).toFixed(0)} km
      </Row>
      <div class="kit">
        <button class={r.spare ? 'on' : ''} title="Half as much range again, and less room" onClick={() => kit(!r.spare, r.cover)}>
          Spare battery<em>{r.group ? 'set by its group' : r.spare ? 'fitted' : 'not fitted'}</em>
        </button>
        <button class={r.cover ? 'on' : ''} title="Keeps timefall off cargo, and is a little heavier" onClick={() => kit(r.spare, !r.cover)}>
          Rain cover<em>{r.group ? 'set by its group' : r.cover ? 'fitted' : 'not fitted'}</em>
        </button>
      </div>
    </Sheet>
  );
}
