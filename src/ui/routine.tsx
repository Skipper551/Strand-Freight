import { useState } from 'preact/hooks';
import { game } from '../game';
import { addGroup, assemble, KNOWN_AT, knows, removeGroup, removeStanding, rescue, setGroup, standingOpen } from '../sim/commands';
import { GOOD_IDS, GOODS, type GoodId } from '../sim/goods';
import { batteryCap, ROBOT_TYPES, ROBOTS } from '../sim/robotTypes';
import { canAfford } from '../sim/sim';
import type { Group, Place, Robot, RobotType, Standing } from '../sim/types';
import { STALLED } from '../sim/alerts';
import { sfx } from './audio';
import { Bar, dur, many, num } from './bits';
import { robotStatus } from './status';

const poke = () => game.poke();

/** Standing orders: the work that runs itself. */
export function Routine() {
  const g = game;
  const s = g.sim;
  if (!standingOpen(s))
    return (
      <p class="empty">
        Standing orders run routine deliveries for you. They open up when your first settlement joins the network.
      </p>
    );
  return (
    <>
      {g.soDraft ? (
        <NewStanding />
      ) : (
        <button class="main wide" onClick={() => g.openStanding()}>
          New standing order
        </button>
      )}
      <h4>Groups</h4>
      {s.s.groups.map((q) => (
        <GroupCard key={q.id} q={q} />
      ))}
      <button class="ghost" onClick={() => (addGroup(s), poke())}>
        Add a group
      </button>
      {s.s.standing.length > 0 && <h4>Standing orders</h4>}
      {s.s.standing.map((o) => (
        <StandingCard key={o.id} o={o} />
      ))}
      {!s.s.standing.length && !g.soDraft && <p class="empty">A standing order keeps two places supplied from each other. A group of robots looks after it.</p>}
    </>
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
    <div class="card form">
      <label class="fld">Between {place('a')}</label>
      <label class="fld">and {place('b')}</label>
      <label class="fld">
        Goods
        <select value={d.good} onChange={(e) => ((d.good = (e.target as HTMLSelectElement).value as GoodId | ''), (d.both = !d.good), poke())}>
          <option value="">Whatever is needed</option>
          {GOOD_IDS.map((k) => (
            <option key={k} value={k}>
              Only {GOODS[k].name.toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      <label class="fld">
        Group
        <select value={d.group} onChange={(e) => ((d.group = (e.target as HTMLSelectElement).value), poke())}>
          {s.s.groups.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name} ({s.s.robots.filter((r) => r.group === q.id).length})
            </option>
          ))}
        </select>
      </label>
      <label class="tick">
        <input type="checkbox" checked={d.both} onChange={() => ((d.both = !d.both), poke())} /> Carry goods both ways
      </label>
      <div class="pair">
        <button class="main" onClick={() => g.confirmStanding()}>
          Set it going
        </button>
        <button onClick={() => ((g.soDraft = null), poke())}>Cancel</button>
      </div>
    </div>
  );
}

const PRI = { 1: 'low', 2: 'normal', 3: 'high' } as const;
function StandingCard({ o }: { o: Standing }) {
  const s = game.sim;
  const q = s.s.groups.find((x) => x.id === o.group);
  const at = s.s.robots.filter((r) => r.job?.so === o.id).length;
  return (
    <div class={`card so ${o.paused ? 'off' : ''}`} style={{ borderLeftColor: q?.color }}>
      <span class="h">
        <b>
          {s.nameOf(o.a)} {o.both ? 'and' : 'to'} {s.nameOf(o.b)}
        </b>
      </span>
      <span class="f">
        <span>{o.good ? `Only ${GOODS[o.good].name.toLowerCase()}` : 'Whatever is needed'}</span>
        <span>{num(o.moved)} moved</span>
      </span>
      <span class={`f ${STALLED.test(o.note) ? 'warn' : ''}`}>{o.paused ? 'Paused' : at && !STALLED.test(o.note) ? `${many(at, 'robot')} on it` : o.note || 'Starting'}</span>
      <span class="acts">
        <button title="Priority" onClick={() => ((o.priority = ((o.priority % 3) + 1) as 1 | 2 | 3), poke())}>
          {PRI[o.priority]}
        </button>
        <button title="How full to keep the far end" onClick={() => ((o.level = o.level >= 1 ? 0.5 : o.level + 0.25), poke())}>
          fill {Math.round(o.level * 100)}%
        </button>
        <button onClick={() => ((o.paused = !o.paused), poke())}>{o.paused ? 'resume' : 'pause'}</button>
        <button onClick={() => (removeStanding(s, o.id), poke())}>remove</button>
      </span>
    </div>
  );
}

function GroupCard({ q }: { q: Group }) {
  const g = game;
  const s = g.sim;
  const [open, setOpen] = useState(false);
  const mine = s.s.robots.filter((r) => r.group === q.id);
  const busy = mine.filter((r) => r.job).length;
  return (
    <div class="card so" style={{ borderLeftColor: q.color }}>
      <button class="h plain" onClick={() => setOpen(!open)}>
        <b>{q.name}</b>
        <em>
          {busy}/{mine.length} busy
        </em>
      </button>
      <span class="acts">
        <button class={g.focusGroup === q.id ? 'on' : ''} onClick={() => ((g.focusGroup = g.focusGroup === q.id ? null : q.id), poke())}>
          show on map
        </button>
        <button onClick={() => setOpen(!open)}>{open ? 'less' : 'settings'}</button>
      </span>
      {open && (
        <div class="form">
          <label class="fld">
            Name
            <input value={q.name} maxLength={18} onInput={(e) => (q.name = (e.target as HTMLInputElement).value)} />
          </label>
          <label class="fld">
            Waits at
            <select value={q.home} onChange={(e) => ((q.home = (e.target as HTMLSelectElement).value), poke())}>
              <option value="">The closest base</option>
              {s.bases().map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label class="fld">
            Routes
            <select value={q.caution} onChange={(e) => ((q.caution = (e.target as HTMLSelectElement).value as Group['caution']), poke())}>
              <option value="fast">Fastest, ignores rain and MULEs</option>
              <option value="balanced">Balanced</option>
              <option value="safe">Safest, avoids MULEs, waits out rain</option>
            </select>
          </label>
          {q.caution === 'safe' && <p class="note">They take the safest of the lanes there are. Where a single lane passes a camp, they still have to use it.</p>}
          <label class="tick">
            <input type="checkbox" checked={q.build} onChange={() => ((q.build = !q.build), poke())} /> Haul materials to building sites
          </label>
          <label class="tick">
            <input type="checkbox" checked={q.rescue} onChange={() => ((q.rescue = !q.rescue), poke())} /> Go and help stranded robots
          </label>
          <label class="tick">
            <input type="checkbox" checked={q.spare} onChange={() => ((q.spare = !q.spare), poke())} /> Carry spare batteries
          </label>
          <label class="tick">
            <input type="checkbox" checked={q.cover} onChange={() => ((q.cover = !q.cover), poke())} /> Fit rain covers
          </label>
          <button class="ghost" onClick={() => (removeGroup(s, q.id), poke())}>
            Disband, and drop its standing orders
          </button>
        </div>
      )}
    </div>
  );
}

// Fleet ------------------------------------------------------------------------------------------

type Filter = 'all' | 'ready' | 'busy' | 'waiting' | 'trouble';
const FILTERS: [Filter, string, (r: Robot) => boolean][] = [
  ['all', 'All', () => true],
  ['ready', 'Ready', (r) => !!r.at && !r.job && r.state !== 'stranded'],
  ['busy', 'Out', (r) => !!r.job && !r.wait && r.state !== 'stranded'],
  ['waiting', 'Waiting', (r) => !!r.wait && r.state !== 'stranded'],
  ['trouble', 'Trouble', (r) => r.state === 'stranded' || r.cond < 40 || r.quality < 0.6],
];
let filter: Filter = 'all';
let groupF = 'any';
let typeF: RobotType | 'any' = 'any';

export function Fleet() {
  const g = game;
  const s = g.sim;
  const all = s.s.robots;
  const f = FILTERS.find((x) => x[0] === filter)![2];
  const list = all.filter((r) => f(r) && (groupF === 'any' || (r.group ?? '') === groupF) && (typeF === 'any' || r.type === typeF));
  const picked = list.filter((r) => g.picked.has(r.id));
  const allOn = picked.length === list.length && list.length > 0;
  return (
    <>
      <div class="chips">
        {FILTERS.map(([k, n, fn]) => {
          const c = all.filter(fn).length;
          return (
            <button key={k} class={`${filter === k ? 'on' : ''} ${k === 'trouble' && c ? 'bad' : ''}`} onClick={() => ((filter = k), poke())}>
              {n} {c}
            </button>
          );
        })}
      </div>
      {all.length > 6 && (
        <div class="pair tight">
          <select value={typeF} onChange={(e) => ((typeF = (e.target as HTMLSelectElement).value as RobotType | 'any'), poke())}>
            <option value="any">Every type</option>
            {ROBOT_TYPES.map((t) => (
              <option key={t} value={t}>
                {ROBOTS[t].name}
              </option>
            ))}
          </select>
          <select value={groupF} onChange={(e) => ((groupF = (e.target as HTMLSelectElement).value), poke())}>
            <option value="any">Every group</option>
            <option value="">No group</option>
            {s.s.groups.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {standingOpen(s) && (
        <div class="assign">
          <label class="tick">
            <input
              type="checkbox"
              checked={allOn}
              onChange={() => {
                if (allOn) g.picked.clear();
                else list.forEach((r) => g.picked.add(r.id));
                poke();
              }}
            />
            {picked.length ? `${picked.length} picked` : 'Pick all'}
          </label>
          <select
            value="x"
            disabled={!picked.length}
            onChange={(e) => {
              const el = e.target as HTMLSelectElement;
              const v = el.value;
              const to = v === 'new' ? addGroup(s).id : v || null;
              setGroup(s, picked.map((r) => r.id), to);
              g.picked.clear();
              el.value = 'x';
              sfx('pick');
              poke();
            }}
          >
            <option value="x" disabled>
              Move to group
            </option>
            {s.s.groups.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
            <option value="new">A new group</option>
            <option value="">No group, by hand only</option>
          </select>
        </div>
      )}
      {list.slice(0, 160).map((r) => (
        <RobotLine key={r.id} r={r} />
      ))}
      {!list.length && <p class="empty">No robots match.</p>}
      <h4>Assemble at a base</h4>
      {standingOpen(s) && s.s.groups.length > 0 && (
        <label class="fld">
          New robots join
          <select value={yardGroup() ?? ''} onChange={(e) => ((g.yardGroup = (e.target as HTMLSelectElement).value || null), poke())}>
            {s.s.groups.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
            <option value="">No group, by hand only</option>
          </select>
        </label>
      )}
      {s.cities().map((b) => (
        <Yard key={b.id} p={b} />
      ))}
    </>
  );
}

/** Group new robots go to: the one chosen, or else the first. */
const yardGroup = () => {
  const gs = game.sim.s.groups;
  if (game.yardGroup === null || !gs.length) return null;
  return gs.find((q) => q.id === game.yardGroup)?.id ?? gs[0].id;
};

/** Place names lose their second half in a narrow row. */
const short = (t: string) => t.replace(/ (Knot City|Farm|Yard|Hollow|Infirmary|Station)/g, '');
function RobotLine({ r }: { r: Robot }) {
  const g = game;
  const st = robotStatus(r);
  const q = r.group ? g.sim.s.groups.find((x) => x.id === r.group) : null;
  return (
    <div class={`bot ${g.sel?.id === r.id ? 'on' : ''}`} style={{ borderLeftColor: q?.color ?? 'transparent' }}>
      {standingOpen(g.sim) && (
        <input type="checkbox" aria-label={`Pick ${r.name}`} checked={g.picked.has(r.id)} onChange={() => (g.picked.has(r.id) ? g.picked.delete(r.id) : g.picked.add(r.id), poke())} />
      )}
      <button onClick={() => g.select({ kind: 'robot', id: r.id }, true)}>
        <b>{r.name}</b>
        <Bar v={r.battery / batteryCap(r)} />
        <span class={st.tone} title={q ? `${st.text}. Group: ${q.name}` : st.text}>
          {short(st.text)}
        </span>
        {r.cond < 60 && r.state !== 'stranded' && <em class={r.cond < 45 ? 'bad' : 'warn'} title="Condition. Worn robots fall more often">worn {Math.round(r.cond)}%</em>}
      </button>
      {r.state === 'stranded' && !r.rescuer && (
        <button
          class="act"
          onClick={() => {
            const e = rescue(g.sim, r.id);
            g.say(e || `Help is on its way to ${r.name}`, e ? 'bad' : 'good');
          }}
        >
          Help
        </button>
      )}
    </div>
  );
}

function Yard({ p }: { p: Place }) {
  const g = game;
  const s = g.sim;
  const [open, setOpen] = useState(s.cities().length === 1);
  const full = s.s.robots.length + s.s.places.reduce((n, q) => n + q.yard.length, 0) >= s.fleetCap();
  return (
    <div class="yard">
      {s.cities().length > 1 && (
        <button class="ghost" onClick={() => setOpen(!open)}>
          {p.name} {open ? '' : '...'}
        </button>
      )}
      {p.yard.map((y, i) => (
        <div key={i} class="prog">
          {ROBOTS[y.type].name} in assembly, {dur(y.total - y.done)} left
          <Bar v={y.done / y.total} tone="good" />
        </div>
      ))}
      {open && (
        <>
          {full && <p class="note">The fleet allowance is full at {s.fleetCap()}. Connect places and deliver more to raise it.</p>}
          {ROBOT_TYPES.map((t) => {
            const sp = ROBOTS[t];
            const ok = canAfford(p, sp.cost);
            return (
              <button
                key={t}
                class={`card ${ok && !full ? '' : 'off'}`}
                onClick={() => {
                  const e = assemble(s, p.id, t, yardGroup());
                  if (e) g.say(e, 'bad');
                  else {
                    sfx('place');
                    g.say(`${sp.name} in assembly, ready in ${dur(sp.build)}`, 'good');
                  }
                }}
              >
                <span class="h">
                  <b>{sp.name}</b>
                  <em>{dur(sp.build)}</em>
                </span>
                <span class="f">{sp.blurb}</span>
                <span class="b costs">
                  {(Object.keys(sp.cost) as GoodId[]).map((k) => (
                    <span key={k} class={(p.stock[k] ?? 0) >= sp.cost[k]! ? '' : 'bad'}>
                      {sp.cost[k]} {GOODS[k].name.toLowerCase()}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
          {standingOpen(s) && (
            <div class="fld">
              Keep building
              <select
                value={p.auto ? `${p.auto.type}/${p.auto.group ?? ''}` : ''}
                onChange={(e) => {
                  const [t, q] = (e.target as HTMLSelectElement).value.split('/');
                  p.auto = t ? { type: t as RobotType, group: q || null } : null;
                  poke();
                }}
              >
                <option value="">Off</option>
                {ROBOT_TYPES.flatMap((t) => [
                  ...s.s.groups.map((q) => (
                    <option key={t + q.id} value={`${t}/${q.id}`}>
                      {ROBOTS[t].name} for {q.name}
                    </option>
                  )),
                  <option key={t} value={`${t}/`}>
                    {ROBOTS[t].name}, no group
                  </option>,
                ])}
              </select>
            </div>
          )}
        </>
      )}
    </div>
  );
}
