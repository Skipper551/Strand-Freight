import { useEffect, useRef, useState } from 'preact/hooks';
import { game } from '../game';
import { GOODS, type GoodId, type Stock } from '../sim/goods';
import { ASKS, type AskKind, behind, built, cannotExpand, type Expansion, expansion, expansionCost, eaten, expansionsAt, gainOf, hardest, planComing, planLack, planName, planShare, promised, spareAll } from '../sim/growth';
import type { Ask, Place } from '../sim/types';
import { Bar, dur, low, short } from './bits';
import { Good } from './icons';

const goods = (s: Stock) => Object.keys(s) as GoodId[];
const lc = (t: string) => t[0].toLowerCase() + t.slice(1);

/** What something large takes. Coral where the network could not spare it today. */
function Takes({ need }: { need: Stock }) {
  return (
    <span class="costs">
      {goods(need).map((k) => {
        const have = Math.floor(spareAll(game.sim, k));
        return (
          <span key={k} title={`${need[k]} ${low(k)}, and the network can spare ${have}`} class={have < need[k]! ? 'bad' : ''}>
            <Good g={k} s={16} />
            {need[k]}
          </span>
        );
      })}
    </span>
  );
}

/** Something being built at a place: what has arrived, what is on its way, and how long is left. */
export function PlanView({ p, link }: { p: Place; link?: boolean }) {
  const g = game;
  const sim = g.sim;
  const [sure, setSure] = useState(false);
  const pl = p.plan!;
  const ask = pl.kind === 'ask';
  const gain = ask ? ASKS[pl.what as AskKind].gain(p) : `Adds ${what(p, expansion(pl.what))}`;
  const ready = planShare(pl) >= 1;
  const left = pl.until ? pl.until - sim.min : 0;
  const late = behind(sim, p);
  const hungry = goods(pl.need).filter((k) => eaten(sim, p, k));
  return (
    <div class={`plan ${late ? 'late' : ''}`}>
      <p class="hd">
        <b>{planName(pl)}</b>
        {ready ? <em>crew at work</em> : pl.until ? <em class={late ? 'bad' : ''}>{dur(left)} left</em> : <em>{Math.round(planShare(pl) * 100)}%</em>}
      </p>
      <p class="hint">{gain}.</p>
      {ready ? (
        <p class="crew">
          <Bar v={pl.progress} tone="net" />
          <span>{dur((1 - pl.progress) * pl.crew)} of work to go</span>
        </p>
      ) : (
        goods(pl.need).map((k) => {
          const got = pl.got[k] ?? 0;
          const need = pl.need[k]!;
          const lack = planLack(p, k);
          const way = planComing(sim, p, k);
          const half = eaten(sim, p, k);
          const from = lack > way && g.sourcesFor(p.id, k)[0];
          return (
            <button
              key={k}
              class="stock mat"
              disabled={!lack}
              title={!lack ? `All the ${low(k)} are here` : from ? `Send ${low(k)} from ${from.name}${half ? '. Half of what arrives goes to the works, and people live on the rest' : ''}` : lack > way ? `No connected place can spare ${low(k)} now` : 'The rest is on its way'}
              onClick={() => (from ? g.openDraft(p.id, k, (lack - way) * (half ? 2 : 1)) : g.select({ kind: 'good', id: k }))}
            >
              <Good g={k} />
              <span>{GOODS[k].name}</span>
              <Bar v={got / need} tone="net" way={way / need} />
              <b>
                {Math.floor(got)}/{need}
              </b>
              <span class="r">{!lack ? 'all here' : way >= lack ? 'coming' : from ? 'Send' : 'none spare'}</span>
            </button>
          );
        })
      )}
      {!ready && hungry.length > 0 && <p class="hint">{short(p.name)} lives from hand to mouth on {hungry.map(low).join(' and ')}, so half of each delivery goes to its people and half to the works.</p>}
      <p class="acts">
        {link && (
          <button class="a" onClick={() => g.select({ kind: 'place', id: p.id }, true)}>
            Show {short(p.name)}
          </button>
        )}
        {!ready && (
          <button class="a" onClick={() => (sure ? g.callOff(p.id) : setSure(true))}>
            {!sure ? 'Call it off' : ask ? 'Yes, break the promise and lose trust' : 'Yes, call it off'}
          </button>
        )}
      </p>
    </div>
  );
}

const what = (p: Place, e: Expansion) => {
  const n = Math.round(gainOf(p, e));
  return e.thrift ? `${n} a day it no longer has to be sent` : `${n} ${low(e.good)} a day`;
};

function Way({ p, e, named }: { p: Place; e: Expansion; named?: boolean }) {
  const why = cannotExpand(p);
  const n = built(p, e.key);
  const need = expansionCost(p, e);
  const row = useRef<HTMLDivElement>(null);
  const on = !named && game.expandFor === e.good;
  useEffect(() => {
    if (on) row.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  return (
    <div class={`way ${why ? 'off' : ''} ${on ? 'on' : ''}`} ref={row}>
      <Good g={e.good} />
      <p>
        <b>{named ? `${short(p.name)}: ${lc(e.name)}` : e.name}</b>
        {n > 0 && <em title={`Built ${n === 1 ? 'once' : `${n} times`} already`}>{n + 1}</em>}
        <span>{e.thrift ? `Saves ${what(p, e)}` : `+${what(p, e)}`}</span>
      </p>
      <button disabled={!!why} title={why || hardest(game.sim, need).text} onClick={() => game.expand(p.id, e.key)}>
        Expand
      </button>
      <Takes need={need} />
    </div>
  );
}

/** What a place could make more of. */
export function Expand({ p }: { p: Place }) {
  if (!p.joined || p.plan) return null;
  const why = cannotExpand(p);
  return (
    <>
      <h3>
        Expand <span>coral is more than can be spared</span>
      </h3>
      {why && <p class="hint">{why}.</p>}
      {expansionsAt(p).map((e) => (
        <Way key={e.key} p={p} e={e} />
      ))}
    </>
  );
}
/** Every place that could make more of one good. */
export function Remedies({ list }: { list: { p: Place; e: Expansion; why: string }[] }) {
  if (!list.length) return null;
  return (
    <>
      <h3>
        Make more of it <span>coral is more than can be spared</span>
      </h3>
      {list.map((r) => (
        <Way key={r.e.key} p={r.p} e={r.e} named />
      ))}
    </>
  );
}

export function AskCard({ a, link }: { a: Ask; link?: boolean }) {
  const g = game;
  const p = g.sim.place(a.node);
  if (!p) return null;
  const k = ASKS[a.what as AskKind];
  return (
    <div class="plan ask">
      <p class="hd">
        <b>{k.name}</b>
        {link && (
          <button class="a" title={`Show ${p.name} on the map`} onClick={() => g.select({ kind: 'place', id: p.id }, true)}>
            {short(p.name)}
          </button>
        )}
      </p>
      <p>{k.gain(p)}.</p>
      {!link && <p class="hint">{k.why}.</p>}
      <Takes need={a.need} />
      <p class="hint">
        {hardest(g.sim, a.need).text}. {a.days} days to deliver it.
      </p>
      <button class="go" disabled={!!p.plan} title={p.plan ? `${planName(p.plan)} at ${p.name} comes first` : ''} onClick={() => g.promise(a.id)}>
        Promise it
      </button>
    </div>
  );
}

/** At the top of the orders: what has been promised, or what could be. */
export function Asks() {
  const sim = game.sim;
  const p = promised(sim);
  if (p)
    return (
      <>
        <h3 class="first">
          Promised to {short(p.name)} <span>one at a time</span>
        </h3>
        <PlanView p={p} link />
      </>
    );
  const list = sim.s.asks ?? [];
  if (!list.length) return null;
  return (
    <>
      <h3 class="first">
        You can promise one <span>{dur(list[0].until - sim.min)} to decide</span>
      </h3>
      {list.map((a) => (
        <AskCard key={a.id} a={a} link />
      ))}
      <p class="hint">Keep it and the region has it for good. Miss it and people leave, and trust goes with them.</p>
    </>
  );
}
