import { game } from '../game';
import { limits } from '../sim/centre';
import { closeLane, knows, standingOpen } from '../sim/commands';
import { moveAct } from '../sim/alerts';
import { output, storeCap, trustTop, usage } from '../sim/economy';
import { laneAccess, laneTrouble, pct } from '../sim/explain';
import { BROUGHT, daysLeft, flowOf, heldBack, verdict } from '../sim/flow';
import { GOODS, type GoodId } from '../sim/goods';
import { laneLen } from '../sim/lanes';
import { defOf } from '../sim/places';
import { planName, planShare, remedies, underway } from '../sim/growth';
import { sectionOf } from '../sim/section';
import type { Lane, Place } from '../sim/types';
import { Bar, dur, Figs, Key, low, many, Row, Sheet, short, Why } from './bits';
import { AskCard, Expand, PlanView, Remedies } from './growth';
import { Good } from './icons';
import { inReach } from './orders';
import { SectionView } from './section';
import { Access } from './send';
import { RainNote } from './wild';
import { PaveAll } from './works';

/** Every stock is drawn against the same four days, so they can be compared at a glance. */
const SCALE = 4;
const days = (n: number) => (n < 0.05 ? 'none' : n > 9 ? '9+ days' : `${n.toFixed(1)} days`);

export function PlacePanel({ p }: { p: Place }) {
  const g = game;
  const sim = g.sim;
  const d = defOf(p.key);
  const here = sim.s.robots.filter((r) => r.at === p.id);
  const send = (k: GoodId) => {
    const lack = sim.target(p, k) - (p.stock[k] ?? 0) - sim.due(p.id, k);
    if (g.sourcesFor(p.id, k).length) g.openDraft(p.id, k, Math.max(1, lack));
    else {
      g.select({ kind: 'good', id: k });
      g.say(`No connected place can spare ${low(k)}`);
    }
  };
  const held = heldBack(p);
  const ask = sim.s.asks?.find((a) => a.node === p.id);
  const promisedNow = !!sim.s.places.find((q) => q.plan?.kind === 'ask');
  const stop = p.joined ? limits(sim, p) : [];
  return (
    <Sheet
      kind={p.kind === 'city' ? 'City' : 'Settlement'}
      name={p.name}
      note={d.blurb}
      foot={
        <>
          <button class="go" onClick={() => g.supply(p.id)}>
            Send supplies <Key k="E" />
          </button>
          {standingOpen(sim) && knows(sim, p.id) ? (
            <button onClick={() => g.openStanding(p.id)}>Standing order</button>
          ) : (
            <button onClick={() => g.act({ do: 'reach', id: p.id, label: '' })}>Lay a lane</button>
          )}
        </>
      }
    >
      <p class="blurb">{d.blurb}</p>
      <Why id={p.id} not={p.plan?.kind === 'ask' ? 'pr' : undefined} />
      {p.plan && <PlanView p={p} />}
      {ask && !promisedNow && <AskCard a={ask} />}
      {p.effects.map((e) => (
        <p key={e.label} class={`hint ${e.kind === 'broken' ? 'bad' : ''}`}>
          {e.kind === 'broken' ? `You broke a promise here. Trust can only reach ${Math.round(trustTop(p))} for ${dur(e.until - sim.min)}` : `${e.label}, ${dur(e.until - sim.min)} to go`}.
        </p>
      ))}
      <h3>
        Needs <span>days left, of {SCALE}</span>
      </h3>
      {(Object.keys(d.uses) as GoodId[]).map((k) => {
        const n = daysLeft(p, k);
        const way = sim.due(p.id, k);
        return (
          <button key={k} class={`stock ${n < 0.5 ? 'low' : ''}`} title={`Send ${low(k)}. It has ${Math.floor(p.stock[k] ?? 0)} and wants ${Math.round(sim.target(p, k))}`} onClick={() => send(k)}>
            <Good g={k} />
            <span>{GOODS[k].name}</span>
            <Bar v={n / SCALE} tone={n < 0.5 ? 'bad' : 'ok'} way={way / Math.max(0.01, usage(p, k) * BROUGHT) / SCALE} />
            <b>
              {Math.floor(p.stock[k] ?? 0)}
              {way > 0 && <em>+{Math.round(way)}</em>}
            </b>
            <span class="r">{days(n)}</span>
          </button>
        );
      })}
      <h3>
        Makes <span>{p.joined ? 'in store' : 'to collect once it joins'}</span>
      </h3>
      {(Object.keys(d.makes) as GoodId[]).map((k) => (
        <button key={k} class="stock mk" title={`See ${low(k)} across the network`} onClick={() => g.select({ kind: 'good', id: k })}>
          <Good g={k} />
          <span>{GOODS[k].name}</span>
          <Bar v={(p.stock[k] ?? 0) / storeCap(p, k)} tone="net" />
          <b>{Math.floor(p.stock[k] ?? 0)}</b>
          <span class="r">{Math.round(output(p, k))} a day</span>
        </button>
      ))}
      {held && <p class="hint">{held}.</p>}
      <Expand p={p} />
      <div class="pairs">
        <p title={p.joined ? 'Deliveries on time raise it' : `It joins the network at ${d.joinAt}`}>
          <span>{p.joined ? 'Trust' : `Trust, joins at ${d.joinAt}`}</span>
          <b>{Math.floor(p.trust)}</b>
          <Bar v={p.trust / 100} tone="net" mark={p.joined ? undefined : d.joinAt / 100} />
        </p>
        <p title="How well it is supplied. Well supplied places grow">
          <span>Supplied</span>
          <b>{Math.round(p.sat * 100)}%</b>
          <Bar v={p.sat} tone={p.sat < 0.6 ? 'bad' : 'ok'} />
        </p>
        <p>
          <span>Size</span>
          <b>{p.size.toFixed(1)}</b>
          <em>{!p.joined ? 'steady' : p.sat > 0.6 ? 'growing' : p.sat < 0.56 ? 'shrinking' : 'steady'}</em>
        </p>
      </div>
      {p.joined && trustTop(p) < 98 && !p.effects.some((e) => e.kind === 'broken') && <p class="hint bad">It goes short, so trust {p.trust > trustTop(p) + 1 ? 'is falling to' : 'cannot pass'} {Math.round(trustTop(p))}.</p>}
      {stop.map((l) => (
        <p key={l.mod} class="hint bad">
          {l.text}. {l.fix}.
        </p>
      ))}
      {p.joined && (
        <p class="hint">
          {many(here.length, 'robot')} here. {p.docks} loading docks{p.bays > 0 && `, ${p.bays} charging bays, ${many(p.benches, 'repair bench', 'repair benches')}`}.
        </p>
      )}
      <RainNote x={p.x} y={p.y} />
    </Sheet>
  );
}

/** One good across the whole network: is enough made, who is short, and what would help. */
export function GoodPanel({ id }: { id: GoodId }) {
  const g = game;
  const sim = g.sim;
  const f = flowOf(sim, id);
  const v = verdict(sim, f);
  const top = Math.max(1, f.made, f.used);
  const orders = sim.s.orders.filter((o) => o.good === id).length;
  const away = sim.s.robots.reduce((n, r) => n + r.cargo.reduce((m, c) => m + (c.good === id ? c.qty : 0), 0), 0);
  const shelves = sim.s.places.filter((p) => p.dc && (p.stock[id] ?? 0) >= 1);
  const worst = f.users[0];
  const can = !!worst && g.sourcesFor(worst.p.id, id).length > 0;
  const made = underway(sim, id);
  const reach = inReach();
  const off = f.makers.find((m) => !m.on && reach.has(m.p.id));
  const send = (p: Place) => {
    if (g.sourcesFor(p.id, id).length) g.openDraft(p.id, id, Math.max(1, sim.target(p, id) - (p.stock[id] ?? 0) - sim.due(p.id, id)));
    else g.say(`No connected place can spare ${low(id)}`);
  };
  return (
    <Sheet
      kind="Across the network"
      name={GOODS[id].name}
      note={`${GOODS[id].kg} kg a crate${GOODS[id].fragile >= 0.7 ? ', breaks easily' : ''}${GOODS[id].rot >= 0.7 ? ', spoils in timefall' : ''}`}
      foot={
        <>
          {worst && !can && off ? (
            <button class="go" onClick={() => g.act({ do: 'reach', id: off.p.id, label: 'Connect' })}>
              Connect {short(off.p.name)}
            </button>
          ) : (
            <button class="go" disabled={!worst || !can} onClick={() => worst && send(worst.p)}>
              {!worst ? 'Nobody needs it' : can ? `Send to ${short(worst.p.name)}` : 'None to spare'}
            </button>
          )}
          <button disabled={!orders} onClick={() => ((g.tab = 'orders'), (g.ordersOf = id), g.poke())}>
            {orders ? many(orders, 'order') : 'No orders'}
          </button>
        </>
      }
    >
      <div class={`why ${v.tone}`}>
        <p>
          <b>{v.head}</b> {v.text}
        </p>
        {v.move && <button onClick={() => g.act(moveAct(sim, v.move!, id))}>{moveAct(sim, v.move, id).label}</button>}
      </div>
      {made.at.map((p) => (
        <button key={p.id} class="ln mk" title={`Show ${p.name}`} onClick={() => g.select({ kind: 'place', id: p.id }, true)}>
          <span>{planName(p.plan!)}</span>
          <Bar v={planShare(p.plan!)} tone="net" />
          <b>{Math.round(planShare(p.plan!) * 100)}%</b>
          <span class="r">{short(p.name)}</span>
        </button>
      ))}
      <h3>
        Balance <span>crates a day</span>
      </h3>
      <div class="bal">
        <p>
          <span>Made</span>
          <i>
            {f.makers.filter((m) => m.on).map((m, k) => (
              <u key={m.p.id} class={k % 2 ? 'gold d' : 'gold'} title={`${m.p.name}, ${Math.round(m.a)}`} style={{ width: `${(m.a / top) * 100}%` }} />
            ))}
          </i>
          <b>{Math.round(f.made)}</b>
        </p>
        <p>
          <span>Used</span>
          <i>
            {[...f.users].sort((a, b) => b.a - a.a).map((u, k) => (
              <u key={u.p.id} class={k % 2 ? 'd' : ''} title={`${u.p.name}, ${Math.round(u.a)}`} style={{ width: `${(u.a / top) * 100}%` }} />
            ))}
          </i>
          <b>{Math.round(f.used)}</b>
        </p>
      </div>
      {away > 0 && <p class="hint">{many(Math.round(away), 'crate')} {Math.round(away) === 1 ? 'is' : 'are'} on robots right now.</p>}
      {f.users.length > 0 && (
        <h3>
          Runs out first <span>days left</span>
        </h3>
      )}
      {f.users.map((u) => (
        <button key={u.p.id} class={`ln ${u.days < 0.5 ? 'low' : ''}`} title={`Send ${low(id)} to ${u.p.name}`} onClick={() => send(u.p)}>
          <span>{short(u.p.name)}</span>
          <Bar v={u.days / SCALE} tone={u.days < 0.5 ? 'bad' : 'ok'} way={sim.due(u.p.id, id) / Math.max(0.01, u.a) / SCALE} />
          <b>{Math.floor(u.p.stock[id] ?? 0)}</b>
          <span class="r">{days(u.days)}</span>
        </button>
      ))}
      <h3>
        Made at <span>a day</span>
      </h3>
      {f.makers.map((m) => (
        <button key={m.p.id} class={`ln mk ${m.on ? '' : 'off'}`} title={heldBack(m.p) || `${m.p.name} has ${Math.floor(m.p.stock[id] ?? 0)} in store`} onClick={() => g.select({ kind: 'place', id: m.p.id }, true)}>
          <span>{short(m.p.name)}</span>
          {m.on ? <Bar v={m.a / Math.max(1, ...f.makers.map((q) => q.a))} tone="net" /> : <span class="dimt no">not connected</span>}
          <b>{Math.round(m.a)}</b>
          <span class="r">{m.on ? `${Math.floor(sim.spare(m.p.id, id))} spare` : ''}</span>
        </button>
      ))}
      {f.makers.filter((m) => m.on && heldBack(m.p)).map((m) => (
        <p key={m.p.id} class="hint">
          {m.p.name}: {heldBack(m.p).toLowerCase()}.
        </p>
      ))}
      {(v.tone !== 'ok' || f.made < f.used * 1.15) && <Remedies list={remedies(sim, id)} />}
      {shelves.length > 0 && <h3>On centre shelves</h3>}
      {shelves.map((p) => (
        <button key={p.id} class="ln" onClick={() => g.select({ kind: 'place', id: p.id }, true)}>
          <span>{short(p.name)}</span>
          <i />
          <b>{Math.floor(p.stock[id] ?? 0)}</b>
          <span class="r" />
        </button>
      ))}
    </Sheet>
  );
}

export function LanePanel({ l }: { l: Lane }) {
  const g = game;
  const sim = g.sim;
  const acc = laneAccess(sim, l);
  const on = sim.s.robots.filter((r) => r.legs[0]?.lane === l.id && !r.at).length;
  const cells = new Set(sim.geo(l).cell);
  const road = sim.s.structs.filter((q) => q.kind === 'road' && q.state === 'done' && q.cells!.filter((c) => cells.has(c)).length > 3).map((q) => q.cond);
  let mule = 0;
  for (const c of sim.geo(l).cell) mule += sim.muleAt(c) * l.step;
  const t = laneTrouble(sim, l);
  const kit = { type: 'light' as const, spare: false, cover: false };
  const cut = sectionOf(sim, kit, [{ ...l, a: 0, b: l.pts.length / 2 - 1 }], 0, null);
  return (
    <Sheet
      kind={l.closed ? 'Lane, closed' : 'Lane'}
      name={l.name}
      foot={
        <>
          <button class="go" onClick={() => (t ? g.detour(l.id) : g.beginEdit(l.id))}>
            {t ? 'Lead it around' : 'Change part of it'}
          </button>
          <button onClick={() => (closeLane(sim, l.id, !l.closed), g.poke())}>{l.closed ? 'Open it again' : 'Close it'}</button>
        </>
      }
    >
      {t?.kind === 'block' && (
        <div class="why bad">
          <p>
            <b>Not every robot can pass.</b> {t.why}.
          </p>
        </div>
      )}
      {t?.kind === 'mule' && (
        <div class="why bad">
          <p>
            <b>It passes a MULE camp.</b> About {pct(1 - Math.exp(-mule))} chance of a robbery each trip.
          </p>
        </div>
      )}
      <SectionView s={cut} />
      <Figs
        list={[
          { v: (laneLen(l) / 10).toFixed(1), k: 'km' },
          { v: String(on), k: on === 1 ? 'robot on it' : 'robots on it' },
          ...(road.length ? [{ v: `${Math.round(Math.min(...road))}%`, k: 'worst road part', bad: Math.min(...road) < 45 }] : []),
        ]}
      />
      <Access acc={acc} />
      {road.length > 0 && <p class="hint">Below 70% a road part asks for repair materials and slows robots until it gets them. Below 10% it is no use.</p>}
      <PaveAll l={l} />
      <Row k="No longer needed">
        <button class="a" onClick={() => g.removeLane(l.id)}>
          Remove the lane
        </button>
      </Row>
    </Sheet>
  );
}
