import { useState } from 'preact/hooks';
import { DOCK, game, SPEEDS, type Tab } from '../game';
import { flows } from '../sim/flow';
import { GOODS, type GoodId } from '../sim/goods';
import { isFree } from '../sim/robots';
import { wake } from './audio';
import { clock, Close, Figs, Key, num, Row, useGame } from './bits';
import { BotTray } from './bot';
import { CentrePanel } from './centre';
import { coach } from './coach';
import { Fleet, FleetFoot } from './fleet';
import { Good, Ic, type IconName, Mark } from './icons';
import { Log, Orders } from './orders';
import { GoodPanel, LanePanel, PlacePanel } from './place';
import { RobotPanel } from './robot';
import { Routine, RoutineFoot } from './routine';
import { LaneTray, NoteTray, SendTray } from './send';
import { BtPanel, CampPanel, Lenses, Timefall } from './wild';
import { BuildTray, RailPanel, StructPanel, TrainPanel } from './works';

export function App() {
  const g = useGame();
  if (g.error)
    return (
      <div class="modal">
        <div class="box">
          <h2>Something broke</h2>
          <p>The game hit an error it could not get past. Your last autosave is untouched.</p>
          <pre>{g.error.slice(0, 600)}</pre>
          <button class="go" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  if (g.screen === 'title') return <Title />;
  const t = g.tray();
  return (
    <>
      <div class="veil" />
      <Top />
      <Dock />
      {g.tab && <Drawer />}
      <Signals />
      {!t && !g.finale && <Inspector />}
      {t === 'send' && <SendTray />}
      {t === 'lane' && <LaneTray />}
      {t === 'build' && <BuildTray />}
      {t === 'note' && <NoteTray />}
      {t === 'bot' && <BotTray />}
      {!t && g.finale && <Finale />}
      {!g.finale && <Moment />}
      <Base />
      {g.menu && <Menu />}
      {g.help && <Help />}
    </>
  );
}

function Title() {
  const g = useGame();
  const [seed, setSeed] = useState('');
  const [sure, setSure] = useState<'' | 'mine' | 'bot'>('');
  const t = seed.trim();
  const typed = t === '' ? null : [...t].reduce((a, c) => (/^\d+$/.test(t) ? +t : (a * 31 + c.charCodeAt(0)) >>> 0), 7) >>> 0;
  const go = () => {
    // There is one save, so a new network takes the place of the old one.
    if (g.hasSave() && sure !== 'mine') return setSure('mine');
    wake();
    g.start(typed ?? Math.floor(Math.random() * 1e6));
  };
  return (
    <div class="title">
      <div class="wrap">
        <h1>Strand Freight</h1>
        <p class="lede">The land is cut to pieces. You have three robots, a scanner, and a region of places that need things. Find the ways between them.</p>
        <div class="acts">
          {g.hasSave() && (
            <button class="go" onClick={() => (wake(), g.load())}>
              Continue
            </button>
          )}
          <button class={g.hasSave() ? 'pl' : 'go'} onClick={go}>
            {sure === 'mine' ? 'Replace the saved one' : 'New network'}
          </button>
          <label class="seed">
            Region seed
            <input value={seed} placeholder="random" maxLength={18} onInput={(e) => setSeed((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
          </label>
        </div>
        {g.hasOld() && (
          <button class="botplay" onClick={() => (wake(), g.bringOver())}>
            <b>Bring your network over from version 1</b>
            <span>It makes a copy. The network in version 1 stays as it is.</span>
          </button>
        )}
        <button class="botplay" onClick={() => (typed !== null && g.hasSave('bot') && sure !== 'bot' ? setSure('bot') : (wake(), g.watchBot(typed)))}>
          <b>{typed !== null && g.hasSave('bot') ? (sure === 'bot' ? 'Replace the network the bot has' : 'Watch a bot play this region') : g.hasSave('bot') ? 'Go back to the bot' : 'Watch a bot play'}</b>
          <span>It builds a network of its own and says why it does what it does. It keeps going behind other tabs, and you can take over at any time.</span>
        </button>
        <p class="legal">
          This is version 2. <a href="../">Version 1</a> is still there, with saved networks of its own.
        </p>
        <p class="legal">Unofficial, non-commercial fan project. Not affiliated with or endorsed by Kojima Productions or the rights holders. Art, robots, interface, sound and writing are original.</p>
      </div>
    </div>
  );
}

// The frame around the map -----------------------------------------------------------------------

let strip: { at: string; list: { g: GoodId; days: number; soon: number; first: string; used: number; dry: number; of: number }[] } = { at: '', list: [] };
/** Days of stock for every good, worked out once per game quarter hour. */
function stocks() {
  const s = game.sim;
  const at = `${s.s.seed}/${Math.floor(s.min / 15)}/${s.version}`;
  if (strip.at !== at) strip = { at, list: flows(s).map((f) => ({ g: f.good, days: f.days, soon: f.users[0]?.days ?? 0, first: f.users[0]?.p.name ?? '', used: f.used, dry: f.users.filter((u) => u.days < 0.5).length, of: f.users.length })) };
  return strip.list;
}

function Top() {
  const g = game;
  const s = g.sim.s;
  const joined = s.places.filter((p) => p.joined && !p.dc).length;
  const loaded = s.robots.filter((r) => r.cargo.length).length;
  const free = s.robots.filter(isFree).length;
  const n = s.robots.length;
  // Those in assembly take up room too.
  const yard = s.places.reduce((k, p) => k + p.yard.length, 0);
  return (
    <header class="top">
      <button class="mark" title="Menu (M)" aria-label="Menu" onClick={() => ((g.menu = !g.menu), g.poke())}>
        <Mark />
      </button>
      <div class="time">
        <b>Day {g.sim.day}</b>
        <span>{clock(g.sim.min)}</span>
      </div>
      <div class="speed" role="group" aria-label="Speed">
        {SPEEDS.map((v, i) => (
          <button key={v} class={g.speed === v ? 'on' : ''} title={v ? `${v} times speed (${i})` : 'Pause (Space)'} aria-label={v ? `${v} times speed` : 'Pause'} onClick={() => g.setSpeed(v)}>
            {v ? `${v}x` : 'II'}
          </button>
        ))}
      </div>
      <div class="who" role="group" aria-label="Who plays">
        <button class={g.botOn ? '' : 'on'} title="You run this network (X)" onClick={() => g.botOn && g.toggleBot()}>
          You
        </button>
        <button class={g.botOn ? 'on' : ''} title="A bot runs this network until you take over (X)" onClick={() => !g.botOn && g.toggleBot()}>
          Bot
        </button>
      </div>
      <div class="goods">
        <span class="cap">
          Days
          <br />
          in stock
        </span>
        {stocks().map(({ g: k, days, soon, first, used, dry, of }) => (
          <button
            key={k}
            class={`gd ${used ? '' : 'idle'} ${used && days < 1 ? 'low' : ''} ${g.sel?.kind === 'good' && g.sel.id === k ? 'on' : ''}`}
            title={used ? `${GOODS[k].name}: ${days.toFixed(1)} days in stock on average. ${dry ? `${dry} of the ${of} places that use it ${dry > 1 ? 'have' : 'has'} next to none, ${first} least` : `${first} has the least, ${soon.toFixed(1)} days`}` : `${GOODS[k].name}: nobody connected needs it yet`}
            aria-label={GOODS[k].name}
            onClick={() => g.select(g.sel?.id === k ? null : { kind: 'good', id: k })}
          >
            <Good g={k} />
            <b>{used ? (days > 9 ? '9+' : days.toFixed(1)) : ''}</b>
            <i>
              {Array.from({ length: used ? of : 0 }, (_, i) => (
                <u key={i} class={i < dry ? 'out' : ''} />
              ))}
            </i>
          </button>
        ))}
      </div>
      <button class="fm" title={`${loaded} loaded, ${n - loaded - free} on the way empty or held up, ${free} free${yard ? `, ${yard} in assembly` : ''}. Bridges allows ${g.sim.fleetCap()}`} onClick={() => ((g.fleetView = 'cells'), g.tab !== 'fleet' && g.toggleTab('fleet'), g.poke())}>
        <b>
          {n + yard}/{g.sim.fleetCap()}
        </b>
        <em>robots</em>
        <i>
          <u style={{ flex: loaded || 0.001 }} />
          <u class="b" style={{ flex: n - loaded - free || 0.001 }} />
          <u class="c" style={{ flex: free || 0.001 }} />
        </i>
      </button>
      <p class="nw" title="Places on the chiral network">
        <b>
          {joined}/{s.places.filter((p) => !p.dc).length}
        </b>
        <em>connected</em>
      </p>
    </header>
  );
}

const TABS: [Tab, string, string][] = [
  ['orders', 'Orders', 'O'],
  ['fleet', 'Fleet', 'F'],
  ['routine', 'Standing', 'T'],
  ['log', 'Log', 'L'],
];
function Dock() {
  const g = game;
  const s = g.sim.s;
  const count: Partial<Record<Tab, number>> = { orders: s.orders.length, fleet: s.robots.filter(isFree).length };
  const button = (k: string, name: string, key: string, on: boolean, f: () => void, n = 0, tip = '') => (
    <button key={k} class={on ? 'on' : ''} aria-pressed={on} title={`${name} (${key})${tip}`} onClick={f}>
      <Ic k={k as IconName} s={24} />
      {name}
      {n > 0 && <em>{n}</em>}
    </button>
  );
  const tabs = TABS.map(([k, n, key]) => button(k, n, key, g.tab === k, () => g.toggleTab(k), count[k], k === 'fleet' ? ', free robots' : ''));
  tabs.splice(3, 0, button('build', 'Build', 'B', g.tray() === 'build', () => g.toggleBuild()));
  return (
    <nav class="dock" style={{ width: DOCK }}>
      {tabs}
    </nav>
  );
}

function Drawer() {
  const g = game;
  const name = { orders: 'Orders', fleet: 'Fleet', routine: 'Standing orders', log: 'Log' }[g.tab!];
  return (
    <aside class="draw" key={g.tab}>
      <header>
        <h2>{name}</h2>
        <Close f={() => g.toggleTab(g.tab!)} />
      </header>
      <div class="body">
        {g.tab === 'orders' && <Orders />}
        {g.tab === 'fleet' && <Fleet />}
        {g.tab === 'routine' && <Routine />}
        {g.tab === 'log' && <Log />}
      </div>
      {g.tab === 'fleet' && <FleetFoot />}
      {g.tab === 'routine' && <RoutineFoot />}
    </aside>
  );
}

/** What needs attention, worst first, one line each. */
function Signals() {
  const g = game;
  const list = g.alerts();
  if (!list.length) return null;
  const show = g.tray() ? 1 : 3;
  const rest = list.length - show;
  return (
    <div class={`sigs ${g.tab ? 'in' : ''}`}>
      {list.slice(0, show).map((a) => (
        <button key={a.key} class={`sig ${a.tone}`} title={a.fix} onClick={() => g.openAlert(a)}>
          <i />
          <b>{a.text}</b>
          <span>{a.tag}</span>
        </button>
      ))}
      {(rest > 0 || list.length > 1) && (
        <button class="cap" onClick={() => g.nextSignal()}>
          {rest > 0 ? `${rest} more, ` : ''}N for the next
        </button>
      )}
    </div>
  );
}

function Inspector() {
  const g = game;
  const s = g.sel;
  if (!s) return null;
  const sim = g.sim;
  switch (s.kind) {
    case 'good':
      return <GoodPanel key={s.id} id={s.id as GoodId} />;
    case 'robot': {
      const r = sim.robot(s.id);
      return r ? <RobotPanel key={r.id} r={r} /> : null;
    }
    case 'lane': {
      const l = sim.lane(s.id);
      return l && !l.retired ? <LanePanel key={l.id} l={l} /> : null;
    }
    case 'rail': {
      const w = sim.rail(s.id);
      return w ? <RailPanel key={w.id} l={w} /> : null;
    }
    case 'train': {
      const t = sim.train(s.id);
      return t ? <TrainPanel key={t.id} t={t} /> : null;
    }
    case 'camp': {
      const c = sim.s.wild.camps.find((q) => q.id === s.id);
      return c ? <CampPanel key={c.id} c={c} /> : null;
    }
    case 'bt':
      return sim.s.wild.bts.some((b) => b.id === s.id) ? <BtPanel key={s.id} id={s.id} /> : null;
    default: {
      const p = sim.place(s.id);
      if (p) return p.dc ? <CentrePanel key={p.id} p={p} /> : <PlacePanel key={p.id} p={p} />;
      const st = sim.struct(s.id);
      return st ? <StructPanel key={st.id} s={st} /> : null;
    }
  }
}

/** Map layers, one line of what to do or what just happened, and the hours ahead. */
function Base() {
  const g = game;
  const t = g.toast;
  const said = t && performance.now() - t.at < (t.back ? 14000 : 4200) ? t : null;
  const c = coach();
  return (
    <footer class="base">
      <Lenses />
      {!said && c?.go ? (
        <button class="msg goal" title="Show it on the map" onClick={() => g.select({ kind: 'place', id: c.go! }, true)}>
          {c.text}
        </button>
      ) : (
        <p class={`msg ${said ? said.tone : (c?.tone ?? '')}`} role="status">
          {said?.text ?? c?.text}
        </p>
      )}
      {said?.back && (
        <button
          class="undo"
          onClick={() => {
            const f = said.back!;
            g.toast = null;
            f();
          }}
        >
          Undo
        </button>
      )}
      <Timefall />
    </footer>
  );
}

/** A place joining is what the game is about, so it gets a moment of its own. Nothing stops for it. */
function Moment() {
  const m = game.moment;
  if (!m || performance.now() - m.at > 6500) return null;
  return (
    <div class={`moment ${m.bad ? 'bad' : ''}`} key={m.at} role="status">
      <b>{m.title}</b>
      <span>{m.text}</span>
    </div>
  );
}

/** The day the last place joins. The game goes on behind it. */
function Finale() {
  const g = game;
  const s = g.sim.s;
  const km = s.lanes.filter((l) => !l.retired).reduce((n, l) => n + (l.pts.length / 2 - 1) * l.step, 0) / 10;
  const last = s.places.filter((p) => !p.dc).reduce((a, b) => ((s.milestones[b.key] ?? 0) >= (s.milestones[a.key] ?? 0) ? b : a));
  return (
    <section class="tray fin">
      <h2>The region is one network</h2>
      <p>
        {last.name} was the last to join. Nobody out here is on their own any more. They will grow from now on, and each day they will ask for more than the day before.
      </p>
      <Figs
        list={[
          { v: String(g.sim.day), k: 'days' },
          { v: num(s.stats.delivered), k: 'crates delivered' },
          { v: num(s.robots.reduce((a, r) => a + r.odo, 0) / 10), k: 'km walked' },
          { v: num(km), k: 'km of lanes' },
          { v: String(s.robots.length), k: 'robots' },
        ]}
      />
      <button class="go big" onClick={() => g.endFinale()}>
        Keep it running <Key k="Enter" />
      </button>
    </section>
  );
}

// Menu and help ----------------------------------------------------------------------------------

function Menu() {
  const g = game;
  const [sure, setSure] = useState(false);
  const s = g.sim.s;
  const joined = s.places.filter((p) => p.joined && !p.dc);
  const trust = joined.reduce((a, p) => a + p.trust, 0) / Math.max(1, joined.length);
  return (
    <div class="modal" onClick={(e) => e.target === e.currentTarget && ((g.menu = false), g.poke())}>
      <div class="box">
        <h2>Strand Freight</h2>
        <Row k="Region seed">{s.seed}</Row>
        <Row k="Crates delivered">{num(s.stats.delivered)}</Row>
        <Row k="Average trust">{Math.round(trust)}</Row>
        <p class="hint">The game saves itself in this browser every 30 seconds.</p>
        <button class="go" onClick={() => ((g.menu = false), g.poke())}>
          Back to the map
        </button>
        <button onClick={() => g.save(false)}>Save now</button>
        {g.slot === 'bot' && <button onClick={() => (sure ? g.watchBot(Math.floor(Math.random() * 1e6)) : setSure(true))}>{sure ? 'Replace this network' : 'Give the bot a new region'}</button>}
        <button onClick={() => ((g.help = true), (g.menu = false), g.poke())}>How it works</button>
        <button onClick={() => ((g.sound = !g.sound), wake(), g.savePrefs(), g.poke())}>Sound: {g.sound ? 'on' : 'off'}</button>
        <button onClick={() => ((g.music = !g.music), g.savePrefs(), g.poke())}>Music: {g.music ? 'on' : 'off'}</button>
        <button onClick={() => (g.save(), (g.screen = 'title'), (g.menu = false), g.poke())}>Save and go to title</button>
        <p class="legal">Unofficial fan project, not affiliated with or endorsed by Kojima Productions or the rights holders.</p>
      </div>
    </div>
  );
}

const HELP: [string, string][] = [
  ['Lanes', 'Click a start, any waypoints, then where to finish. The route between them suits the robot you picked. Rest the pointer on the end to see other ways, where there are any worth taking. Lines packed together are steep ground.'],
  ['Standing orders', 'Once a settlement joins, put robots in a group and give the group standing orders. It hauls whatever the two ends need from each other.'],
  ['Trust', 'Deliver what a place asks for and it comes to trust you. With enough trust it joins the chiral network, and you can collect goods there.'],
  ['Shortages', 'The figures along the top are days in stock. Click one to see who makes it, who runs out first, and what would help. When too little is made, expand a place that makes it.'],
  ['Promises', 'Places that trust you ask for something large, two at a time. Promise one and haul what it takes in time, and the region has it for good.'],
  ['Power', 'Robots charge at bases, and at generators you build beside lanes. The form warns you when a robot could not reach a charger afterwards. Sent anyway it can end up stranded, until help or a generator gets to it.'],
  ['Building', 'Roads, bridges and track are built from goods your robots haul to each site. Trains need track from base to base with generators beside it.'],
  ['Centres', 'A distribution centre holds goods close to the places that need them. Build one on a lane, then use Connect places on it.'],
  ['Timefall', 'It ages cargo, robots and everything you build. The line at the bottom right shows the next 20 hours, and it is exact.'],
  ['MULEs and BTs', 'MULEs steal cargo near their camps and follow the traffic. Beached Things (BTs) leave robots alone, but crews cannot work among them.'],
];
const KEYS: [string, string][] = [
  ['Space', 'pause'], ['1 to 4', 'speed'], ['N', 'next thing that needs you'], ['Esc', 'back out'], ['Enter', 'send or confirm'], ['Backspace', 'take back a waypoint'],
  ['O F T L', 'orders, fleet, standing, log'], ['B', 'build'], ['R G H', 'lane, generator, shelter'], ['P J', 'road, bridge'], ['C K', 'centre, track'], ['E', 'send supplies'], ['V', 'follow a robot'], ['W A S D', 'move the map'], ['X', 'hand over to the bot, or take over'], ['M', 'menu'],
];
function Help() {
  const shut = () => ((game.help = false), game.poke());
  return (
    <div class="modal" onClick={(e) => e.target === e.currentTarget && shut()}>
      <div class="box wide">
        <header>
          <h2>How it works</h2>
          <Close f={shut} />
        </header>
        <dl>
          {HELP.map(([k, t]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{t}</dd>
            </div>
          ))}
        </dl>
        <ul class="keys">
          {KEYS.map(([k, t]) => (
            <li key={k}>
              <kbd>{k}</kbd> {t}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
