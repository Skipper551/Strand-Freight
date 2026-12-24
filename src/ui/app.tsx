import { useState } from 'preact/hooks';
import { game, SPEEDS, type Tab } from '../game';
import { STRUCTS } from '../sim/build';
import { closeLane, knows, recall, removeLane, removeStruct, rescue, setGroup, setKit, standingOpen } from '../sim/commands';
import { inputFactor, output, storeCap, usage } from '../sim/economy';
import { GOODS, kgOf, type GoodId } from '../sim/goods';
import { PLACE_DEFS } from '../sim/places';
import { laneAccess, pct } from '../sim/explain';
import { laneLen } from '../sim/lanes';
import { batteryCap, payload, ROBOT_TYPES, ROBOTS } from '../sim/robotTypes';
import type { Lane, Order, Place, Robot, Struct } from '../sim/types';
import { wake } from './audio';
import { Bar, Chip, clock, dur, num, Row, useGame } from './bits';
import { coach } from './coach';
import { Fleet, Routine } from './routine';
import { robotStatus } from './status';
import { alerts } from '../sim/alerts';

export function App() {
  const g = useGame();
  if (g.error)
    return (
      <div class="modal">
        <div class="sheet">
          <h2>Something broke</h2>
          <p>The game hit an error it could not get past. Your last autosave is untouched.</p>
          <pre>{g.error.slice(0, 600)}</pre>
          <button class="main" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  if (g.screen === 'title') return <Title />;
  return (
    <>
      <Top />
      <Left />
      <Right />
      <Alerts />
      <Coach />
      <Toast />
      {g.menu && <Menu />}
      {g.help && <Help />}
    </>
  );
}

function Title() {
  const g = useGame();
  const [seed, setSeed] = useState('');
  const go = () => {
    wake();
    const n = seed.trim() === '' ? Math.floor(Math.random() * 1e6) : [...seed.trim()].reduce((a, c) => (/^\d+$/.test(seed.trim()) ? +seed.trim() : (a * 31 + c.charCodeAt(0)) >>> 0), 7);
    g.start(n >>> 0);
  };
  return (
    <div class="title">
      <div class="wrap">
        <h1>
          <span>Strand</span> Freight
        </h1>
        <p class="lede">The land is cut to pieces. You have three robots, a scanner, and a region of places that need things. Find the ways between them.</p>
        <div class="acts">
          {g.hasSave() && (
            <button class="main" onClick={() => (wake(), g.load())}>
              Continue
            </button>
          )}
          <button class={g.hasSave() ? '' : 'main'} onClick={go}>
            New network
          </button>
          <label class="seed">
            Region seed
            <input value={seed} placeholder="random" maxLength={18} onInput={(e) => setSeed((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
          </label>
        </div>
        <p class="legal">
          Unofficial, non-commercial fan project. Not affiliated with or endorsed by Kojima Productions or the rights holders. Art, robots, interface, sound and writing are original.
        </p>
      </div>
    </div>
  );
}

function Top() {
  const g = game;
  const s = g.sim.s;
  const joined = s.places.filter((p) => p.joined);
  const trust = joined.reduce((a, p) => a + p.trust, 0) / joined.length;
  return (
    <header class="top">
      <button class="mark" onClick={() => ((g.menu = !g.menu), g.poke())} title="Menu">
        <span>Strand</span> Freight
      </button>
      <div class="clock">
        <b>Day {g.sim.day}</b>
        <span>{clock(g.sim.min)}</span>
      </div>
      <div class="speed" role="group" aria-label="Speed">
        {SPEEDS.map((v, i) => (
          <button key={v} class={g.speed === v ? 'on' : ''} title={v ? `${v}x (key ${i})` : 'Pause (Space)'} onClick={() => g.setSpeed(v)}>
            {v ? `${v}x` : 'II'}
          </button>
        ))}
      </div>
      <div class="stats">
        <span title="Robots, and how many Bridges will let you run. Connect places and deliver to raise it">
          Fleet <b>{s.robots.length}</b>/{g.sim.fleetCap()}
        </span>
        <span title="Places on the chiral network">
          Network <b>{joined.length}</b>/{s.places.length}
        </span>
        <span title="Average trust among connected places">
          Trust <b>{Math.round(trust)}</b>
        </span>
        <span title="Crates handed over so far">
          Delivered <b>{num(s.stats.delivered)}</b>
        </span>
      </div>
    </header>
  );
}

const TABS: [Tab, string][] = [
  ['orders', 'Orders'],
  ['fleet', 'Fleet'],
  ['routine', 'Standing'],
  ['build', 'Build'],
  ['log', 'Log'],
];
function Left() {
  const g = game;
  return (
    <aside class="left">
      <nav>
        {TABS.map(([k, n]) => (
          <button key={k} class={g.tab === k ? 'on' : ''} onClick={() => ((g.tab = k), g.poke())}>
            {n}
          </button>
        ))}
      </nav>
      <div class="scroll">
        {g.tab === 'orders' && <Orders />}
        {g.tab === 'fleet' && <Fleet />}
        {g.tab === 'routine' && <Routine />}
        {g.tab === 'build' && <Build />}
        {g.tab === 'log' && <Log />}
      </div>
    </aside>
  );
}

/** Places already joined by lanes, and the closest few that are not. The rest can wait. */
function inReach(): Set<string> {
  const s = game.sim;
  const g = s.graph();
  const seen = new Set([s.s.places[0].id]);
  const q = [...seen];
  while (q.length) {
    for (const e of g.verts.get(q.pop()!)?.edges ?? [])
      for (const o of [e.a, e.b])
        if (!seen.has(o)) {
          seen.add(o);
          q.push(o);
        }
  }
  const linked = s.s.places.filter((p) => seen.has(p.id));
  const d = (p: Place) => Math.min(...linked.map((l) => Math.hypot(l.x - p.x, l.y - p.y)));
  const out = new Set(linked.map((p) => p.id));
  const rest = s.s.places.filter((p) => !out.has(p.id)).sort((a, b) => d(a) - d(b));
  for (const p of rest.slice(0, linked.length < 2 ? 1 : 2)) out.add(p.id);
  return out;
}

function Orders() {
  const g = game;
  const s = g.sim;
  const [far, setFar] = useState(false);
  const sites = s.s.structs.filter((q) => q.state === 'supply');
  const reach = inReach();
  const src = (o: Order) => g.sourcesFor(o.node, o.good).length > 0;
  const rank = (o: Order) => (o.urgent ? 0 : 100) + (o.due - s.min) / 60;
  const list = [...s.s.orders].sort((a, b) => rank(a) - rank(b));
  const near = list.filter((o) => reach.has(o.node) && src(o));
  const none = list.filter((o) => reach.has(o.node) && !src(o));
  const away = list.filter((o) => !reach.has(o.node));
  return (
    <>
      {sites.map((st) => (
        <SiteCard key={st.id} s={st} />
      ))}
      {near.map((o) => (
        <OrderCard key={o.id} o={o} />
      ))}
      {!near.length && !sites.length && <p class="empty">Nobody in reach is short of anything you can bring.</p>}
      {none.length > 0 && <h4>No one on the network can spare these</h4>}
      {none.map((o) => (
        <OrderCard key={o.id} o={o} />
      ))}
      {away.length > 0 && (
        <button class="ghost" onClick={() => setFar(!far)}>
          {far ? 'Hide' : 'Show'} {away.length} from further away
        </button>
      )}
      {far && away.map((o) => <OrderCard key={o.id} o={o} />)}
    </>
  );
}

function OrderCard({ o }: { o: Order }) {
  const g = game;
  const p = g.sim.place(o.node)!;
  const src = g.sourcesFor(o.node, o.good, o.qty - o.done)[0];
  const way = Math.min(g.sim.due(o.node, o.good), o.qty - o.done);
  const left = o.due - g.sim.min;
  const on = g.draft?.order === o.id;
  return (
    <button class={`card ${on ? 'on' : ''} ${src ? '' : 'off'}`} onClick={() => (src ? g.openDraft(o.node, o.good, o.qty - o.done - way > 0 ? o.qty - o.done - way : o.qty - o.done, o.id) : g.select({ kind: 'place', id: o.node }, true))}>
      <span class="h">
        <b>{p.name}</b>
        <em class={o.late ? 'bad' : left < 240 ? 'warn' : ''}>{o.late ? 'late' : dur(left)}</em>
      </span>
      <span class="b">
        <Chip g={o.good} q={o.qty - o.done} />
        {o.urgent && !o.late && <em class="warn">urgent</em>}
      </span>
      <span class="f">
        {src ? `from ${src.name}` : 'no source yet'}
        {way > 0 && <i>{way} on the way</i>}
      </span>
    </button>
  );
}

function SiteCard({ s }: { s: Struct }) {
  const g = game;
  return (
    <div class={`card site ${g.draft?.dst === s.id ? 'on' : ''}`}>
      <button class="h" onClick={() => g.select({ kind: 'struct', id: s.id }, true)}>
        <b>{s.name}</b>
        <em>building site</em>
      </button>
      <SiteNeeds s={s} />
    </div>
  );
}
function SiteNeeds({ s }: { s: Struct }) {
  const g = game;
  const keys = Object.keys(s.need) as GoodId[];
  const open = keys.filter((k) => s.need[k]! - (s.got[k] ?? 0) - g.sim.due(s.id, k) > 0);
  return (
    <div class="needs">
      {open.length > 1 && (
        <button class="all" onClick={() => g.openDraft(s.id, null, 1)}>
          <span>Send a mixed load</span>
        </button>
      )}
      {(Object.keys(s.need) as GoodId[]).map((k) => {
        const got = s.got[k] ?? 0;
        const way = g.sim.due(s.id, k);
        const left = s.need[k]! - got - way;
        return (
          <button key={k} disabled={left <= 0} onClick={() => g.openDraft(s.id, k, left)}>
            <Chip g={k} />
            <span class="v">
              {got}/{s.need[k]}
              {way > 0 && <i> +{way}</i>}
            </span>
            <em>{left > 0 ? 'Send' : got >= s.need[k]! ? 'done' : 'on the way'}</em>
          </button>
        );
      })}
    </div>
  );
}

function Build() {
  const g = game;
  return (
    <>
      <button class={`card ${g.tool === 'draw' && !g.draft ? 'on' : ''}`} onClick={() => ((g.draft = null), g.tool === 'draw' ? g.cancelTool() : g.beginDraw())}>
        <span class="h">
          <b>Lane</b>
          <em>key R</em>
        </span>
        <span class="f">A route robots can use. Free. Click waypoints and it finds the way between them. Lanes join where they meet.</span>
      </button>
      {Object.values(STRUCTS).map((d) => (
        <button
          key={d.kind}
          class={`card ${g.tool === d.kind ? 'on' : ''}`}
          onClick={() => {
            g.draft = null;
            if (g.tool === d.kind) g.cancelTool();
            else {
              g.cancelTool();
              g.tool = d.kind as 'generator';
              g.poke();
            }
          }}
        >
          <span class="h">
            <b>{d.name}</b>
            <em>{dur(d.crew)}</em>
          </span>
          <span class="f">{d.blurb}</span>
          <span class="b costs">
            {(Object.keys(d.cost) as GoodId[]).map((k) => (
              <span key={k}>
                {d.cost[k]} {GOODS[k].name.toLowerCase()}
              </span>
            ))}
          </span>
        </button>
      ))}
      <p class="empty">Building is paid for in goods. Mark a site, then haul the materials to it.</p>
    </>
  );
}

function Log() {
  const s = game.sim;
  return (
    <>
      {[...s.s.log].reverse().slice(0, 80).map((l, i) => (
        <button key={s.s.log.length - i} class={`log ${l.kind}`} onClick={() => l.ref && game.locate(l.ref) && game.select({ kind: game.kindOf(l.ref), id: l.ref }, true)}>
          <em>
            {Math.floor(l.t / 1440) + 1} {clock(l.t)}
          </em>
          <span>
            {l.text}
            {l.n ? ` (${l.n} times)` : ''}
          </span>
        </button>
      ))}
      {!s.s.log.length && <p class="empty">Nothing has happened yet.</p>}
    </>
  );
}

function Right() {
  const g = game;
  if (g.draft) return <DraftPanel />;
  if (g.tool === 'draw' || g.tool === 'edit')
    return (
      <aside class="right">
        <button class="x" onClick={() => g.cancelTool()}>
          Cancel
        </button>
        <h3>{g.tool === 'edit' ? 'Change a lane' : 'New lane'}</h3>
        <p class="sub">Route it for</p>
        <div class="pick3">
          {ROBOT_TYPES.map((t) => (
            <button key={t} class={g.laneType === t ? 'on' : ''} title={ROBOTS[t].blurb} onClick={() => g.setLaneType(t)}>
              {ROBOTS[t].name}
            </button>
          ))}
        </div>
        {g.strokeInfo && <LineInfo />}
      </aside>
    );
  const s = g.sel;
  if (!s) return null;
  const sim = g.sim;
  const p = s.kind === 'place' && sim.place(s.id);
  if (p) return <PlacePanel p={p} />;
  const r = s.kind === 'robot' && sim.robot(s.id);
  if (r) return <RobotPanel r={r} />;
  const st = s.kind === 'struct' && sim.struct(s.id);
  if (st) return <StructPanel s={st} />;
  const l = s.kind === 'lane' && sim.lane(s.id);
  if (l && !l.retired) return <LanePanel l={l} />;
  return null;
}

function Close() {
  return (
    <button class="x" title="Close (Esc)" onClick={() => game.select(null)}>
      Close
    </button>
  );
}

function LineInfo() {
  const g = game;
  const i = g.strokeInfo!;
  const cap = batteryCap(g.draft?.robot ? g.sim.robot(g.draft.robot)! : { type: i.type, spare: false, cover: false });
  const b = i.survey.battery / cap;
  return (
    <>
      <p class="sub">
        For a {ROBOTS[i.type].name}, {i.load > 0.01 ? `${Math.round(i.load * 100)}% loaded` : 'empty'}
      </p>
      <div class="big3">
        <div>
          <b>{dur(i.survey.t)}</b>
          <span>
            {i.survey.km.toFixed(1)} km, up {Math.round(i.survey.climb)} m
          </span>
        </div>
        <div class={b > 0.9 ? 'bad' : b > 0.6 ? 'warn' : ''}>
          <b>{Math.round(b * 100)}%</b>
          <span>battery</span>
        </div>
        <div class={i.survey.fall > 0.25 ? 'bad' : i.survey.fall > 0.1 ? 'warn' : ''}>
          <b>{pct(i.survey.fall)}</b>
          <span>fall risk</span>
        </div>
      </div>
      <Reasons list={i.survey.reasons} />
      <div class="access">
        {ROBOT_TYPES.map((t) => (
          <span key={t} class={i.access[t] ? 'bad' : 'good'}>
            {ROBOTS[t].name}
            <em>{i.access[t] ? i.access[t].toLowerCase() : 'can pass'}</em>
          </span>
        ))}
      </div>
    </>
  );
}
function Reasons({ list }: { list: { text: string; tone: string }[] }) {
  return (
    <ul class="why">
      {list.map((r) => (
        <li key={r.text.split(',')[0]} class={r.tone}>
          {r.text}
        </li>
      ))}
      {!list.length && <li class="good">Open ground all the way</li>}
    </ul>
  );
}

function DraftPanel() {
  const g = game;
  const d = g.draft!;
  const sim = g.sim;
  const src = g.sourcesFor(d.dst, d.good, d.qty);
  const items = g.items();
  const r = d.robot ? sim.robot(d.robot) : null;
  const free = g.freeRobots();
  const max = g.maxQty();
  const need = g.needsLane();
  const pl = g.plan;
  const change = (f: () => void) => {
    const was = g.routeType();
    f();
    g.fit();
    g.replan();
    if (g.stroke && was !== g.routeType()) g.reroute();
    else g.measure();
    g.poke();
  };
  return (
    <aside class="right">
      <button class="x" onClick={() => ((g.draft = null), g.cancelTool())}>
        Cancel
      </button>
      <h3>
        {d.good ? GOODS[d.good].name : 'Mixed load'} for {sim.nameOf(d.dst)}
      </h3>
      <label class="fld">
        From
        <select value={d.src ?? ''} onChange={(e) => change(() => (d.src = (e.target as HTMLSelectElement).value))}>
          {src.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} {d.good ? `(${sim.spare(p.id, d.good)} spare)` : ''}
            </option>
          ))}
        </select>
      </label>
      <label class="fld">
        Robot
        <select value={d.robot ?? ''} onChange={(e) => change(() => (d.robot = (e.target as HTMLSelectElement).value))}>
          {!r && <option value="">None free right now</option>}
          {free.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name}, {Math.round((q.battery / batteryCap(q)) * 100)}%, {sim.nameOf(q.at!)}
            </option>
          ))}
        </select>
      </label>
      {r && !d.good && (
        <div class="mix">
          {items.map((i) => (
            <Chip key={i.good} g={i.good} q={i.qty} />
          ))}
          {!items.length && <span class="note">Nothing it needs can be spared here.</span>}
        </div>
      )}
      {r && d.good && <div class="fld qty">
        Crates
        <span>
          <button onClick={() => change(() => d.qty--)} disabled={d.qty <= 1}>
            -
          </button>
          <b>{d.qty}</b>
          <button onClick={() => change(() => d.qty++)} disabled={d.qty >= max}>
            +
          </button>
          <button onClick={() => change(() => (d.qty = 999))} disabled={d.qty >= max}>
            max {max}
          </button>
        </span>
      </div>}
      {r && (
        <div class="load">
          <Bar v={kgOf(g.items()) / payload(r)} tone="net" />
          <span>
            {kgOf(g.items())} of {Math.round(payload(r))} kg
          </span>
        </div>
      )}
      {!r && <p class="note warn">Every robot is out. Wait for one to come back, or assemble another in the Fleet tab.</p>}
      {need && r && (
        <>
          {g.strokeInfo ? <LineInfo /> : <p class="note">No lane joins these two yet.</p>}
          {g.tool !== 'draw' && (
            <button class="main" onClick={() => g.beginDraw()}>
              Lay a lane
            </button>
          )}
        </>
      )}
      {!need && r && pl && (
        <>
          <div class="big3">
            <div>
              <b>{pl.toDst ? dur(pl.time) : '--'}</b>
              <span>to delivery</span>
            </div>
            <div class={pl.ok ? (pl.left / pl.cap < 0.35 ? 'warn' : '') : 'bad'}>
              <b>{pl.toDst ? `${Math.round((pl.left / pl.cap) * 100)}%` : '--'}</b>
              <span>battery on arrival</span>
            </div>
            <div class={pl.fall > 0.25 ? 'bad' : pl.fall > 0.1 ? 'warn' : ''}>
              <b>{pl.toDst ? pct(pl.fall) : '--'}</b>
              <span>fall risk</span>
            </div>
          </div>
          {pl.why && <p class="note bad">{pl.why}</p>}
          {pl.ok && pl.stops > 0 && <p class="note">{pl.stops === 1 ? 'One charging stop' : `${pl.stops} charging stops`} on the way.</p>}
          {g.planSurvey && <Reasons list={g.planSurvey.reasons} />}
          <button class="main send" disabled={!pl.ok} onClick={() => g.send()}>
            Send
          </button>
          {!pl.ok && pl.toDst && (
            <button class="ghost" onClick={() => g.send(true)}>
              Send anyway
            </button>
          )}
          <button class="ghost" onClick={() => (g.tool === 'draw' ? g.cancelTool() : g.beginDraw())}>
            {g.tool === 'draw' ? 'Stop laying a lane' : 'Lay another lane'}
          </button>
          {standingOpen(sim) && knows(sim, d.dst) && d.src && (
            <button class="ghost" onClick={() => g.openStanding(d.src!, d.dst)}>
              Make this a standing order
            </button>
          )}
        </>
      )}
    </aside>
  );
}

function PlacePanel({ p }: { p: Place }) {
  const g = game;
  const sim = g.sim;
  const d = PLACE_DEFS.find((q) => q.key === p.key)!;
  const here = sim.s.robots.filter((r) => r.at === p.id);
  const waitDock = here.filter((r) => r.wait.startsWith('Waiting for a loading')).length;
  const waitBay = here.filter((r) => r.wait.startsWith('Waiting for a charging')).length;
  return (
    <aside class="right">
      <Close />
      <h3>{p.name}</h3>
      <p class="sub">{d.blurb}</p>
      <Row k={p.joined ? 'Trust' : `Trust, joins at ${d.joinAt}`}>
        {Math.floor(p.trust)} <Bar v={p.trust / 100} tone="net" mark={p.joined ? undefined : d.joinAt / 100} />
      </Row>
      <Row k="Supply">
        {Math.round(p.sat * 100)}% <Bar v={p.sat} />
      </Row>
      <Row k="Size">
        {p.size.toFixed(2)} <span class="dim">{!p.joined ? 'steady' : p.sat > 0.6 ? 'growing' : p.sat < 0.56 ? 'shrinking' : 'steady'}</span>
      </Row>
      <h4>Needs</h4>
      <button class="ghost" onClick={() => (g.sourcesFor(p.id, null).length ? g.openDraft(p.id, null, 1) : g.say('Nothing it needs can be spared right now'))}>
        Send a mixed load of what it lacks most
      </button>
      {(Object.keys(d.uses) as GoodId[]).map((k) => {
        const have = p.stock[k] ?? 0;
        const t = sim.target(p, k);
        const days = have / Math.max(0.01, usage(p, k) * 0.65 * (p.joined ? 1 : 0.35));
        const way = sim.due(p.id, k);
        return (
          <button key={k} class="stockrow" title="Send some" onClick={() => (g.sourcesFor(p.id, k).length ? g.openDraft(p.id, k, Math.max(1, t - have - way)) : g.say(`No connected place can spare ${GOODS[k].name.toLowerCase()}`))}>
            <Chip g={k} />
            <span class="v">
              {Math.floor(have)}
              {way > 0 && <i> +{way}</i>}
            </span>
            <Bar v={have / t} />
            <em class={days < 0.3 ? 'bad' : days < 0.8 ? 'warn' : ''}>{have < 0.5 ? 'out' : `${days.toFixed(1)} days`}</em>
          </button>
        );
      })}
      <h4>
        Makes {inputFactor(p) < 0.85 && <em class="warn">held back by {d.needs.filter((k) => (p.fill[k] ?? 1) < 0.85).map((k) => GOODS[k].name.toLowerCase()).join(' and ')}</em>}
      </h4>
      {(Object.keys(d.makes) as GoodId[]).map((k) => (
        <div key={k} class="stockrow">
          <Chip g={k} />
          <span class="v">{Math.floor(p.stock[k] ?? 0)}</span>
          <Bar v={(p.stock[k] ?? 0) / storeCap(p, k)} tone="net" />
          <em>{Math.round(output(p, k))} a day</em>
        </div>
      ))}
      {!p.joined && <p class="note">Goods can be collected here once it joins the network.</p>}
      {standingOpen(sim) && knows(sim, p.id) && (
        <button class="ghost" onClick={() => g.openStanding(p.id === 'p0' ? undefined : 'p0', p.id === 'p0' ? undefined : p.id)}>
          New standing order here
        </button>
      )}
      {p.joined && (
        <p class="note">
          {p.docks} loading docks{waitDock > 0 && <b class="warn">, {waitDock} waiting</b>}
          {p.kind === 'city' && (
            <>
              , {p.bays} charging bays{waitBay > 0 && <b class="warn">, {waitBay} waiting</b>}, {p.benches} repair benches
            </>
          )}
          . {here.length} robots here.
        </p>
      )}
    </aside>
  );
}

function RobotPanel({ r }: { r: Robot }) {
  const g = game;
  const sp = ROBOTS[r.type];
  const st = robotStatus(r);
  const cap = batteryCap(r);
  const kit = (sv: boolean, cv: boolean) => {
    const e = setKit(g.sim, r.id, sv, cv);
    if (e) g.say(e, 'bad');
    g.poke();
  };
  return (
    <aside class="right">
      <Close />
      <h3>{r.name}</h3>
      <p class="sub">
        {sp.name}. {sp.blurb}
      </p>
      <p class={`status ${st.tone}`}>{st.text}</p>
      {r.state === 'stranded' && !r.rescuer && (
        <button
          class="main"
          onClick={() => {
            const e = rescue(g.sim, r.id);
            g.say(e || `Help is on its way to ${r.name}`, e ? 'bad' : 'good');
          }}
        >
          Send help
        </button>
      )}
      <Row k="Battery">
        {Math.round((r.battery / cap) * 100)}% <Bar v={r.battery / cap} />
      </Row>
      <Row k="Condition">
        {Math.round(r.cond)}% <Bar v={r.cond / 100} />
      </Row>
      <Row k="Cargo">
        {r.cargo.length ? r.cargo.map((c) => <Chip key={c.good} g={c.good} q={c.qty} />) : <span class="dim">empty</span>}
      </Row>
      {r.cargo.length > 0 && (
        <Row k="Cargo condition">
          {Math.round(r.quality * 100)}% <Bar v={r.quality} />
        </Row>
      )}
      <Row k="Carried so far">
        {num(r.hauled)} crates, {(r.odo / 10).toFixed(0)} km
      </Row>
      {standingOpen(g.sim) && (
        <Row k="Group">
          <select value={r.group ?? ''} onChange={(e) => (setGroup(g.sim, [r.id], (e.target as HTMLSelectElement).value || null), g.poke())}>
            <option value="">None, by hand only</option>
            {g.sim.s.groups.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>
        </Row>
      )}
      <h4>Loadout{r.group ? ' (set by its group)' : ''}</h4>
      <label class="tick">
        <input type="checkbox" checked={r.spare} onChange={() => kit(!r.spare, r.cover)} /> Spare battery: half as much range again, less room
      </label>
      <label class="tick">
        <input type="checkbox" checked={r.cover} onChange={() => kit(r.spare, !r.cover)} /> Rain cover: keeps timefall off cargo, a little heavier
      </label>
      <button
        class="ghost"
        onClick={() => {
          const e = recall(g.sim, r.id);
          if (e) g.say(e, 'bad');
          g.poke();
        }}
      >
        {r.job ? 'Call it off and return' : 'Return to base'}
      </button>
    </aside>
  );
}

function StructPanel({ s }: { s: Struct }) {
  const g = game;
  const users = g.sim.s.robots.filter((r) => r.state === 'charge' && !r.at && Math.hypot(r.x - s.x, r.y - s.y) < 9.5);
  const wait = users.filter((r) => r.wait).length;
  return (
    <aside class="right">
      <Close />
      <h3>{s.name}</h3>
      {s.state === 'supply' && (
        <>
          <p class="sub">A Portable Chiral Constructor is anchored here. It needs its materials before the crew can start.</p>
          <SiteNeeds s={s} />
        </>
      )}
      {s.state === 'build' && (
        <Row k="Crew at work">
          <Bar v={s.progress} tone="good" />
        </Row>
      )}
      {s.state === 'done' && (
        <>
          <p class="sub">{STRUCTS.generator.blurb}</p>
          <Row k="Charging now">
            {users.length - wait} of 4{wait > 0 && <b class="warn">, {wait} waiting</b>}
          </Row>
          {wait > 1 && <p class="note warn">Busy spot. A second generator nearby would clear the queue.</p>}
        </>
      )}
      <button
        class="ghost"
        onClick={() => {
          removeStruct(g.sim, s.id);
          g.select(null);
        }}
      >
        {s.state === 'done' ? 'Take it down' : 'Cancel this site'}
      </button>
    </aside>
  );
}

function LanePanel({ l }: { l: Lane }) {
  const g = game;
  const acc = laneAccess(g.sim, l);
  const on = g.sim.s.robots.filter((r) => r.legs[0]?.lane === l.id && !r.at).length;
  return (
    <aside class="right">
      <Close />
      <h3>{l.name}</h3>
      <p class="sub">
        {(laneLen(l) / 10).toFixed(1)} km. {on} robots on it now.
      </p>
      <div class="access">
        {ROBOT_TYPES.map((t) => (
          <span key={t} class={acc[t] ? 'bad' : 'good'}>
            {ROBOTS[t].name}
            <em>{acc[t] ? acc[t].toLowerCase() : 'can pass'}</em>
          </span>
        ))}
      </div>
      <button class="ghost" onClick={() => g.beginEdit(l.id)}>
        Change part of it
      </button>
      <button class="ghost" onClick={() => (closeLane(g.sim, l.id, !l.closed), g.poke())}>
        {l.closed ? 'Open it again' : 'Close it to traffic'}
      </button>
      <button class="ghost" onClick={() => (removeLane(g.sim, l.id), g.select(null))}>
        Remove
      </button>
    </aside>
  );
}

function Alerts() {
  const g = game;
  const list = alerts(g.sim);
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const show = all ? list : list.slice(0, 3);
  return (
    <div class="alerts">
      {show.map((a) => (
        <button
          key={a.key}
          class={a.tone}
          onClick={() => {
            if (a.key === 'cap' || a.key === 'st+') g.tab = 'fleet';
            else if (a.key === 'idle') g.tab = 'routine';
            if (a.ref) g.select({ kind: g.kindOf(a.ref), id: a.ref }, true);
            g.poke();
          }}
        >
          <b>{a.text}</b>
          <span>{a.fix}</span>
        </button>
      ))}
      {list.length > 3 && (
        <button class="more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `${list.length - 3} more`}
        </button>
      )}
    </div>
  );
}

function Coach() {
  const c = coach();
  if (!c) return null;
  return <div class={`coach ${c.tone ?? ''}`}>{c.text}</div>;
}
function Toast() {
  const t = game.toast;
  if (!t || performance.now() - t.at > 4200) return null;
  return <div class={`toast ${t.tone}`}>{t.text}</div>;
}

function Menu() {
  const g = game;
  return (
    <div class="modal" onClick={(e) => e.target === e.currentTarget && ((g.menu = false), g.poke())}>
      <div class="sheet">
        <h2>Strand Freight</h2>
        <p class="sub">Region {g.sim.s.seed}. The game saves itself in this browser every 30 seconds.</p>
        <button class="main" onClick={() => ((g.menu = false), g.poke())}>Back to the map</button>
        <button onClick={() => g.save(false)}>Save now</button>
        <button onClick={() => ((g.help = true), (g.menu = false), g.poke())}>How it works</button>
        <button onClick={() => ((g.sound = !g.sound), wake(), g.savePrefs(), g.poke())}>Sound: {g.sound ? 'on' : 'off'}</button>
        <button onClick={() => (g.save(), (g.screen = 'title'), (g.menu = false), g.poke())}>Save and go to title</button>
        <p class="legal">Unofficial fan project, not affiliated with or endorsed by Kojima Productions or the rights holders.</p>
      </div>
    </div>
  );
}

function Help() {
  return (
    <div class="modal" onClick={(e) => e.target === e.currentTarget && ((game.help = false), game.poke())}>
      <div class="sheet wide">
        <h2>How it works</h2>
        <dl>
          <dt>Lanes</dt>
          <dd>Click a start, any waypoints, then where to finish. The route between them suits the robot you picked. Lines packed together are steep ground.</dd>
          <dt>Standing orders</dt>
          <dd>Once a settlement joins, put robots in a group and give the group standing orders. It hauls whatever the two ends need from each other.</dd>
          <dt>Trust</dt>
          <dd>Deliver what a place asks for and it comes to trust you. With enough trust it joins the chiral network, and you can collect goods there.</dd>
          <dt>Power</dt>
          <dd>Robots charge at bases, and at generators you build beside lanes. A robot will not set off if it could not reach a charger afterwards.</dd>
          <dt>Controls</dt>
          <dd>Drag to move, scroll or pinch to zoom, Space to pause, 1 to 4 for speed, R to lay a lane, Backspace to take back a waypoint, Esc to back out.</dd>
        </dl>
        <button class="main" onClick={() => ((game.help = false), game.poke())}>Got it</button>
      </div>
    </div>
  );
}
