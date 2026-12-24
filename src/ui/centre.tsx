import { useState } from 'preact/hooks';
import { game } from '../game';
import { baseCrew, capacity, centreCost, centreCrew, dropWorks, extend, farCrew, FIRST, holds, idleWhy, limits, MODS, MOD_IDS, removeCentre, serves, shareOf, STORE_BLOCK, total, worksNeed } from '../sim/centre';
import { standingOpen } from '../sim/commands';
import { GOOD_IDS, GOODS, type GoodId } from '../sim/goods';
import { DC_DEF } from '../sim/places';
import type { Place } from '../sim/types';
import { Bar, Chip, dur, many, Row } from './bits';
import { Costs } from './works';
import { RainNote } from './wild';

/** Module steppers for a centre that is about to be placed. */
export function CentreTool() {
  const g = game;
  const m = g.mods;
  return (
    <aside class="right">
      <button class="x" onClick={() => g.cancelTool()}>
        Cancel
      </button>
      <h3>{DC_DEF.name}</h3>
      <p class="sub">{DC_DEF.blurb} Choose its modules, then click a spot on a lane. You can add more later.</p>
      <div class="mods">
        {MOD_IDS.map((k) => (
          <div key={k} title={MODS[k].blurb}>
            <span>{MODS[k].name}</span>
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
      {!m.bays && <p class="note warn">Without charging bays it is not a base, so robots cannot wait or charge there.</p>}
      <h4>Materials</h4>
      <Costs need={centreCost(m)} />
      <p class="note">Crew time {dur(centreCrew(m))} once everything is there.</p>
      <button class="ghost" onClick={() => ((g.mods = { ...FIRST }), g.poke())}>
        Back to the usual layout
      </button>
    </aside>
  );
}

export function CentrePanel({ p, close }: { p: Place; close: preact.ComponentChildren }) {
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
    <aside class="right">
      {close}
      <h3>{p.name}</h3>
      <p class="sub">{DC_DEF.name}. {links.length ? `Serves ${links.map((q) => q.name).join(', ')}.` : DC_DEF.blurb}</p>
      {stop.map((l) => (
        <p key={l.mod} class="limit">
          <b>{MODS[l.mod].name}s are the bottleneck.</b> {l.text}. <span>{l.fix}.</span>
        </p>
      ))}
      {!stop.length && <p class={idle ? 'note warn' : 'note'}>{idle ? `${idle}.` : 'Nothing is holding it up.'}</p>}
      {far && (
        <p class="note warn">
          {far}.{' '}
          <button
            class="link"
            onClick={() => {
              const q = baseCrew(sim, p);
              g.say(`${q.name} has ${sim.s.robots.filter((r) => r.group === q.id).length} robots and waits here`, 'good');
              g.tab = 'routine';
              g.poke();
            }}
          >
            Base a crew here
          </button>
        </p>
      )}
      <h4>
        Modules <em>in use, last half day</em>
      </h4>
      {MOD_IDS.map((k) => {
        const n = k === 'store' ? cap : p[k];
        const busy = k === 'store' ? have / cap : (p.flow?.[k].busy ?? 0);
        const wait = k === 'store' ? 0 : (p.flow?.[k].queue ?? 0);
        const plus = dc.works?.mods[k] ?? 0;
        const cost = MODS[k].cost;
        return (
          <div key={k} class="modrow" title={MODS[k].blurb}>
            <span>
              <b>{n}</b> {k === 'store' ? 'crate storage' : n === 1 ? MODS[k].name.toLowerCase() : MODS[k].many}
              {plus > 0 && <i> +{k === 'store' ? plus * STORE_BLOCK : plus} on order</i>}
            </span>
            <Bar v={busy} tone={busy > 0.9 ? 'bad' : busy > 0.7 ? 'warn' : 'net'} />
            <em class={wait > 0.6 ? 'warn' : ''}>{k === 'store' ? `${Math.floor(have)} in` : wait > 0.05 ? `${wait.toFixed(1)} wait` : `${Math.round(busy * 100)}%`}</em>
            <button title={`Add one: ${(Object.keys(cost) as GoodId[]).map((c) => `${cost[c]} ${GOODS[c].name.toLowerCase()}`).join(', ')}`} aria-label={`Add a ${MODS[k].name.toLowerCase()}`} onClick={() => more(k)}>
              +
            </button>
          </div>
        );
      })}
      {dc.works && (
        <div class="needs">
          <p class="note">
            {dc.works.progress > 0
              ? `The crew is building the extension, ${Math.floor(dc.works.progress * 100)}% done.`
              : 'The extension starts once these are here. They come out of its own stock first, then with whatever is hauled in.'}
          </p>
          {dc.works.progress === 0 &&
            (Object.keys(dc.works.need) as GoodId[]).map((k) => (
              <button key={k} disabled={!worksNeed(p, k)} onClick={() => g.openDraft(p.id, k, worksNeed(p, k))}>
                <Chip g={k} />
                <span class="v">
                  {Math.floor(dc.works!.got[k] ?? 0)}/{dc.works!.need[k]}
                  {sim.due(p.id, k) > 0 && <i> +{sim.due(p.id, k)}</i>}
                </span>
                <em>{worksNeed(p, k) ? 'Send' : 'done'}</em>
              </button>
            ))}
          {dc.works.progress === 0 && (
            <button class="ghost" onClick={() => (dropWorks(p), sim.recount(), g.poke())}>
              Cancel the extension
            </button>
          )}
        </div>
      )}
      <h4>
        On the shelves <em>{dc.hold ? 'your pick' : 'follows what it serves'}</em>
      </h4>
      {shown.map((k) => {
        const n = p.stock[k] ?? 0;
        const aim = shareOf(sim, p, k);
        const way = sim.due(p.id, k);
        return (
          <div key={k} class="stockrow">
            <Chip g={k} />
            <span class="v">
              {Math.floor(n)}
              {way > 0 && <i> +{way}</i>}
            </span>
            <Bar v={aim ? n / aim : 1} tone={aim ? undefined : 'bad'} />
            <em class={aim ? '' : 'warn'}>{aim ? `of ${aim}` : 'not kept'}</em>
          </div>
        );
      })}
      {!shown.length && <p class="note">Nothing yet.</p>}
      <button class="ghost" onClick={() => setPick(!pick)}>
        {pick ? 'Done choosing' : 'Choose what it keeps'}
      </button>
      {pick && (
        <div class="picks">
          <label class="tick">
            <input type="checkbox" checked={!dc.hold} onChange={() => ((dc.hold = dc.hold ? null : [...hold]), sim.links(), g.poke())} /> Follow what the places it serves use
          </label>
          {GOOD_IDS.map((k) => (
            <label key={k} class="tick">
              <input
                type="checkbox"
                checked={hold.includes(k)}
                onChange={() => {
                  dc.hold = hold.includes(k) ? hold.filter((q) => q !== k) : [...hold, k];
                  sim.links();
                  g.poke();
                }}
              />{' '}
              {GOODS[k].name}
            </label>
          ))}
          <p class="note">Storage is split evenly between the goods it keeps.</p>
        </div>
      )}
      <h4>Traffic</h4>
      <Row k="Robots here">{here.length}</Row>
      {standingOpen(sim) && (
        <div class="pair">
          <button class="ghost" onClick={() => g.openStanding('p0', p.id)}>
            Standing order in
          </button>
          <button class="ghost" onClick={() => g.openStanding(p.id)}>
            Standing order out
          </button>
        </div>
      )}
      <button class="ghost" onClick={() => (g.useTool('rail'), g.tool === 'rail' && g.railTo(p.id))}>
        Lay track from here
      </button>
      <RainNote x={p.x} y={p.y} />
      <button
        class="ghost"
        onClick={() => {
          if (have >= 1 && !confirm(`Take down ${p.name}? The ${many(Math.floor(have), 'crate')} inside go with it.`)) return;
          const e = removeCentre(sim, p.id);
          if (e) return g.say(e, 'bad');
          g.select(null);
          g.poke();
        }}
      >
        Take it down
      </button>
    </aside>
  );
}
