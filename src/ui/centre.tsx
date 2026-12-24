import { useState } from 'preact/hooks';
import { game } from '../game';
import { baseCrew, capacity, centreCost, centreCrew, dropWorks, extend, farCrew, FIRST, holds, idleWhy, limits, MOD_IDS, MODS, removeCentre, serves, shareOf, STORE_BLOCK, total, worksNeed } from '../sim/centre';
import { standingOpen } from '../sim/commands';
import { GOOD_IDS, GOODS, type GoodId } from '../sim/goods';
import type { Place } from '../sim/types';
import { Bar, Cause, Costs, dur, Figs, low, many, Row, Sheet, Why } from './bits';
import { Good } from './icons';
import { RainNote } from './wild';

/** Module steppers for a centre that is about to be placed. */
export function CentreTool() {
  const g = game;
  const m = g.mods;
  return (
    <div class="held dcs">
      <div>
        <h2>
          Distribution centre <span>click a spot on a lane</span>
        </h2>
        <div class="mods">
          {MOD_IDS.map((k) => (
            <div key={k} title={MODS[k].blurb}>
              <span>{k === 'store' ? 'Crates of storage' : MODS[k].many[0].toUpperCase() + MODS[k].many.slice(1)}</span>
              <button aria-label={`Fewer ${MODS[k].many}`} disabled={m[k] <= MODS[k].min} onClick={() => ((m[k] -= 1), g.poke())}>
                -
              </button>
              <b>{k === 'store' ? m.store * STORE_BLOCK : m[k]}</b>
              <button aria-label={`More ${MODS[k].many}`} disabled={m[k] >= MODS[k].max} onClick={() => ((m[k] += 1), g.poke())}>
                +
              </button>
            </div>
          ))}
        </div>
      </div>
      <div>
        <p>
          <Costs need={centreCost(m)} />
        </p>
        <p class="hint">
          {dur(centreCrew(m))} of crew time once it is all there.
          {!m.bays && <span class="bad"> Without charging bays robots cannot wait or charge there.</span>}
        </p>
        <button class="a" onClick={() => ((g.mods = { ...FIRST }), g.poke())}>
          Back to the usual layout
        </button>
      </div>
    </div>
  );
}

export function CentrePanel({ p }: { p: Place }) {
  const g = game;
  const sim = g.sim;
  const [pick, setPick] = useState(false);
  const dc = p.dc!;
  const cap = capacity(p);
  const have = total(p.stock);
  const hold = holds(sim, p);
  const shown = GOOD_IDS.filter((k) => hold.includes(k) || (p.stock[k] ?? 0) >= 1);
  const links = serves(sim, p.id);
  const stop = limits(sim, p);
  const idle = idleWhy(sim, p);
  const far = farCrew(sim, p);
  const here = sim.s.robots.filter((r) => r.at === p.id);
  const more = (k: keyof typeof MODS) => {
    const e = extend(sim, p, k);
    if (e) g.say(e, 'bad');
    g.poke();
  };
  return (
    <Sheet
      kind="Distribution centre"
      name={p.name}
      foot={
        standingOpen(sim) && (
          <>
            <button class="go" onClick={() => g.beginConnect(p.id)}>
              Connect places
            </button>
            <button onClick={() => g.supply(p.id)}>Send supplies</button>
          </>
        )
      }
    >
      <p class="blurb">{links.length ? `Serves ${links.map((q) => q.name).join(', ')}.` : 'It serves nobody yet. Connect the places it should keep supplied.'}</p>
      {stop.map((l) => (
        <div key={l.mod} class="why bad">
          <p>
            <b>{l.mod === 'store' ? 'Storage is' : `${MODS[l.mod].many[0].toUpperCase()}${MODS[l.mod].many.slice(1)} are`} the bottleneck.</b> {l.text}. {l.fix}.
          </p>
          <button onClick={() => more(l.mod)}>Add {l.mod === 'store' ? 'storage' : `a ${MODS[l.mod].name.toLowerCase()}`}</button>
        </div>
      ))}
      {!stop.length && idle && links.length > 0 && <Cause a={{ tone: 'warn', text: 'Nothing to pass on', fix: idle }} />}
      {far && (
        <div class="why warn">
          <p>
            <b>Its robots wait far away.</b> {far}.
          </p>
          <button
            onClick={() => {
              const q = baseCrew(sim, p);
              g.say(`${q.name} has ${sim.s.robots.filter((r) => r.group === q.id).length} robots and waits here`, 'good');
              g.poke();
            }}
          >
            Base a crew here
          </button>
        </div>
      )}
      {!stop.length && !idle && <Why id={p.id} />}
      <h3>
        Capacity <span>in use, last half day</span>
      </h3>
      {MOD_IDS.map((k) => {
        const n = k === 'store' ? cap : p[k];
        const busy = k === 'store' ? have / cap : (p.flow?.[k].busy ?? 0);
        const wait = k === 'store' ? 0 : (p.flow?.[k].queue ?? 0);
        const plus = dc.works?.mods[k] ?? 0;
        const cost = MODS[k].cost;
        return (
          <div key={k} class={`modrow ${busy > 0.9 || wait > 0.6 ? 'low' : ''}`} title={MODS[k].blurb}>
            <b>{n}</b>
            <span>
              {k === 'store' ? 'crates of storage' : n === 1 ? MODS[k].name.toLowerCase() : MODS[k].many}
              {plus > 0 && <em> +{k === 'store' ? plus * STORE_BLOCK : plus}</em>}
            </span>
            <Bar v={busy} tone={busy > 0.9 ? 'bad' : 'net'} />
            <span class="r">{k === 'store' ? `${Math.floor(have)} in` : wait > 0.05 ? `${wait.toFixed(1)} wait` : `${Math.round(busy * 100)}%`}</span>
            <button title={`Add one: ${(Object.keys(cost) as GoodId[]).map((c) => `${cost[c]} ${low(c)}`).join(', ')}`} aria-label={`Add a ${MODS[k].name.toLowerCase()}`} onClick={() => more(k)}>
              +
            </button>
          </div>
        );
      })}
      {dc.works && (
        <>
          <h3>
            Extension <span>{dc.works.progress > 0 ? `${Math.floor(dc.works.progress * 100)}% built` : 'from its own stock first'}</span>
          </h3>
          {dc.works.progress > 0 && <Bar v={dc.works.progress} tone="net" />}
          {dc.works.progress === 0 &&
            (Object.keys(dc.works.need) as GoodId[]).map((k) => (
              <button key={k} class="stock mat" disabled={!worksNeed(p, k)} onClick={() => g.openDraft(p.id, k, worksNeed(p, k))}>
                <Good g={k} />
                <span>{GOODS[k].name}</span>
                <Bar v={(dc.works!.got[k] ?? 0) / dc.works!.need[k]!} tone="net" way={sim.due(p.id, k) / dc.works!.need[k]!} />
                <b>
                  {Math.floor(dc.works!.got[k] ?? 0)}/{dc.works!.need[k]}
                </b>
                <span class="r">{worksNeed(p, k) ? 'Send' : 'all here'}</span>
              </button>
            ))}
          {dc.works.progress === 0 && (
            <button class="a" onClick={() => (dropWorks(p), sim.recount(), g.poke())}>
              Cancel the extension
            </button>
          )}
        </>
      )}
      <h3>
        On the shelves{' '}
        <button class="a" onClick={() => setPick(!pick)}>
          {pick ? 'Done' : dc.hold ? 'your pick' : 'what its places use'}
        </button>
      </h3>
      {pick && (
        <div class="picks">
          <button class={!dc.hold ? 'on' : ''} onClick={() => ((dc.hold = dc.hold ? null : [...hold]), sim.links(), g.poke())}>
            Whatever its places use
          </button>
          <div>
            {GOOD_IDS.map((k) => (
              <button
                key={k}
                class={hold.includes(k) ? 'on' : ''}
                title={GOODS[k].name}
                aria-label={GOODS[k].name}
                aria-pressed={hold.includes(k)}
                onClick={() => {
                  dc.hold = hold.includes(k) ? hold.filter((q) => q !== k) : [...hold, k];
                  sim.links();
                  g.poke();
                }}
              >
                <Good g={k} />
              </button>
            ))}
          </div>
          <p class="hint">Storage is split evenly between the goods it keeps.</p>
        </div>
      )}
      {shown.map((k) => {
        const n = p.stock[k] ?? 0;
        const aim = shareOf(sim, p, k);
        const way = sim.due(p.id, k);
        return (
          <button key={k} class="stock mk" title={`See ${low(k)} across the network`} onClick={() => g.select({ kind: 'good', id: k })}>
            <Good g={k} />
            <span>{GOODS[k].name}</span>
            <Bar v={aim ? n / aim : 1} tone={aim ? 'net' : 'bad'} way={aim ? way / aim : 0} />
            <b>
              {Math.floor(n)}
              {way > 0 && <em>+{Math.round(way)}</em>}
            </b>
            <span class="r">{aim ? `of ${aim}` : 'not kept'}</span>
          </button>
        );
      })}
      {!shown.length && <p class="hint">Nothing yet.</p>}
      <Figs
        list={[
          { v: String(here.length), k: 'robots here' },
          { v: String(links.length), k: 'places served' },
          { v: `${Math.round((have / cap) * 100)}%`, k: 'full', bad: have / cap > 0.95 },
        ]}
      />
      <RainNote x={p.x} y={p.y} />
      <Row k="Track">
        <button class="a" onClick={() => (g.useTool('rail'), g.tool === 'rail' && g.railTo(p.id))}>
          Lay track from here
        </button>
      </Row>
      <Row k="No longer needed">
        <button
          class="a"
          onClick={() => {
            if (have >= 1 && !confirm(`Take down ${p.name}? The ${many(Math.floor(have), 'crate')} inside go with it.`)) return;
            const e = removeCentre(sim, p.id);
            if (e) return g.say(e, 'bad');
            g.select(null);
          }}
        >
          Take it down
        </button>
      </Row>
    </Sheet>
  );
}
