import { useState } from 'preact/hooks';
import { game, type Tool } from '../game';
import { offLane } from '../sim/alerts';
import { paveGain, planPave, STRUCTS } from '../sim/build';
import { centreCost, FIRST } from '../sim/centre';
import { removeStruct } from '../sim/commands';
import { cutOff } from '../sim/dispatch';
import { pct } from '../sim/explain';
import { GOODS, kgOf, type GoodId, type Stock } from '../sim/goods';
import { buildTrain, isOpen, isStation, laid, planRail, profile, RAIL_FEED, railSide, railTime, removeRail, TRAIN_BUILD, TRAIN_COST, TRAIN_KG, TRAINS_PER_LINE } from '../sim/rail';
import { ROBOTS } from '../sim/robotTypes';
import type { Lane, RailLine, Struct, Train } from '../sim/types';
import { sfx } from './audio';
import { Bar, Chip, Close, Costs, dur, Figs, Key, low, many, num, Row, Sheet, Why } from './bits';
import { CentreTool } from './centre';
import { Good, ToolArt } from './icons';
import { SectionView } from './section';
import { RainNote } from './wild';

const TOOLS: { t: Tool; key: string; name: string; note: string; text: string; cost?: Stock }[] = [
  { t: 'draw', key: 'R', name: 'Lane', note: 'free', text: 'A route robots can use. Click where it starts and where it goes, and it finds the way between.' },
  { t: 'generator', key: 'G', name: 'Generator', note: dur(STRUCTS.generator.crew), text: STRUCTS.generator.blurb, cost: STRUCTS.generator.cost },
  { t: 'shelter', key: 'H', name: 'Shelter', note: dur(STRUCTS.shelter.crew), text: STRUCTS.shelter.blurb, cost: STRUCTS.shelter.cost },
  { t: 'road', key: 'P', name: 'Road', note: 'by length', text: 'Paves a lane. Faster, kinder to robots, and gentler to climb, so Coursers can use it. Each 2.4 km takes:', cost: { ceramics: 12, resins: 6 } },
  { t: 'bridge', key: 'J', name: 'Bridge', note: 'by length', text: 'Carries any robot over a river dry. Point at a crossing to see what it takes.' },
  { t: 'dc', key: 'C', name: 'Centre', note: 'you choose', text: 'Storage, docks, charging and repair away from the cities. Robots make shorter trips, and track can end at one.', cost: centreCost(FIRST) },
  { t: 'rail', key: 'K', name: 'Track', note: 'by length', text: 'Trains move six tonnes at a time. Track needs gentle ground and power beside it.' },
];

/** Whether the network can spare what something takes, and who would haul it. */
function Supply({ need }: { need: Stock }) {
  const sim = game.sim;
  const keys = Object.keys(need) as GoodId[];
  if (!keys.length) return null;
  const spare = (k: GoodId) => sim.s.places.reduce((n, p) => n + (p.joined ? sim.spare(p.id, k) : 0), 0);
  const lack = keys.filter((k) => spare(k) < need[k]!);
  const crew = sim.s.groups.find((q) => q.build);
  return (
    <p class="hint">
      {lack.length ? <span class="bad">The network cannot spare enough {lack.map(low).join(' or ')} yet. </span> : 'The network can spare it. '}
      {crew ? `${crew.name} will haul it.` : 'You send the materials.'}
    </p>
  );
}

/** All the building tools, and what the one in hand is about to do. */
export function BuildTray() {
  const g = game;
  const [over, setOver] = useState<Tool | null>(null);
  const t = TOOLS.find((q) => q.t === (over ?? g.tool));
  const live = !over && (g.tool === 'road' || g.tool === 'rail' || g.tool === 'dc' || g.tool === 'bridge');
  return (
    <section class={`tray build ${g.tool !== 'none' ? 'see' : ''}`}>
      <div class="tools" onPointerLeave={() => setOver(null)}>
        {TOOLS.map((d) => (
          <button key={d.t} class={`tool ${g.tool === d.t ? 'on' : ''}`} aria-label={d.name} onPointerEnter={() => setOver(g.tool === 'none' ? d.t : null)} onFocus={() => setOver(null)} onClick={() => (setOver(null), g.useTool(d.t))}>
            <kbd>{d.key}</kbd>
            <ToolArt t={d.t} />
            <b>{d.name}</b>
            {d.cost && d.t !== 'dc' ? <Costs need={d.cost} /> : <span>{d.note}</span>}
          </button>
        ))}
      </div>
      <div class="about">
        {live ? (
          <Held />
        ) : t ? (
          <>
            <h2>{t.name}</h2>
            <p>{t.text}</p>
            {t.cost && (
              <p>
                <Costs need={t.cost} />
              </p>
            )}
            {t.cost && t.t !== 'road' && <Supply need={t.cost} />}
          </>
        ) : (
          <Lines />
        )}
      </div>
      <Close f={() => ((g.building = false), g.cancelTool())} />
    </section>
  );
}

function Lines() {
  const g = game;
  const list = g.sim.s.rails;
  return (
    <>
      <h2>Build</h2>
      <p>Everything is paid for in goods. Mark a site, then have the materials hauled to it. Trails form by themselves where robots walk often.</p>
      {list.length > 0 && (
        <div class="lines">
          {list.map((l) => (
            <button key={l.id} onClick={() => g.select({ kind: 'rail', id: l.id }, true)}>
              {l.name}
              <em>{isOpen(g.sim, l) ? many(g.sim.s.trains.filter((t) => t.line === l.id).length, 'train') : `${share(l)}% laid`}</em>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
const share = (l: RailLine) => {
  const [a, b] = laid(game.sim, l);
  return Math.floor(((a + b) / (l.pts.length / 2)) * 100);
};

/** What the tool in hand is about to do. */
function Held() {
  const g = game;
  if (g.tool === 'dc') return <CentreTool />;
  if (g.tool === 'bridge') {
    const b = g.bridgePick;
    if (!b)
      return (
        <>
          <h2>Bridge</h2>
          <p>Point at a river where a lane should cross it dry.</p>
        </>
      );
    return (
      <>
        <h2>
          Bridge <span>click to mark it</span>
        </h2>
        <p>
          <Costs need={b.need} />
        </p>
        <Supply need={b.need} />
      </>
    );
  }
  if (g.tool === 'road') {
    const r = g.roadPick;
    if (!r)
      return (
        <>
          <h2>Road</h2>
          <p>Point at a lane, click where the road should begin, then where it should end.</p>
        </>
      );
    const l = g.sim.lane(r.lane)!;
    const roads = r.plan.parts.filter((p) => p.kind === 'road').length;
    const spans = r.plan.parts.length - roads;
    return (
      <>
        <h2>
          Road <span>{l.name}</span>
        </h2>
        {r.plan.parts.length ? (
          <>
            <p>
              {r.plan.km.toFixed(1)} km, {many(roads, 'part')}
              {spans > 0 && ` and ${many(spans, 'bridge')}`}
            </p>
            <p>
              <Costs need={r.plan.need} />
            </p>
            {g.roadStart ? (
              <>
                <Brings l={l} a={r.ia} b={r.ib} />
                <Supply need={r.plan.need} />
              </>
            ) : (
              <PaveAll l={l} />
            )}
          </>
        ) : (
          <p>Already paved.</p>
        )}
      </>
    );
  }
  const i = g.railInfo;
  if (!i)
    return (
      <>
        <h2>Track</h2>
        <p>{g.stroke ? 'Click the base it should run to, or a point on the way.' : 'Click a base to begin at. It climbs gentle grades only, so it winds where the land does.'}</p>
        <RailEnds />
      </>
    );
  return (
    <div class="held">
      <div>
        <Figs
          list={[
            { v: i.km.toFixed(1), k: 'km of track' },
            { v: `${i.grade.toFixed(1)}%`, k: 'steepest', bad: i.grade > 4 },
            { v: i.dark.toFixed(0), k: 'km without power', bad: i.dark > 1 },
          ]}
        />
        {!g.finishing() && <RailEnds />}
      </div>
      <div>
        <p>
          <Costs need={i.need} />
        </p>
        <p class="hint">
          Shared between a depot at each base{i.dug > 0.1 && `. Cuttings and banks for ${i.dug.toFixed(1)} km`}
          {i.rivers > 0 && `. ${many(i.rivers, 'river')} bridged`}.
          {i.dark > 1 && ` Trains crawl without power, and each generator beside the track feeds ${((RAIL_FEED * 2) / 10).toFixed(0)} km.`}
        </p>
      </div>
    </div>
  );
}
function RailEnds() {
  const g = game;
  if (!g.stroke) return null;
  return (
    <p class="ends">
      {g.sim.s.places
        .filter((p) => isStation(p) && p.id !== g.stroke!.from.node && !g.sim.s.rails.some((l) => [l.a, l.b].includes(p.id) && [l.a, l.b].includes(g.stroke!.from.node!)))
        .slice(0, 4)
        .map((p) => (
          <button key={p.id} onClick={() => g.railTo(p.id)}>
            To {p.name.replace(' Knot City', '')}
          </button>
        ))}
    </p>
  );
}

export function PaveAll({ l }: { l: Lane }) {
  const g = game;
  const n = l.pts.length / 2 - 1;
  const plan = planPave(g.sim, l, 0, n);
  if (!plan.parts.length) return null;
  return (
    <div class="pave">
      <button onClick={() => g.paveNow(l.id, 0, n)}>Pave {plan.km > l.pts.length / 20 - 0.6 ? 'all of it' : `the other ${plan.km.toFixed(1)} km`}</button>
      <Costs need={plan.need} />
      <Brings l={l} a={0} b={n} />
    </div>
  );
}
/** What a road would bring, so its price can be weighed. */
function Brings({ l, a, b }: { l: Lane; a: number; b: number }) {
  const all = paveGain(game.sim, l, a, b);
  const open = all.filter((q) => q.faster === null).map((q) => `${ROBOTS[q.type].name}s`);
  const fast = all.filter((q) => q.faster !== null).sort((x, y) => y.faster! - x.faster!);
  const f = fast.reduce((m, q) => (q.fall[0] > m[0] ? q.fall : m), [0, 0] as [number, number]);
  const say = [
    open.length ? `Lets in ${open.join(' and ')}` : '',
    fast.length ? `${fast.map((q, i) => `${ROBOTS[q.type].name}s ${q.faster!.toFixed(1)}${i ? '' : ' times as fast'}`).join(', ')}` : '',
    f[0] > 0.01 ? `Falls from ${pct(f[0])} to ${pct(f[1]).replace('<', 'under ')}` : '',
  ].filter(Boolean);
  return say.length ? <p class="dimt">{say.join('. ')}.</p> : null;
}

// Building sites ---------------------------------------------------------------------------------

/** Materials a site still lacks. Each row sends some. */
export function SiteNeeds({ s }: { s: Struct }) {
  const g = game;
  const keys = Object.keys(s.need) as GoodId[];
  const side = railSide(g.sim, s);
  const off = !side && offLane(g.sim, s);
  const cut = !side && !off && cutOff(g.sim, s);
  return (
    <>
      <h3>
        Materials <span>{side ? 'track crews bring them, robots can help' : ''}</span>
      </h3>
      {keys.map((k) => {
        const got = s.got[k] ?? 0;
        const way = g.sim.due(s.id, k);
        const left = s.need[k]! - got - way;
        return (
          <button key={k} class="stock mat" disabled={left <= 0 || off || !!cut} title={left > 0 ? `Send ${left} ${low(k)}` : ''} onClick={() => g.openDraft(s.id, k, left)}>
            <Good g={k} />
            <span>{GOODS[k].name}</span>
            <Bar v={got / s.need[k]!} tone="net" way={way / s.need[k]!} />
            <b>
              {got}/{s.need[k]}
            </b>
            <span class="r">{left > 0 ? (off || cut ? `${left} short` : 'Send') : got >= s.need[k]! ? 'all here' : 'coming'}</span>
          </button>
        );
      })}
    </>
  );
}

/** Building sites, with the parts of one road gathered on a single row. */
export function Sites() {
  const g = game;
  const all = g.sim.s.structs.filter((q) => q.state === 'supply');
  if (!all.length) return null;
  const projects = new Map<string, Struct[]>();
  for (const s of all) {
    const k = s.kind === 'road' ? s.project! : s.id;
    projects.set(k, [...(projects.get(k) ?? []), s]);
  }
  const crew = g.sim.s.groups.filter((q) => q.build).map((q) => q.name);
  return (
    <>
      <h3>
        Building sites <span>{crew.length ? `${crew.join(' and ')} haul${crew.length > 1 ? '' : 's'} to them` : ''}</span>
      </h3>
      {!crew.length && (
        <p class="hint">
          You send the materials.{' '}
          {g.sim.s.groups.length > 0 && (
            <button class="a" onClick={() => g.act({ do: 'crews', label: '' })}>
              Have a group do it
            </button>
          )}
        </p>
      )}
      {[...projects.entries()].map(([id, list]) => {
        // The next part that is still short of something nobody is bringing.
        const next = list.find((s) => (Object.keys(s.need) as GoodId[]).some((k) => g.sim.want(s.id, k) >= 1)) ?? list[0];
        const parts = next.kind === 'road' ? g.sim.s.structs.filter((q) => q.project === id && q.kind === 'road').length : 0;
        const need = Object.values(next.need).reduce((a, b) => a + b!, 0);
        const got = (Object.keys(next.need) as GoodId[]).reduce((n, k) => n + Math.min(next.need[k]!, next.got[k] ?? 0), 0);
        const way = (Object.keys(next.need) as GoodId[]).reduce((n, k) => n + g.sim.due(next.id, k), 0);
        const cut = offLane(g.sim, next) || cutOff(g.sim, next);
        return (
          <button key={id} class={`ln ${list.some((s) => s.id === g.draft?.dst || s.id === g.sel?.id) ? 'on' : ''}`} title={cut ? 'No robot can reach it' : 'See what it still needs'} onClick={() => g.select({ kind: 'struct', id: next.id }, true)}>
            <span>{parts ? next.name.replace(/ \d+$/, '') : next.name}</span>
            <Bar v={parts ? (parts - list.length) / parts : next.kind === 'rail' ? next.progress : got / Math.max(1, need)} tone="net" way={parts ? 0 : way / Math.max(1, need)} />
            <b class={cut ? 'bad' : ''}>{cut ? 'cut off' : parts ? `${parts - list.length}/${parts}` : next.kind === 'rail' ? `${Math.floor(next.progress * 100)}%` : `${got}/${need}`}</b>
          </button>
        );
      })}
    </>
  );
}

export function Repairs() {
  const g = game;
  const [all, setAll] = useState(false);
  const worn = g.sim.s.structs.filter((q) => q.fix && q.state === 'done').sort((a, b) => a.cond - b.cond);
  if (!worn.length) return null;
  return (
    <>
      <h3>
        Repairs <span>condition</span>
      </h3>
      {worn.slice(0, all ? 60 : 4).map((s) => (
        <button key={s.id} class={`ln ${s.cond < 45 ? 'low' : ''} ${g.sel?.id === s.id ? 'on' : ''}`} onClick={() => g.select({ kind: 'struct', id: s.id }, true)}>
          <span>{s.name}</span>
          <Bar v={s.cond / 100} tone={s.cond < 45 ? 'bad' : 'ok'} />
          <b>{Math.round(s.cond)}%</b>
        </button>
      ))}
      {worn.length > 4 && (
        <button class="fold" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show ${worn.length - 4} more`}
        </button>
      )}
    </>
  );
}

const KIND: Record<string, string> = { generator: 'Generator', shelter: 'Timefall shelter', bridge: 'Bridge', road: 'Road', rail: 'Track depot', dc: 'Distribution centre' };
export function StructPanel({ s }: { s: Struct }) {
  const g = game;
  const users = g.sim.s.robots.filter((r) => r.state === 'charge' && !r.at && Math.hypot(r.x - s.x, r.y - s.y) < 9.5);
  const wait = users.filter((r) => r.wait).length;
  const line = s.rail ? g.sim.rail(s.rail) : null;
  const needs = s.state === 'supply' || (s.state === 'done' && !!s.fix);
  const open = needs && !railSide(g.sim, s) && !offLane(g.sim, s) && !cutOff(g.sim, s) && (Object.keys(s.need) as GoodId[]).some((k) => g.sim.want(s.id, k) >= 1);
  return (
    <Sheet
      kind={`${KIND[s.kind] ?? 'Site'}${s.state === 'supply' ? ', waiting for materials' : s.state === 'build' ? ', being built' : ''}`}
      name={s.name}
      foot={
        <>
          {open && (
            <button class="go" onClick={() => (g.sourcesFor(s.id, null).length ? g.openDraft(s.id, null, 1) : g.say('Nobody on the network can spare what it needs', 'bad'))}>
              Send a mixed load
            </button>
          )}
          {line ? (
            <button onClick={() => g.select({ kind: 'rail', id: line.id })}>See the line</button>
          ) : (
            <button
              onClick={() => {
                removeStruct(g.sim, s.id);
                g.select(null);
              }}
            >
              {s.state === 'done' ? 'Take it down' : 'Cancel this site'}
            </button>
          )}
        </>
      }
    >
      <Why id={s.id} />
      {(s.state === 'build' || (s.kind === 'rail' && s.state !== 'done')) && (
        <Row k={s.kind === 'rail' ? 'Track laid' : 'Crew at work'}>
          <Bar v={s.progress} tone="net" />
          {Math.floor(s.progress * 100)}%
        </Row>
      )}
      {s.state === 'done' && (
        <Figs
          list={[
            { v: `${Math.round(s.cond)}%`, k: 'condition', bad: s.cond < 45 },
            ...(s.kind === 'generator' ? [{ v: `${users.length - wait}/4`, k: 'charging now', bad: wait > 0 }, { v: String(wait), k: 'waiting', bad: wait > 0 }] : []),
          ]}
        />
      )}
      {wait > 1 && <p class="hint">A busy spot. A second generator nearby would clear the queue.</p>}
      {s.state === 'done' && s.kind === 'generator' && <p class="hint">{STRUCTS.generator.blurb}</p>}
      {s.state === 'done' && s.kind === 'shelter' && <p class="hint">{STRUCTS.shelter.blurb}</p>}
      {s.state === 'done' && s.fix && <p class="hint">{s.cond <= 10 ? 'It has failed and does nothing until it is repaired.' : 'Worn by timefall. It works, but worse, and fails at 10%.'}</p>}
      {needs && <SiteNeeds s={s} />}
      {s.state === 'supply' && <p class="hint">{s.kind === 'rail' ? 'The crew lays track outward as far as the materials last.' : 'A Portable Chiral Constructor (PCC) is anchored here. The crew starts once everything is in.'}</p>}
      {s.kind !== 'rail' && <RainNote x={s.x} y={s.y} />}
    </Sheet>
  );
}

// Trains -----------------------------------------------------------------------------------------

export const trainText = (t: Train) => {
  const s = game.sim;
  if (t.state === 'assembly') return `In assembly at ${s.nameOf(t.at!)}, ${dur(t.timer)} left`;
  const l = s.rail(t.line);
  if (t.state === 'run') {
    const left = railTime(s, l!, t.s, t.dir > 0 ? l!.pts.length / 2 - 1 : 0);
    return `${t.wait ? `${t.wait}. ` : ''}${s.nameOf(t.dir > 0 ? l!.b : l!.a)} in ${dur(left)}`;
  }
  return t.wait ? `${t.wait}, at ${s.nameOf(t.at!)}` : `Unloading at ${s.nameOf(t.at!)}`;
};

const sections = new Map<string, { n: number; s: import('../sim/section').Section }>();
/** The track bed from the side. It does not change once marked, so it is worked out once. */
function bed(l: RailLine) {
  const key = `${game.sim.s.seed}/${l.id}`;
  const was = sections.get(key);
  if (was && was.n === l.pts.length) return was.s;
  const h = profile(game.sim, l.pts, l.step);
  const n = h.length;
  const k = Math.min(n, 150);
  let up = 0;
  for (let i = 1; i < n; i++) up += Math.max(0, h[i] - h[i - 1]);
  const s = { km: ((n - 1) * l.step) / 10, up, h: Array.from({ length: k }, (_, i) => h[Math.round((i / (k - 1)) * (n - 1))]), bat: [], bands: [], stops: [], calls: [] };
  sections.set(key, { n: l.pts.length, s });
  return s;
}

export function RailPanel({ l }: { l: RailLine }) {
  const g = game;
  const s = g.sim;
  const [sure, setSure] = useState(false);
  const open = isOpen(s, l);
  const info = planRail(s, l);
  const trains = s.s.trains.filter((t) => t.line === l.id);
  const worst = Math.min(...l.cond);
  const buy = (at: string) => {
    const e = buildTrain(s, l.id, at);
    if (e) return g.say(e, 'bad');
    sfx('place');
    g.say(`Train in assembly at ${s.nameOf(at)}, ready in ${dur(TRAIN_BUILD)}`, 'good');
  };
  return (
    <Sheet
      kind={open ? 'Railway' : 'Railway, being laid'}
      name={l.name}
      foot={
        open && trains.length < TRAINS_PER_LINE ? (
          <>
            {[l.a, l.b].map((p) => (
              <button key={p} class="go" onClick={() => buy(p)}>
                Train at {s.nameOf(p).replace(/ Knot City|Centre /, '')}
              </button>
            ))}
          </>
        ) : undefined
      }
    >
      <Why id={l.id} />
      <SectionView s={bed(l)} />
      <Figs
        list={[
          open ? { v: dur(railTime(s, l, 0, l.pts.length / 2 - 1)), k: 'end to end' } : { v: `${share(l)}%`, k: 'laid' },
          { v: `${info.grade.toFixed(1)}%`, k: 'steepest' },
          { v: info.dark < 0.1 ? '0' : info.dark.toFixed(1), k: 'km without power', bad: info.dark > 1 },
          ...(open ? [{ v: `${Math.round(worst)}%`, k: 'worst track', bad: worst < 45 }] : []),
        ]}
      />
      {info.dark > 1 && (
        <div class="why warn">
          <p>
            <b>Trains crawl over the dark stretches.</b> Put generators within 900 m of the track there. No lane is needed, as track crews supply them.
          </p>
          <button onClick={() => g.useTool('generator')}>Place a generator</button>
        </div>
      )}
      {l.depots
        .map((d) => s.struct(d))
        .filter((d) => d && (open ? d.fix : d.state !== 'done'))
        .map((d) => (
          <div key={d!.id}>
            <h3 class="sub">{d!.name}</h3>
            {d!.halted && <p class="hint bad">{d!.halted}</p>}
            {d!.state === 'supply' || d!.fix ? <SiteNeeds s={d!} /> : <p class="hint">All materials are in. The crew is at work.</p>}
          </div>
        ))}
      {open && (
        <h3>
          Trains <span>{trains.length} of {TRAINS_PER_LINE}</span>
        </h3>
      )}
      {trains.map((t) => (
        <button key={t.id} class="trn" onClick={() => g.select({ kind: 'train', id: t.id }, true)}>
          <b>{t.name}</b>
          <span>{trainText(t)}</span>
        </button>
      ))}
      {open && trains.length < TRAINS_PER_LINE && (
        <p class="hint">
          A train takes {dur(TRAIN_BUILD)} and <Costs need={TRAIN_COST} />
        </p>
      )}
      <Row k="No longer needed">
        <button class="a" onClick={() => (sure ? (removeRail(s, l.id), g.select(null)) : setSure(true))}>
          {sure ? 'Tear up the track and its trains?' : 'Remove the line'}
        </button>
      </Row>
    </Sheet>
  );
}

export function TrainPanel({ t }: { t: Train }) {
  const g = game;
  const l = g.sim.rail(t.line);
  const kg = kgOf(t.cargo);
  return (
    <Sheet
      kind={`Train, ${l?.name ?? ''}`}
      name={t.name}
      foot={
        <>
          {l && <button onClick={() => g.select({ kind: 'rail', id: l.id })}>See the line</button>}
          <button class={g.follow === t.id ? 'on' : ''} onClick={() => g.toggleFollow()}>
            {g.follow === t.id ? 'Following' : 'Follow'} <Key k="V" />
          </button>
        </>
      }
    >
      <p class={`say ${t.state === 'run' && t.wait ? 'bad' : ''}`}>{trainText(t)}</p>
      <Wagons t={t} />
      <Figs
        list={[
          { v: (kg / 1000).toFixed(1), k: `of ${TRAIN_KG / 1000} tonnes` },
          { v: num(t.moved), k: 'crates so far' },
        ]}
      />
      <p class="mix">
        {t.cargo.map((c) => (
          <Chip key={c.good} g={c.good} q={c.qty} />
        ))}
      </p>
      <h3>Leaves</h3>
      <div class="seg">
        <button class={t.rule === 'full' ? 'on' : ''} onClick={() => ((t.rule = 'full'), g.poke())}>
          When full
        </button>
        <button class={t.rule === 'timed' ? 'on' : ''} onClick={() => ((t.rule = 'timed'), (t.nextAt = g.sim.min + t.every * 60), g.poke())}>
          On a timetable
        </button>
      </div>
      {t.rule === 'timed' && (
        <Row k="Every">
          <select value={t.every} onChange={(e) => ((t.every = +(e.target as HTMLSelectElement).value), (t.nextAt = g.sim.min + t.every * 60), g.poke())}>
            {[4, 6, 8, 12, 24].map((h) => (
              <option key={h} value={h}>
                {h} hours
              </option>
            ))}
          </select>
        </Row>
      )}
      <p class="hint">{t.rule === 'full' ? 'At 80% full. Sooner when the other end has a load waiting or runs short of something on board, or after a long wait.' : 'On time, with whatever is on board.'}</p>
    </Sheet>
  );
}

/** The train from the side, its wagons filled by weight in the colours of what they carry. */
function Wagons({ t }: { t: Train }) {
  const n = 5;
  const parts: { c: string; f: number }[] = t.cargo.map((c) => ({ c: GOODS[c.good].color, f: (GOODS[c.good].kg * c.qty) / TRAIN_KG }));
  const fill: { x: number; w: number; c: string }[] = [];
  let at = 0;
  for (const p of parts) {
    let left = Math.min(p.f, 1 - at);
    while (left > 1e-4) {
      const k = Math.min(n - 1, Math.floor(at * n + 1e-6));
      const w = Math.min(left, (k + 1) / n - at);
      fill.push({ x: 62 + k * 48 + (at * n - k) * 42, w: w * n * 42, c: p.c });
      at += w;
      left -= w;
    }
  }
  return (
    <svg class="model train" viewBox="0 0 304 60" aria-hidden="true">
      <path class="gr" d="M0 52H304" />
      <path class="bd" d="M8 42V24l12-10h32v28zM14 26h14" />
      {Array.from({ length: n }, (_, k) => (
        <rect key={k} class="em" x={62 + k * 48} y="22" width="42" height="20" />
      ))}
      {fill.map((f, i) => (
        <rect key={i} x={f.x} y="24" width={Math.max(0.5, f.w)} height="16" style={{ fill: f.c, opacity: 0.8 }} />
      ))}
      {Array.from({ length: n + 1 }, (_, k) => (
        <path key={k} class="bd" d={`M${16 + k * 48} 46a3 3 0 1 0 .1 0M${40 + k * 48} 46a3 3 0 1 0 .1 0`} />
      ))}
    </svg>
  );
}
