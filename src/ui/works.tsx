import { useState } from 'preact/hooks';
import { game, type Tool } from '../game';
import { planPave, STRUCTS } from '../sim/build';
import { centreCost, FIRST } from '../sim/centre';
import { GOODS, kgOf, type GoodId, type Stock } from '../sim/goods';
import { offLane } from '../sim/alerts';
import { cutOff } from '../sim/dispatch';
import { buildTrain, isOpen, isStation, laid, planRail, railSide, railTime, RAIL_FEED, removeRail, TRAIN_BUILD, TRAIN_COST, TRAIN_KG, TRAINS_PER_LINE } from '../sim/rail';
import type { Lane, RailLine, Struct, Train } from '../sim/types';
import { sfx } from './audio';
import { Bar, Chip, dur, many, num, Row } from './bits';
import { RainNote } from './wild';

export function Costs({ need, have }: { need: Stock; have?: Stock }) {
  return (
    <span class="b costs">
      {(Object.keys(need) as GoodId[]).map((k) => (
        <span key={k} class={have && (have[k] ?? 0) < need[k]! ? 'bad' : ''}>
          {need[k]} {GOODS[k].name.toLowerCase()}
        </span>
      ))}
    </span>
  );
}

const TOOLS: { t: Tool; name: string; note: string; text: string; cost?: Stock }[] = [
  { t: 'draw', name: 'Lane', note: 'key R', text: 'A route robots can use. Free. Click waypoints and it finds the way between them.' },
  { t: 'generator', name: STRUCTS.generator.name, note: dur(STRUCTS.generator.crew), text: STRUCTS.generator.blurb, cost: STRUCTS.generator.cost },
  { t: 'shelter', name: 'Shelter', note: dur(STRUCTS.shelter.crew), text: STRUCTS.shelter.blurb, cost: STRUCTS.shelter.cost },
  { t: 'road', name: 'Road', note: 'per 2.4 km', text: 'Paves a lane. Faster, kinder to robots, and gentler to climb, so Coursers can use it.', cost: { ceramics: 12, resins: 6 } },
  { t: 'bridge', name: 'Bridge', note: 'by length', text: 'Carries any robot over a river dry. Point at a crossing to see what it takes.' },
  { t: 'dc', name: 'Distribution centre', note: 'you choose', text: 'Storage, docks, charging and repair away from the cities. Robots make shorter trips, and track can end at one.', cost: centreCost(FIRST) },
  { t: 'rail', name: 'Track', note: 'base to base', text: 'Trains move six tonnes at a time. Track needs gentle ground and power beside it.' },
];

export function Build() {
  const g = game;
  return (
    <>
      {TOOLS.map((d) => (
        <button key={d.t} class={`card ${g.tool === d.t && !g.draft ? 'on' : ''}`} onClick={() => g.useTool(d.t)}>
          <span class="h">
            <b>{d.name}</b>
            <em>{d.note}</em>
          </span>
          <span class="f">{d.text}</span>
          {d.cost && <Costs need={d.cost} />}
        </button>
      ))}
      <p class="empty">Building is paid for in goods. Mark a site, then haul the materials to it. Trails form by themselves where robots walk often.</p>
      {g.sim.s.rails.length > 0 && <h4>Lines</h4>}
      {g.sim.s.rails.map((l) => (
        <button key={l.id} class={`card ${g.sel?.id === l.id ? 'on' : ''}`} onClick={() => g.select({ kind: 'rail', id: l.id }, true)}>
          <span class="h">
            <b>{l.name}</b>
          </span>
          <span class="f">
            {isOpen(g.sim, l) ? 'Open' : `${share(l)}% laid`}
            <span>{many(g.sim.s.trains.filter((t) => t.line === l.id).length, 'train')}</span>
          </span>
        </button>
      ))}
    </>
  );
}
const share = (l: RailLine) => {
  const [a, b] = laid(game.sim, l);
  return Math.floor(((a + b) / (l.pts.length / 2)) * 100);
};

/** Materials a site still lacks, each with a button to send some. */
export function SiteNeeds({ s }: { s: Struct }) {
  const g = game;
  const keys = Object.keys(s.need) as GoodId[];
  const open = keys.filter((k) => s.need[k]! - (s.got[k] ?? 0) - g.sim.due(s.id, k) > 0);
  const side = railSide(g.sim, s);
  return (
    <div class="needs">
      {side && <p class="note">Beside the track, so its crews bring the materials.</p>}
      {!side && offLane(g.sim, s) && <p class="note bad">No lane reaches it. Lay one to the marker first.</p>}
      {!side && !offLane(g.sim, s) && cutOff(g.sim, s) && <p class="note bad">No robot can reach it. {cutOff(g.sim, s)}.</p>}
      {open.length > 1 && (
        <button class="all" onClick={() => g.openDraft(s.id, null, 1)}>
          <span>Send a mixed load</span>
        </button>
      )}
      {keys.map((k) => {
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

/** Building sites, with the parts of one road gathered on a single card. */
export function Sites() {
  const g = game;
  const all = g.sim.s.structs.filter((q) => q.state === 'supply');
  const worn = g.sim.s.structs.filter((q) => q.fix && q.state === 'done');
  const single = all.filter((s) => s.kind !== 'road');
  const projects = new Map<string, Struct[]>();
  for (const s of all) if (s.kind === 'road') projects.set(s.project!, [...(projects.get(s.project!) ?? []), s]);
  const crew = g.sim.s.groups.filter((q) => q.build).map((q) => q.name);
  return (
    <>
      {all.length > 0 && <p class="empty">{crew.length ? `${crew.join(' and ')} will haul these on their own, where a robot can reach them. Send is there if you want one sooner.` : 'Nobody hauls these on their own yet. Send loads by hand, or let a group haul to building sites in the Standing tab.'}</p>}
      {[...projects.entries()].map(([id, list]) => {
        const total = g.sim.s.structs.filter((q) => q.project === id && q.kind === 'road').length;
        // The next part that is still short of something nobody is bringing.
        const next = list.find((s) => (Object.keys(s.need) as GoodId[]).some((k) => g.sim.want(s.id, k) >= 1)) ?? list[0];
        return (
          <div key={id} class={`card site ${list.some((s) => s.id === g.draft?.dst) ? 'on' : ''}`}>
            <button class="h" onClick={() => g.select({ kind: 'struct', id: next.id }, true)}>
              <b>{next.name.replace(/ \d+$/, '')}</b>
              <em>
                {total - list.length} of {total} parts
              </em>
            </button>
            <SiteNeeds s={next} />
          </div>
        );
      })}
      {single.map((s) => (
        <div key={s.id} class={`card site ${g.draft?.dst === s.id ? 'on' : ''}`}>
          <button class="h" onClick={() => g.select({ kind: 'struct', id: s.id }, true)}>
            <b>{s.name}</b>
            <em>{s.kind === 'rail' ? `${Math.floor(s.progress * 100)}% laid` : 'building site'}</em>
          </button>
          <SiteNeeds s={s} />
        </div>
      ))}
      {worn.length > 0 && <h4>Repairs</h4>}
      {worn.length > 0 && !g.sim.s.groups.some((q) => q.build) && <p class="empty">A group that hauls to building sites also keeps these supplied. Set one in the Standing tab.</p>}
      {worn
        .slice()
        .sort((a, b) => a.cond - b.cond)
        .slice(0, 5)
        .map((s) => (
          <button key={s.id} class="card" onClick={() => g.select({ kind: 'struct', id: s.id }, true)}>
            <span class="h">
              <b>{s.name}</b>
              <em class={s.cond <= 10 ? 'bad' : s.cond < 45 ? 'warn' : ''}>{Math.round(s.cond)}%</em>
            </span>
          </button>
        ))}
      {worn.length > 5 && <p class="empty">and {worn.length - 5} more</p>}
    </>
  );
}

/** Panel for the road and track tools. */
export function ToolPanel() {
  const g = game;
  const cancel = (
    <button class="x" onClick={() => g.cancelTool()}>
      Cancel
    </button>
  );
  if (g.tool === 'road') {
    const r = g.roadPick;
    if (!r) return null;
    const l = g.sim.lane(r.lane)!;
    return (
      <aside class="right see">
        {cancel}
        <h3>Road</h3>
        <p class="sub">{l.name}</p>
        <Row k="Length">{r.plan.km.toFixed(1)} km</Row>
        <Row k="Sites">
          {many(r.plan.parts.filter((p) => p.kind === 'road').length, 'road part')}
          {r.plan.parts.some((p) => p.kind === 'bridge') && `, ${many(r.plan.parts.filter((p) => p.kind === 'bridge').length, 'bridge')}`}
        </Row>
        <h4>Materials</h4>
        <Costs need={r.plan.need} />
        {!r.plan.parts.length && <p class="note">Already paved.</p>}
        {!g.roadStart && r.plan.parts.length > 0 && <PaveAll l={l} />}
      </aside>
    );
  }
  if (g.tool === 'rail') {
    const i = g.railInfo;
    return (
      <aside class="right see">
        {cancel}
        <h3>New line</h3>
        {!i && <p class="sub">Click a base, then the base to connect. Waypoints steer it. Gentle grades only, so it winds where the land does.</p>}
        {g.stroke && !g.finishing() && (
          <div class="pair">
            {g.sim.s.places.filter((p) => isStation(p) && p.id !== g.stroke!.from.node).map((p) => (
              <button key={p.id} onClick={() => g.railTo(p.id)}>
                Lay to {p.name.replace(' Knot City', '')}
              </button>
            ))}
          </div>
        )}
        {i && (
          <>
            <div class="big3">
              <div>
                <b>{i.km.toFixed(1)}</b>
                <span>km of track</span>
              </div>
              <div class={i.grade > 4 ? 'warn' : ''}>
                <b>{i.grade.toFixed(1)}%</b>
                <span>steepest</span>
              </div>
              <div class={i.dark > 1 ? 'warn' : ''}>
                <b>{i.dark.toFixed(0)}</b>
                <span>km without power</span>
              </div>
            </div>
            <h4>Materials</h4>
            <Costs need={i.need} />
            <p class="note">Shared between a depot at each base. Groups that haul to building sites bring them over time.</p>
            <ul class="why">
              {i.dug > 0.1 && <li>Cuttings and banks for {i.dug.toFixed(1)} km, which cost extra</li>}
              {i.rivers > 0 && <li>{many(i.rivers, 'river crossing')}, bridged as part of the line</li>}
              {i.dark > 1 && <li class="warn">Trains crawl without power. Each generator beside the track feeds {((RAIL_FEED * 2) / 10).toFixed(0)} km, and once track is laid there its crews bring the materials</li>}
            </ul>
          </>
        )}
      </aside>
    );
  }
  return null;
}

export function PaveAll({ l }: { l: Lane }) {
  const g = game;
  const n = l.pts.length / 2 - 1;
  const plan = planPave(g.sim, l, 0, n);
  if (!plan.parts.length) return null;
  return (
    <>
      <button class="ghost" title={(Object.keys(plan.need) as GoodId[]).map((k) => `${plan.need[k]} ${GOODS[k].name.toLowerCase()}`).join(', ')} onClick={() => g.paveNow(l.id, 0, n)}>
        Pave {plan.km > l.pts.length / 20 - 0.6 ? 'all of it' : `the other ${plan.km.toFixed(1)} km`}
      </button>
      {g.tool !== 'road' && <Costs need={plan.need} />}
    </>
  );
}

export function StructPanel({ s, close, remove }: { s: Struct; close: preact.ComponentChildren; remove: () => void }) {
  const g = game;
  const users = g.sim.s.robots.filter((r) => r.state === 'charge' && !r.at && Math.hypot(r.x - s.x, r.y - s.y) < 9.5);
  const wait = users.filter((r) => r.wait).length;
  const line = s.rail ? g.sim.rail(s.rail) : null;
  return (
    <aside class="right">
      {close}
      <h3>{s.name}</h3>
      {s.state === 'supply' && (
        <>
          <p class="sub">
            {s.kind === 'rail'
              ? 'Materials for the line are handed in here. The crew lays track outward as far as they last.'
              : 'A Portable Chiral Constructor (PCC) is anchored here. It needs its materials before the crew can start.'}
          </p>
          <SiteNeeds s={s} />
        </>
      )}
      {(s.state === 'build' || (s.kind === 'rail' && s.state !== 'done')) && (
        <Row k={s.kind === 'rail' ? 'Track laid' : 'Crew at work'}>
          {Math.floor(s.progress * 100)}% <Bar v={s.progress} tone="good" />
        </Row>
      )}
      {s.halted && <p class="note bad">{s.halted}</p>}
      {s.state === 'done' && s.kind === 'generator' && (
        <>
          <p class="sub">{STRUCTS.generator.blurb}</p>
          <Row k="Charging now">
            {users.length - wait} of 4{wait > 0 && <b class="warn">, {wait} waiting</b>}
          </Row>
          {wait > 1 && <p class="note warn">Busy spot. A second generator nearby would clear the queue.</p>}
        </>
      )}
      {s.state === 'done' && s.kind === 'shelter' && <p class="sub">{STRUCTS.shelter.blurb}</p>}
      {s.state === 'done' && (
        <Row k="Condition">
          {Math.round(s.cond)}% <Bar v={s.cond / 100} />
        </Row>
      )}
      {s.state === 'done' && s.fix && (
        <>
          <p class={`note ${s.cond <= 10 ? 'bad' : ''}`}>
            {s.cond <= 10 ? 'It has failed and does nothing until it is repaired.' : 'Worn by timefall. It keeps working, but worse, and fails at 10%.'} To repair it, crews need:
          </p>
          <SiteNeeds s={s} />
        </>
      )}
      {s.kind !== 'rail' && <RainNote x={s.x} y={s.y} />}
      {line ? (
        <button class="ghost" onClick={() => g.select({ kind: 'rail', id: line.id })}>
          See the line
        </button>
      ) : (
        <button class="ghost" onClick={remove}>
          {s.state === 'done' ? 'Take it down' : 'Cancel this site'}
        </button>
      )}
    </aside>
  );
}

const trainText = (t: Train) => {
  const s = game.sim;
  if (t.state === 'assembly') return `In assembly at ${s.nameOf(t.at!)}, ${dur(t.timer)} left`;
  const l = s.rail(t.line);
  if (t.state === 'run') {
    const left = railTime(s, l!, t.s, t.dir > 0 ? l!.pts.length / 2 - 1 : 0);
    return `${t.wait ? `${t.wait}. ` : ''}${s.nameOf(t.dir > 0 ? l!.b : l!.a)} in ${dur(left)}`;
  }
  return t.wait ? `${t.wait}, at ${s.nameOf(t.at!)}` : `Unloading at ${s.nameOf(t.at!)}`;
};

export function RailPanel({ l, close }: { l: RailLine; close: preact.ComponentChildren }) {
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
    <aside class="right">
      {close}
      <h3>{l.name}</h3>
      <p class="sub">
        {info.km.toFixed(1)} km of track, steepest {info.grade.toFixed(1)}%.
      </p>
      {!open && (
        <>
          <Row k="Laid">
            {share(l)}% <Bar v={share(l) / 100} tone="good" />
          </Row>
          {l.depots.map((d) => {
            const st = s.struct(d);
            if (!st || (st.state === 'done' && !st.fix)) return null;
            return (
              <div key={d}>
                <h4>{st.name}</h4>
                {st.halted && <p class="note bad">{st.halted}</p>}
                {st.state === 'supply' ? <SiteNeeds s={st} /> : <p class="note">All materials are in. The crew is at work.</p>}
              </div>
            );
          })}
        </>
      )}
      {open && l.depots.map((d) => s.struct(d)).filter((d) => d?.fix).map((d) => (
        <div key={d!.id}>
          <h4>Repairs, {d!.name}</h4>
          <SiteNeeds s={d!} />
        </div>
      ))}
      {open && (
        <Row k="Track condition, worst part">
          {Math.round(worst)}% <Bar v={worst / 100} />
        </Row>
      )}
      <Row k="Without power">
        {info.dark < 0.1 ? 'none' : `${info.dark.toFixed(1)} km`}
      </Row>
      {open && <Row k="Trip time">{dur(railTime(s, l, 0, l.pts.length / 2 - 1))}</Row>}
      {info.dark > 1 && <p class="note warn">Trains crawl over the dark stretches. Put generators within 900 m of the track there. No lane is needed: track crews supply them.</p>}
      {open && (
        <>
          <h4>Trains</h4>
          {trains.map((t) => (
            <button key={t.id} class="ghost train" onClick={() => g.select({ kind: 'train', id: t.id }, true)}>
              <b>{t.name}</b> {trainText(t)}
            </button>
          ))}
          {trains.length < TRAINS_PER_LINE && (
            <>
              <p class="note">A train takes {dur(TRAIN_BUILD)} and, from the base's stock:</p>
              <Costs need={TRAIN_COST} />
              <div class="pair">
                {[l.a, l.b].map((p) => (
                  <button key={p} onClick={() => buy(p)}>
                    Build at {s.nameOf(p).replace(' Knot City', '')}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
      <button class="ghost" onClick={() => (sure ? (removeRail(s, l.id), g.select(null)) : setSure(true))}>
        {sure ? 'Tear up the track and its trains. Are you sure?' : 'Remove the line'}
      </button>
    </aside>
  );
}

export function TrainPanel({ t, close }: { t: Train; close: preact.ComponentChildren }) {
  const g = game;
  const l = g.sim.rail(t.line);
  const kg = kgOf(t.cargo);
  return (
    <aside class="right">
      {close}
      <h3>{t.name}</h3>
      <p class="sub">{l?.name}</p>
      <p class={`status ${t.state === 'run' && t.wait ? 'warn' : ''}`}>{trainText(t)}</p>
      <Row k="Load">
        {(kg / 1000).toFixed(1)} of {TRAIN_KG / 1000} t <Bar v={kg / TRAIN_KG} tone="net" />
      </Row>
      <div class="mix">
        {t.cargo.map((c) => (
          <Chip key={c.good} g={c.good} q={c.qty} />
        ))}
      </div>
      <Row k="Moved so far">{num(t.moved)} crates</Row>
      <h4>Leaves</h4>
      <div class="pick3 two">
        <button class={t.rule === 'full' ? 'on' : ''} onClick={() => ((t.rule = 'full'), g.poke())}>
          When full
        </button>
        <button class={t.rule === 'timed' ? 'on' : ''} onClick={() => ((t.rule = 'timed'), (t.nextAt = g.sim.min + t.every * 60), g.poke())}>
          On a timetable
        </button>
      </div>
      {t.rule === 'timed' && (
        <label class="fld">
          Every
          <select value={t.every} onChange={(e) => ((t.every = +(e.target as HTMLSelectElement).value), (t.nextAt = g.sim.min + t.every * 60), g.poke())}>
            {[4, 6, 8, 12, 24].map((h) => (
              <option key={h} value={h}>
                {h} hours
              </option>
            ))}
          </select>
        </label>
      )}
      <p class="note">{t.rule === 'full' ? 'Leaves at 80% full, or sooner when the other end has a load waiting.' : 'Leaves on time with whatever is on board.'}</p>
      {l && (
        <button class="ghost" onClick={() => g.select({ kind: 'rail', id: l.id })}>
          See the line
        </button>
      )}
    </aside>
  );
}
