import { game } from '../game';
import { knows, recall, standingOpen } from '../sim/commands';
import { trustGain } from '../sim/economy';
import { pct, type Survey } from '../sim/explain';
import { amount, GOODS, kgOf } from '../sim/goods';
import { defOf } from '../sim/places';
import { batteryCap, payload, ROBOT_TYPES, ROBOTS } from '../sim/robotTypes';
import type { Robot } from '../sim/types';
import { wayName } from '../sim/ways';
import { Chip, Close, dur, Figs, Key, low, short } from './bits';
import { Shape } from './icons';
import { SectionView } from './section';
import { robotStatus } from './status';

/** One line under the figures with the ground that matters most. */
function Reasons({ s }: { s: Survey }) {
  const list = s.reasons.filter((r) => r.tone !== 'plain' || s.reasons.length < 3);
  const say = (list.length ? list : s.reasons).slice(0, 2);
  return (
    <p class="reasons" title={s.reasons.map((r) => r.text).join('\n')}>
      {say.length ? say.map((r) => <span key={r.text.split(',')[0]} class={r.tone === 'bad' ? 'bad' : ''}>{r.text}</span>) : <span>Open ground all the way</span>}
      {s.reasons.length > say.length && <span class="more">{s.reasons.length - say.length} more</span>}
    </p>
  );
}

function RobotRow({ r, on }: { r: Robot; on: boolean }) {
  const g = game;
  const d = g.draft!;
  const at = r.at && d.src ? (r.at === d.src ? 'here' : g.sim.nameOf(r.at).replace(' Knot City', '')) : '';
  const b = r.battery / batteryCap(r);
  return (
    <button
      class={`cd ${on ? 'on' : ''}`}
      title={`${ROBOTS[r.type].name}, carries ${Math.round(payload(r))} kg, battery ${Math.round(b * 100)}%`}
      onClick={() => change(() => (d.robot = r.id))}
    >
      <Shape t={r.type} />
      <b>{r.name}</b>
      <span>{at}</span>
      <i class={b < 0.3 ? 'low' : ''}>
        <u style={{ width: `${b * 100}%` }} />
      </i>
      <em>{Math.round(b * 100)}%</em>
    </button>
  );
}
/** Takes a robot off its job. It comes back to a base and can be sent from there. */
function callBack(r: Robot) {
  const e = recall(game.sim, r.id);
  game.say(e || `${r.name} is coming back`, e ? 'bad' : 'good');
}
/** Changes the form and works the trip out again. */
function change(f: () => void) {
  const g = game;
  const was = g.routeType();
  f();
  g.fit();
  g.replan();
  if (g.stroke && was !== g.routeType()) g.reroute();
  else g.measure();
  g.poke();
}

/** Sending a load: what and how much, the way there, and who takes it. */
export function SendTray() {
  const g = game;
  g.keepUp();
  const d = g.draft!;
  const sim = g.sim;
  const src = g.sourcesFor(d.dst, d.good, d.qty);
  const items = g.items();
  const r = d.robot ? sim.robot(d.robot) : null;
  const from = d.src ? sim.node(d.src) : null;
  const dist = (q: Robot) => (from ? Math.hypot(q.x - from.x, q.y - from.y) : 0);
  const free = g.freeRobots().sort((a, b) => dist(a) - dist(b));
  const shown = [...(r ? [r] : []), ...free.filter((q) => q !== r)].slice(0, 3);
  const max = g.maxQty();
  const need = g.needsLane();
  const pl = g.plan;
  const to = sim.place(d.dst);
  const gain = to && !to.dc && items.length ? trustGain(sim, to, items) : 0;
  const kg = kgOf(items);
  const o = sim.s.orders.find((q) => q.id === d.order);
  const way = d.good ? Math.round(sim.due(d.dst, d.good)) : 0;
  const drawing = g.tool === 'draw';
  const gone = !!d.good && !!d.src && sim.spare(d.src, d.good) < 1;
  const why = gone ? `${sim.nameOf(d.src!)} has no ${low(d.good!)} to spare any more. Pick another place to collect from, or wait for more` : (pl?.why ?? '');
  return (
    <section class={`tray send ${drawing ? 'see' : ''}`}>
      <header>
        <h2>
          {d.good ? GOODS[d.good].name : items.length === 1 ? GOODS[items[0].good].name : 'Mixed load'} <span>to {sim.nameOf(d.dst)}</span>
        </h2>
        {!need && (
          <button class="tx" onClick={() => (drawing ? g.cancelTool() : g.beginDraw())}>
            {drawing ? 'Keep to the lanes there are' : 'Lay another lane'}
          </button>
        )}
        {standingOpen(sim) && knows(sim, d.dst) && d.src && (
          <button class="tx" onClick={() => g.openStanding(d.src!, d.dst)}>
            Make it a standing order
          </button>
        )}
        <Close f={() => g.closeDraft()} />
      </header>
      <div class="cols">
        <div class="c1">
          <label class="from">
            From
            <select value={d.src ?? ''} onChange={(e) => g.setSource((e.target as HTMLSelectElement).value)}>
              {src.map((p) => (
                <option key={p.id} value={p.id}>
                  {short(p.name)}
                  {d.good ? `, ${Math.floor(sim.spare(p.id, d.good))} spare` : ''}
                </option>
              ))}
            </select>
          </label>
          {d.good && (
            <div class="qty">
              <button aria-label="One less" onClick={() => change(() => d.qty--)} disabled={d.qty <= 1}>
                -
              </button>
              <b>{d.qty}</b>
              <button aria-label="One more" onClick={() => change(() => d.qty++)} disabled={d.qty >= max}>
                +
              </button>
              <button class="mx" onClick={() => change(() => (d.qty = 999))} disabled={d.qty >= max}>
                max {max}
              </button>
            </div>
          )}
          {d.good && r && (
            <div class="pips">
              {Array.from({ length: Math.min(27, Math.floor(payload(r) / GOODS[d.good].kg)) }, (_, i) => (
                <i key={i} style={i < d.qty ? { background: GOODS[d.good!].color, borderColor: GOODS[d.good!].color } : undefined} />
              ))}
            </div>
          )}
          {!d.good && (
            <div class="mix">
              {items.map((i) => (
                <Chip key={i.good} g={i.good} q={i.qty} />
              ))}
              {r && !items.length && <span class="dimt">Nothing it needs can be spared here.</span>}
              {r && items.length > 0 && (
                <div class="qty part">
                  <button aria-label="Load less" onClick={() => change(() => (d.quarters = (d.quarters ?? 4) - 1))} disabled={(d.quarters ?? 4) <= 1}>
                    -
                  </button>
                  <span>{['', 'A quarter', 'Half', 'Three quarters', 'As much as fits'][d.quarters ?? 4]}</span>
                  <button aria-label="Load more" onClick={() => change(() => (d.quarters = (d.quarters ?? 4) + 1))} disabled={(d.quarters ?? 4) >= 4}>
                    +
                  </button>
                </div>
              )}
            </div>
          )}
          <p class="dimt">
            {r ? `${kg} of ${Math.round(payload(r))} kg` : ''}
            {o ? `${r ? '. ' : ''}${o.qty - o.done} ordered${way ? `, ${way} on the way` : ''}, ${o.late ? 'late' : `due in ${dur(o.due - sim.min)}`}` : way ? `. ${way} on the way` : ''}
          </p>
        </div>
        <div class="c2">
          {need && r && !g.strokeInfo && <p class="big">No lane joins these two yet. Click {sim.nameOf(d.dst)} on the map and the route finds its own way.</p>}
          {need && r && g.strokeInfo && (
            <>
              <Ways />
              <SectionView s={g.strokeInfo.section} />
              <Figs
                list={[
                  { v: dur(g.strokeInfo.survey.t), k: 'one way' },
                  { v: pct(g.strokeInfo.survey.battery / batteryCap(r)), k: 'of its battery', bad: g.strokeInfo.survey.battery / batteryCap(r) > 0.6 },
                  { v: pct(g.strokeInfo.survey.fall), k: 'chance of a fall', bad: g.strokeInfo.survey.fall > 0.15 },
                ]}
              />
              <Reasons s={g.strokeInfo.survey} />
            </>
          )}
          {!need && r && pl && (gone || !pl.toDst) && (
            <div class="why bad">
              <p>
                <b>{gone ? 'Nothing left to collect.' : 'It cannot get there.'}</b> {why}.
              </p>
              {/generator|charger/.test(why) && <button onClick={() => g.useTool('generator')}>Place a generator</button>}
            </div>
          )}
          {!need && r && !gone && pl?.toDst && (
            <>
              {g.planSection && <SectionView s={g.planSection} />}
              <Figs
                list={[
                  { v: dur(pl.time), k: pl.stops ? `with ${pl.stops === 1 ? 'a charging stop' : `${pl.stops} charging stops`}` : 'to delivery' },
                  { v: `${Math.round((pl.left / pl.cap) * 100)}%`, k: 'battery left', bad: !pl.ok || pl.left / pl.cap < 0.2 },
                  ...(pl.mule > 0.004 ? [{ v: pct(pl.mule), k: 'robbed on the way', bad: pl.mule > 0.05 }] : []),
                  { v: pct(pl.fall), k: 'chance of a fall', bad: pl.fall > 0.15 },
                ]}
              />
              {pl.why ? (
                <div class="why bad">
                  <p>{pl.why}.</p>
                  {/generator|charger/.test(pl.why) && <button onClick={() => g.useTool('generator')}>Place a generator</button>}
                </div>
              ) : pl.note ? <p class="dimt note">{pl.note}.</p> : g.planSurvey && <Reasons s={g.planSurvey} />}
            </>
          )}
          {!r && (
            <div class="why bad">
              <p>
                <b>Every robot is out.</b>{' '}
                {way ? `${way} ${d.good ? low(d.good) : 'crates'} are already on the way here.` : 'Call one back, put this place first, or assemble another.'}
              </p>
              {standingOpen(sim) && <button onClick={() => g.putFirst(d.dst, d.good)}>Put it first</button>}
              <button onClick={() => g.act({ do: 'fleet', label: 'Assemble' })}>Assemble another</button>
            </div>
          )}
        </div>
        <div class="c3">
          {shown.map((q) => (
            <RobotRow key={q.id} r={q} on={q === r} />
          ))}
          {free.length > 3 && (
            <select class="all" value={d.robot ?? ''} aria-label="Pick another robot" onChange={(e) => change(() => (d.robot = (e.target as HTMLSelectElement).value))}>
              {free.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}, {ROBOTS[q.type].name}, {Math.round((q.battery / batteryCap(q)) * 100)}%, {sim.nameOf(q.at!)}
                </option>
              ))}
            </select>
          )}
          {!r && <p class="dimt">Closest to finishing</p>}
          {!r &&
            g
              .nextFree()
              .slice(0, 3)
              .map(({ r: q, min }) => (
                <button key={q.id} class="cd busy" title={robotStatus(q).text} onClick={() => callBack(q)}>
                  <Shape t={q.type} full={q.cargo.length > 0} />
                  <b>{q.name}</b>
                  <span>about {dur(min)}</span>
                  <em>Call back</em>
                </button>
              ))}
          {r && !need && g.extras.length > 0 && (
            <label class="from along">
              Take along on the way to {short(sim.nameOf(d.src!))}
              <select value={g.carry()?.dst ?? ''} onChange={(e) => g.setAlong((e.target as HTMLSelectElement).value)}>
                <option value="">Nothing</option>
                {g.extras.map((a) => (
                  <option key={a.dst} value={a.dst}>
                    {short(sim.nameOf(a.dst))}: {a.items.map((i) => amount(i.qty, i.good)).join(', ')}
                  </option>
                ))}
              </select>
            </label>
          )}
          {r && (
            <>
              {gain >= 0.5 && pl?.ok && to && (
                <p class="dimt gain">
                  Worth {Math.round(gain)} trust{!to.joined && (to.trust + gain >= defOf(to.key).joinAt ? ', enough for it to join' : `. It joins at ${defOf(to.key).joinAt}, and this would make ${Math.floor(to.trust + gain)}`)}
                </p>
              )}
              {need ? (
                drawing ? null : (
                  <button class="go big" onClick={() => g.beginDraw()}>
                    Lay a lane <Key k="R" />
                  </button>
                )
              ) : pl && !pl.ok && pl.toDst && !gone ? (
                <button class="go big" onClick={() => g.send(true)}>
                  Send anyway
                </button>
              ) : (
                <button class="go big" disabled={!pl?.ok || gone} onClick={() => g.send()}>
                  Send <Key k="Enter" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** Laying a new lane, or changing part of one, with nothing to send yet. */
export function LaneTray() {
  const g = game;
  const i = g.strokeInfo;
  const edit = g.tool === 'edit';
  const cap = batteryCap({ type: g.laneType, spare: false, cover: false });
  return (
    <section class="tray send see">
      <header>
        <h2>{edit ? <>Change <span>{g.sim.lane(g.editLane ?? '')?.name}</span></> : 'New lane'}</h2>
        <div class="seg types">
          {ROBOT_TYPES.map((t) => (
            <button key={t} class={g.laneType === t ? 'on' : ''} title={ROBOTS[t].blurb} onClick={() => g.setLaneType(t)}>
              For a {ROBOTS[t].name}
            </button>
          ))}
        </div>
        <Close f={() => g.cancelTool()} />
      </header>
      {!i && <p class="big">{g.stroke ? (edit ? 'Now click points around the trouble, and then the lane again where it should rejoin.' : 'Now point at the place or lane it should lead to. Points you click on the way steer it.') : edit ? 'Click the lane where the change should begin.' : 'Click a place or a lane to start from, then where it should go. The route finds its own way, and points you click in between steer it.'}</p>}
      {i && (
        <div class="cols two">
          <div class="c2">
            <Ways />
            <SectionView s={i.section} load={i.load} />
            <Figs
              list={[
                { v: dur(i.survey.t), k: 'one way' },
                { v: pct(i.survey.battery / cap), k: 'of its battery', bad: i.survey.battery / cap > 0.6 },
                { v: pct(i.survey.fall), k: 'chance of a fall', bad: i.survey.fall > 0.15 },
                ...(i.survey.mule > 0.004 ? [{ v: pct(i.survey.mule), k: 'robbed on the way', bad: true }] : []),
              ]}
            />
            <Reasons s={i.survey} />
          </div>
          <div class="c3">
            <Access acc={i.access} />
            {g.shutOut().length > 0 && <p class="dimt bad">{g.shutOut().map((k) => `${ROBOTS[k].name}s`).join(' and ')} use this lane now, and could not take the new one.</p>}
            {g.leaves > 0.15 && <p class="dimt bad">It leaves {g.leaves.toFixed(1)} km of road behind.</p>}
            {g.rejoin && (
              <button class="go big" disabled={!g.stroke?.aim?.path && !g.stroke?.legs.length} onClick={() => g.takeDetour()}>
                Use this way <Key k="Enter" />
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** The ways to choose from while the pointer rests on where the lane should end. */
function Ways() {
  const g = game;
  const ways = g.ways();
  if (ways.length < 2) return null;
  return (
    <p class="waypick">
      {ways.map((w, i) => (
        <button key={w.kind} class={g.stroke!.pick === i ? 'on' : ''} onMouseEnter={() => g.pickWay(i)} onClick={() => g.takeWay(i)}>
          {wayName(w.kind)}
          <em>{dur(w.survey.t)}</em>
        </button>
      ))}
      <span>
        <Key k="Tab" /> next, <Key k="Enter" /> lays it
      </span>
    </p>
  );
}

/** Which robots can use a lane from end to end. */
export function Access({ acc }: { acc: Record<string, string> }) {
  return (
    <div class="access">
      {ROBOT_TYPES.map((t) => (
        <span key={t} class={acc[t] ? 'bad' : ''}>
          <Shape t={t} full={!acc[t]} />
          {ROBOTS[t].name}
          <em>{acc[t] ? acc[t].toLowerCase() : 'can pass'}</em>
        </span>
      ))}
    </div>
  );
}

/** One line of instructions, for jobs done by clicking places. */
export function NoteTray() {
  const g = game;
  const sim = g.sim;
  if (g.tool === 'target') {
    const r = sim.robot(g.sender);
    return (
      <section class="tray note">
        <h2>
          Send {r?.name} <span>click the place it should go to</span>
        </h2>
        <Close f={() => g.cancelTool()} />
      </section>
    );
  }
  const n = g.hubLinks().length;
  return (
    <section class="tray note">
      <h2>
        Connect {sim.nameOf(g.hub)} <span>click places to switch their standing order on or off</span>
      </h2>
      <span class="dimt">{n} connected</span>
      <button class="go" onClick={() => g.cancelTool()}>
        Done <Key k="Enter" />
      </button>
    </section>
  );
}
