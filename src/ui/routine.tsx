import { useState } from 'preact/hooks';
import { game } from '../game';
import { slack, stalled, takeUp } from '../sim/crew';
import { addGroup, KNOWN_AT, knows, removeGroup, removeStanding, spareCrew, staffLabel, standingOpen } from '../sim/commands';
import { GOOD_IDS, type GoodId } from '../sim/goods';
import { isFree } from '../sim/robots';
import type { Group, Standing } from '../sim/types';
import { Key, low, many, num, Row, short } from './bits';
import { Good } from './icons';

const poke = () => game.poke();

/** Standing orders: the work that runs itself, gathered under the group that does it. */
export function Routine() {
  const g = game;
  const s = g.sim;
  if (!standingOpen(s)) return <p class="empty">Standing orders run routine deliveries for you. They open up when your first settlement joins the network.</p>;
  const top = Math.max(1, ...s.s.standing.map((o) => o.moved));
  const loose = s.s.standing.filter((o) => !s.s.groups.some((q) => q.id === o.group));
  return (
    <>
      {g.soDraft && <NewStanding />}
      {!s.s.standing.length && !g.soDraft && <p class="empty">A standing order keeps two places supplied from each other. A group of robots looks after it.</p>}
      {s.s.groups.map((q) => (
        <div key={q.id}>
          <GroupHead q={q} />
          {s.s.standing
            .filter((o) => o.group === q.id)
            .sort((a, b) => b.moved - a.moved)
            .map((o) => (
              <OrderLine key={o.id} o={o} top={top} />
            ))}
        </div>
      ))}
      {loose.map((o) => (
        <OrderLine key={o.id} o={o} top={top} />
      ))}
      <button class="fold" onClick={() => (addGroup(s), poke())}>
        Add a group
      </button>
      {s.s.standing.length > 1 && <p class="hint">The bar, and the arc on the map, show crates moved so far. A thin one with many robots on it is a wasteful order.</p>}
    </>
  );
}
export function RoutineFoot() {
  const g = game;
  if (!standingOpen(g.sim)) return null;
  return (
    <footer>
      {g.soDraft ? (
        <>
          <button class="go" disabled={!g.soDraft.a || !g.soDraft.b} onClick={() => g.confirmStanding()}>
            Set it going <Key k="Enter" />
          </button>
          <button onClick={() => ((g.soDraft = null), poke())}>Cancel</button>
        </>
      ) : (
        <button class="go" onClick={() => g.openStanding()}>
          New standing order
        </button>
      )}
    </footer>
  );
}

function NewStanding() {
  const g = game;
  const d = g.soDraft!;
  const s = g.sim;
  const known = s.s.places.filter((p) => knows(s, p.id));
  const rest = s.s.places.filter((p) => !knows(s, p.id) && p.received > 0);
  const place = (k: 'a' | 'b') => (
    <select value={d[k]} onChange={(e) => ((d[k] = (e.target as HTMLSelectElement).value), poke())}>
      <option value="" disabled>
        Click it on the map
      </option>
      {known.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
      {rest.map((p) => (
        <option key={p.id} value={p.id} disabled>
          {p.name} ({Math.floor(p.received)} of {KNOWN_AT} by hand)
        </option>
      ))}
    </select>
  );
  return (
    <div class="form">
      <Row k="Between">{place('a')}</Row>
      <Row k="and">{place('b')}</Row>
      <Row k="Goods">
        <select value={d.good} onChange={(e) => ((d.good = (e.target as HTMLSelectElement).value as GoodId | ''), (d.both = !d.good), poke())}>
          <option value="">Whatever is needed</option>
          {GOOD_IDS.map((k) => (
            <option key={k} value={k}>
              Only {low(k)}
            </option>
          ))}
        </select>
      </Row>
      <Row k="Way">
        <select value={d.both ? 'both' : 'one'} onChange={(e) => ((d.both = (e.target as HTMLSelectElement).value === 'both'), poke())}>
          <option value="both">Both ways</option>
          <option value="one">First to second only</option>
        </select>
      </Row>
      <Row k="Group">
        <select value={d.group} onChange={(e) => ((d.group = (e.target as HTMLSelectElement).value), poke())}>
          {s.s.groups.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name} ({s.s.robots.filter((r) => r.group === q.id).length})
            </option>
          ))}
        </select>
      </Row>
    </div>
  );
}

/** Whether anyone in a group is free. */
const spareIn = (id: string) => game.sim.s.robots.some((r) => r.group === id && isFree(r));
const PRI = { 1: 'Low', 2: 'Normal', 3: 'High' } as const;
function OrderLine({ o, top }: { o: Standing; top: number }) {
  const g = game;
  const s = g.sim;
  const at = s.s.robots.filter((r) => r.job?.so === o.id).length;
  const crew = s.s.groups.find((q) => q.id === o.group);
  const nobody = !!crew && !s.s.robots.some((r) => r.group === crew.id);
  const free = nobody ? spareCrew(s, o.group).length : 0;
  const note = nobody ? `${crew!.name} has no robots, so nobody works this` : o.note;
  const bad = (nobody || stalled(s, o)) && !o.paused;
  const on = g.openOrder === o.id;
  return (
    <>
      <button class={`so ${on ? 'on' : ''} ${o.paused ? 'off' : ''} ${bad ? 'bad' : ''}`} title={o.paused ? 'Paused' : note || 'Running'} onClick={() => ((g.openOrder = on ? '' : o.id), poke())}>
        <span>
          {short(s.nameOf(o.a))} <u>{o.both ? 'and' : 'to'}</u> {short(s.nameOf(o.b))}
          {o.good && <Good g={o.good} s={14} />}
        </span>
        <i>
          <u style={{ width: `${(o.moved / top) * 100}%` }} />
        </i>
        <b>{num(o.moved)}</b>
        <em title="Robots on it">{o.paused ? 'off' : at || ''}</em>
      </button>
      {on && (
        <div class="open">
          <p class={bad ? 'bad' : ''}>{o.paused ? 'Paused.' : at && !bad ? `${many(at, 'robot')} on it.` : `${note || (crew && spareIn(crew.id) ? 'Starting' : `There is work for it, but every robot in ${crew?.name ?? 'the group'} is busy with other orders. Set it to High, or add robots`)}.`}</p>
          {free > 0 && !o.paused && (
            <button class="go" onClick={() => g.staff(o.group)}>
              {staffLabel(free)}
            </button>
          )}
          <div class="ctl">
            <button title="Which orders go first when robots are short" onClick={() => ((o.priority = ((o.priority % 3) + 1) as 1 | 2 | 3), poke())}>
              {PRI[o.priority]}
            </button>
            <button title="How full to keep the far end" onClick={() => ((o.level = o.level >= 1 ? 0.5 : o.level + 0.25), poke())}>
              Fill {Math.round(o.level * 100)}%
            </button>
            <button onClick={() => ((o.paused = !o.paused), poke())}>{o.paused ? 'Resume' : 'Pause'}</button>
            <button onClick={() => (removeStanding(s, o.id), (g.openOrder = ''), poke())}>Remove</button>
          </div>
        </div>
      )}
    </>
  );
}

function GroupHead({ q }: { q: Group }) {
  const g = game;
  const s = g.sim;
  const [open, setOpen] = useState(false);
  const mine = s.s.robots.filter((r) => r.group === q.id);
  const busy = mine.filter((r) => r.job).length;
  const lazy = slack(s, q);
  const tick = (k: 'build' | 'rescue' | 'spare' | 'cover', t: string) => (
    <button class={`tick ${q[k] ? 'on' : ''}`} role="checkbox" aria-checked={q[k]} onClick={() => ((q[k] = !q[k]), poke())}>
      <i />
      {t}
    </button>
  );
  return (
    <>
      <button class={`grp ${open ? 'on' : ''}`} onPointerEnter={() => ((g.focusGroup = q.id), poke())} onPointerLeave={() => ((g.focusGroup = null), poke())} onClick={() => setOpen(!open)}>
        <b>{q.name}</b>
        <span>
          {mine.length ? `${busy} of ${mine.length} busy` : 'no robots'}
          {q.build && ', builds'}
        </span>
        <em>{open ? 'Done' : 'Settings'}</em>
      </button>
      {lazy && (
        <div class="slack">
          <p>
            <b>{lazy.free} idle.</b> {lazy.why}.
          </p>
          {lazy.act && (
            <button
              onClick={() => {
                const { robots, to } = lazy.act!;
                takeUp(lazy.act!);
                g.say(to ? `${many(robots.length, 'robot')} now work${robots.length === 1 ? 's' : ''} for ${to.name}` : `${q.name} has more to do now`, 'good');
              }}
            >
              {lazy.act.label}
            </button>
          )}
        </div>
      )}
      {open && (
        <div class="form">
          <Row k="Name">
            <input value={q.name} maxLength={18} onInput={(e) => (q.name = (e.target as HTMLInputElement).value)} />
          </Row>
          <Row k="Waits at">
            <select value={q.home} onChange={(e) => ((q.home = (e.target as HTMLSelectElement).value), poke())}>
              <option value="">The closest base</option>
              {s.bases().map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Row>
          <Row k="Routes">
            <select value={q.caution} onChange={(e) => ((q.caution = (e.target as HTMLSelectElement).value as Group['caution']), poke())}>
              <option value="fast">Fastest, ignores rain and MULEs</option>
              <option value="balanced">Balanced</option>
              <option value="safe">Safest, avoids MULEs, waits out rain</option>
            </select>
          </Row>
          {q.caution === 'safe' && <p class="hint">Where a single lane passes a camp, they still have to use it.</p>}
          {tick('build', 'Haul materials to building sites')}
          {tick('rescue', 'Go and help stranded robots')}
          {tick('spare', 'Carry spare batteries')}
          {tick('cover', 'Fit rain covers')}
          <button class="a" onClick={() => (removeGroup(s, q.id), poke())}>
            Disband, and drop its standing orders
          </button>
        </div>
      )}
    </>
  );
}
