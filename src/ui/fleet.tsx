import { useEffect } from 'preact/hooks';
import { game } from '../game';
import { addGroup, assemble, recall, setGroup, standingOpen } from '../sim/commands';
import { reaches } from '../sim/crew';
import { kgOf } from '../sim/goods';
import { batteryCap, payload, ROBOT_TYPES, ROBOTS } from '../sim/robotTypes';
import { isFree } from '../sim/robots';
import { canAfford } from '../sim/sim';
import type { Place, Robot, RobotType } from '../sim/types';
import { sfx } from './audio';
import { Bar, Costs, dur, Figs, many, Row, short } from './bits';
import { Good, Shape } from './icons';
import { robotStatus } from './status';

const poke = () => game.poke();
/** What a robot is doing in two or three words. */
function brief(r: Robot): string {
  const s = game.sim;
  const j = r.job;
  if (r.state === 'stranded') return 'stranded';
  if (r.wait) return r.wait.startsWith('Waiting for') ? r.wait.replace(/^Waiting for (a |an )?/, 'waits: ').replace(/ at .*| to run.*/, '').replace('charging bay', 'charger').replace('loading dock', 'dock').replace('repair bench', 'bench').replace('room in storage', 'room') : 'held up';
  if (isFree(r)) return `at ${short(s.nameOf(r.at!))}`;
  if (r.state === 'load' || r.state === 'unload') return `${r.state}ing`;
  if (r.state === 'charge') return 'charging';
  if (r.state === 'repair') return 'in repair';
  if (r.state === 'shelter') return 'in shelter';
  if (r.state === 'down') return 'fell';
  if (!j) return 'moving';
  if (j.kind === 'rescue') return 'to the rescue';
  return `to ${short(s.nameOf(j.kind === 'haul' && j.phase === 'toSrc' ? j.src! : j.dst))}`;
}
const troubled = (r: Robot) => r.state === 'stranded' || r.cond < 40 || (r.cargo.length > 0 && r.quality < 0.6);
const STATES: [string, string, (r: Robot) => boolean][] = [
  ['Trouble', 'Stranded, badly worn, or carrying spoiled goods', troubled],
  ['Ready', 'Free to go', isFree],
  ['Repair', 'On a repair bench', (r) => r.state === 'repair'],
  ['Waiting', 'Held up in a queue, or by something on the way', (r) => !!r.wait],
  ['Out', 'Working', () => true],
];

export function Fleet() {
  const g = game;
  const n = g.sim.s.robots.length;
  return (
    <>
      <div class="seg">
        {([['cells', 'Cells'], ['table', 'Table'], ['yard', 'Assemble']] as const).map(([k, t]) => (
          <button key={k} class={g.fleetView === k ? 'on' : ''} onClick={() => ((g.fleetView = k), poke())}>
            {t}
          </button>
        ))}
      </div>
      {g.fleetView === 'cells' && <Cells />}
      {g.fleetView === 'table' && <Table />}
      {g.fleetView === 'yard' && <Yards />}
      {g.fleetView === 'cells' && n < 8 && (
        <button class="fold" onClick={() => ((g.fleetView = 'yard'), poke())}>
          Assemble another robot
        </button>
      )}
    </>
  );
}

/** What can be done with the robots that are picked. Sits at the foot of the drawer. */
export function FleetFoot() {
  const g = game;
  const s = g.sim;
  for (const id of g.picked) if (!s.robot(id)) g.picked.delete(id);
  const ids = [...g.picked];
  if (!ids.length || g.fleetView === 'yard') return null;
  return (
    <footer>
      {standingOpen(s) ? (
        <select
          aria-label="Move to a group"
          value="x"
          onChange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            const to = v === 'new' ? addGroup(s).id : v || null;
            setGroup(s, ids, to);
            g.say(to ? `${many(ids.length, 'robot')} moved to ${s.s.groups.find((q) => q.id === to)!.name}` : `${many(ids.length, 'robot')} on their own now`, 'good');
            g.picked.clear();
            sfx('pick');
            poke();
          }}
        >
          <option value="x" disabled>
            Move {ids.length} to group
          </option>
          {s.s.groups.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name}
            </option>
          ))}
          <option value="new">A new group</option>
          <option value="">No group, by hand only</option>
        </select>
      ) : (
        <span class="dimt">{ids.length} picked</span>
      )}
      <button
        onClick={() => {
          const n = ids.filter((id) => !recall(s, id)).length;
          g.say(n ? `${many(n, 'robot')} coming back` : 'None of them could be called back', n ? 'good' : 'bad');
          g.picked.clear();
          poke();
        }}
      >
        Call back
      </button>
    </footer>
  );
}

let drag: { from: string; on: boolean } | null = null;
/** One cell per robot. Click to see it, drag across cells to pick them. */
function Cells() {
  const g = game;
  useEffect(() => {
    const up = () => (drag = null);
    addEventListener('pointerup', up);
    return () => removeEventListener('pointerup', up);
  }, []);
  const left = new Set(g.sim.s.robots);
  const rows = STATES.map(([name, tip, f]) => {
    const list = [...left].filter(f);
    list.forEach((r) => left.delete(r));
    return { name, tip, list };
  }).filter((q) => q.list.length);
  const mark = (id: string) => (drag!.on ? g.picked.add(id) : g.picked.delete(id));
  return (
    <>
      {rows.map(({ name, tip, list }) => (
        <div key={name}>
          <h3>
            <button
              title={`${tip}. Click to pick them all`}
              onClick={() => {
                const all = list.every((r) => g.picked.has(r.id));
                for (const r of list) all ? g.picked.delete(r.id) : g.picked.add(r.id);
                poke();
              }}
            >
              {name} <b class={name === 'Trouble' ? 'bad' : ''}>{list.length}</b>
            </button>
          </h3>
          <div class="wall">
            {list.map((r) => {
              const b = r.battery / batteryCap(r);
              const st = robotStatus(r);
              const grp = g.sim.s.groups.find((q) => q.id === r.group);
              return (
                <button
                  key={r.id}
                  class={`rb ${r.cargo.length ? 'full' : ''} ${b < 0.25 ? 'low' : ''} ${g.picked.has(r.id) ? 'pk' : ''} ${g.sel?.id === r.id ? 'on' : ''} ${troubled(r) ? 'hurt' : ''} ${g.focusGroup && r.group !== g.focusGroup ? 'off' : ''}`}
                  title={`${r.name}. ${st.text}. Battery ${Math.round(b * 100)}%, condition ${Math.round(r.cond)}%${grp ? `. ${grp.name}` : ''}`}
                  onPointerDown={(e) => {
                    if (e.shiftKey) g.picked.has(r.id) ? g.picked.delete(r.id) : g.picked.add(r.id);
                    else drag = { from: r.id, on: !g.picked.has(r.id) };
                    poke();
                  }}
                  onPointerEnter={() => {
                    if (!drag || drag.from === r.id) return;
                    mark(drag.from);
                    mark(r.id);
                    poke();
                  }}
                  onClick={(e) => !e.shiftKey && g.select({ kind: 'robot', id: r.id }, true)}
                >
                  <Shape t={r.type} full={r.cargo.length > 0} />
                  <i>
                    <u style={{ width: `${b * 100}%` }} />
                  </i>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <p class="legend">
        {ROBOT_TYPES.map((t) => (
          <span key={t}>
            <Shape t={t} s={14} /> {ROBOTS[t].name}
          </span>
        ))}
        <span>filled is loaded</span>
      </p>
      <p class="hint">Click one to see it. Drag across cells to pick several.</p>
    </>
  );
}

type Col = 'name' | 'bat' | 'cond' | 'load' | 'doing';
let sort: Col = 'cond';
let down = false;
let groupF = 'any';
let typeF: RobotType | 'any' = 'any';
const COLS: [Col, string][] = [
  ['name', 'Robot'],
  ['bat', 'Power'],
  ['cond', 'Shape'],
  ['load', 'Load'],
  ['doing', 'Doing'],
];
function Table() {
  const g = game;
  const s = g.sim;
  const val = (r: Robot): number | string => {
    switch (sort) {
      case 'name':
        return r.name;
      case 'bat':
        return r.battery / batteryCap(r);
      case 'cond':
        return r.cond;
      case 'load':
        return -kgOf(r.cargo) / payload(r);
      default:
        return robotStatus(r).text;
    }
  };
  const list = s.s.robots
    .filter((r) => (groupF === 'any' || (r.group ?? '') === groupF) && (typeF === 'any' || r.type === typeF))
    .map((r) => ({ r, v: val(r) }))
    .sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0) * (down ? -1 : 1));
  return (
    <>
      <div class="two">
        <select aria-label="Type" value={typeF} onChange={(e) => ((typeF = (e.target as HTMLSelectElement).value as RobotType | 'any'), poke())}>
          <option value="any">Every type</option>
          {ROBOT_TYPES.map((t) => (
            <option key={t} value={t}>
              {ROBOTS[t].name}
            </option>
          ))}
        </select>
        <select aria-label="Group" value={groupF} onChange={(e) => ((groupF = (e.target as HTMLSelectElement).value), poke())}>
          <option value="any">Every group</option>
          <option value="">No group</option>
          {s.s.groups.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name}
            </option>
          ))}
        </select>
      </div>
      <div class="tb head">
        {COLS.map(([k, n]) => (
          <button key={k} class={sort === k ? 'on' : ''} onClick={() => ((down = sort === k ? !down : false), (sort = k), poke())}>
            {n}
            {sort === k && <i class={down ? 'up' : ''} />}
          </button>
        ))}
      </div>
      {list.slice(0, 160).map(({ r }) => {
        const st = robotStatus(r);
        const b = r.battery / batteryCap(r);
        return (
          <button key={r.id} class={`tb ${g.sel?.id === r.id ? 'on' : ''} ${g.picked.has(r.id) ? 'pk' : ''}`} title={st.text} onClick={(e) => (e.shiftKey ? (g.picked.has(r.id) ? g.picked.delete(r.id) : g.picked.add(r.id), poke()) : g.select({ kind: 'robot', id: r.id }, true))}>
            <span>
              <Shape t={r.type} s={14} full={r.cargo.length > 0} />
              <b>{r.name}</b>
            </span>
            <em class={b < 0.25 ? 'bad' : ''}>{Math.round(b * 100)}</em>
            <em class={r.cond < 45 ? 'bad' : ''}>{Math.round(r.cond)}</em>
            <span>{r.cargo.length > 0 ? <><Good g={r.cargo[0].good} s={14} />{r.cargo.reduce((n, c) => n + c.qty, 0)}</> : ''}</span>
            <span class={st.tone === 'bad' ? 'bad' : ''}>{brief(r)}</span>
          </button>
        );
      })}
      {!list.length && <p class="empty">No robots match.</p>}
      {standingOpen(s) && <p class="hint">Hold Shift and click to pick several.</p>}
    </>
  );
}

/** Group new robots go to: the one chosen, or else the first. */
const yardGroup = () => {
  const gs = game.sim.s.groups;
  if (game.yardGroup === null || !gs.length) return null;
  return gs.find((q) => q.id === game.yardGroup)?.id ?? gs[0].id;
};
let yard = '';
function Yards() {
  const g = game;
  const s = g.sim;
  const cities = s.cities();
  const p = cities.find((q) => q.id === yard) ?? cities[0];
  const cap = s.fleetCap();
  const all = s.s.robots.length + s.s.places.reduce((n, q) => n + q.yard.length, 0);
  return (
    <>
      <Figs
        list={[
          { v: String(all), k: 'robots', title: 'Including those in assembly' },
          { v: String(cap), k: 'allowed', title: 'Connect places and deliver more to raise it' },
        ]}
      />
      {cities.length > 1 && (
        <Row k="Assemble at">
          <select value={p.id} onChange={(e) => ((yard = (e.target as HTMLSelectElement).value), poke())}>
            {cities.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>
        </Row>
      )}
      {standingOpen(s) && s.s.groups.length > 0 && (
        <Row k="New robots join">
          <select value={yardGroup() ?? ''} onChange={(e) => ((g.yardGroup = (e.target as HTMLSelectElement).value || null), poke())}>
            {s.s.groups.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
            <option value="">No group, by hand only</option>
          </select>
        </Row>
      )}
      {all >= cap && <p class="hint bad">The fleet is as large as Bridges allows. Connect places and deliver more to raise it.</p>}
      <Yard p={p} full={all >= cap} />
      {cities.filter((q) => q !== p && q.yard.length).map((q) => (
        <p key={q.id} class="hint">
          {q.name} is assembling {many(q.yard.length, 'robot')}.
        </p>
      ))}
    </>
  );
}

function Yard({ p, full }: { p: Place; full: boolean }) {
  const g = game;
  const s = g.sim;
  return (
    <>
      {p.yard.map((y, i) => (
        <div key={i} class="prog">
          <Shape t={y.type} />
          <span>{ROBOTS[y.type].name}</span>
          <Bar v={y.done / y.total} tone="net" />
          <em>{dur(y.total - y.done)}</em>
        </div>
      ))}
      {ROBOT_TYPES.map((t) => {
        const sp = ROBOTS[t];
        const ok = canAfford(p, sp.cost) && !full;
        const go = reaches(s, t, p.id);
        return (
          <button
            key={t}
            class={`unit ${ok ? '' : 'off'}`}
            onClick={() => {
              const e = assemble(s, p.id, t, yardGroup());
              if (e) g.say(e, 'bad');
              else {
                sfx('place');
                g.say(`${sp.name} in assembly, ready in ${dur(sp.build)}`, 'good');
              }
            }}
          >
            <Shape t={t} s={26} />
            <span>
              <b>{sp.name}</b>
              <em>
                {Math.round(payload({ type: t, spare: false, cover: false }))} kg, ready in {dur(sp.build)}
              </em>
            </span>
            <Costs need={sp.cost} have={p.stock} />
            <p>{sp.blurb}</p>
            <p class={go.n * 2 < go.of ? 'bad' : ''}>{!go.of ? '' : go.n === go.of ? 'Your lanes suit it everywhere.' : go.n ? `From here, your lanes take it to ${go.n} of ${go.of} places.` : `No lane out of ${short(p.name)} suits it.`}</p>
          </button>
        );
      })}
      {standingOpen(s) && (
        <Row k="Keep building">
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
        </Row>
      )}
    </>
  );
}
