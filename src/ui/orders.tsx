import { useState } from 'preact/hooks';
import { game } from '../game';
import { GOODS, type GoodId } from '../sim/goods';
import { promised } from '../sim/growth';
import { PLACE_DEFS } from '../sim/places';
import type { Order, Place } from '../sim/types';
import { clock, dur, short } from './bits';
import { Good } from './icons';
import { Asks } from './growth';
import { Repairs, Sites } from './works';

/** Places already joined by lanes, and the closest few that are not. The rest can wait. */
export function inReach(): Set<string> {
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

export function Orders() {
  const g = game;
  const s = g.sim;
  const [far, setFar] = useState(false);
  const reach = inReach();
  const src = (o: Order) => g.sourcesFor(o.node, o.good).length > 0;
  const only = g.ordersOf;
  const list = s.s.orders.filter((o) => !only || o.good === only).sort((a, b) => a.due - b.due);
  const near = list.filter((o) => reach.has(o.node) && src(o));
  const none = list.filter((o) => reach.has(o.node) && !src(o));
  const away = list.filter((o) => !reach.has(o.node));
  return (
    <>
      {!only && <Asks />}
      {!only && (g.sim.s.asks?.length || promised(g.sim)) && <h3>What people need now</h3>}
      {only && (
        <button class="fold" onClick={() => ((g.ordersOf = null), g.poke())}>
          Only {GOODS[only].name.toLowerCase()}. Show all orders
        </button>
      )}
      {near.map((o) => (
        <OrderRow key={o.id} o={o} />
      ))}
      {!near.length && <p class="empty">Nobody in reach is short of anything you can bring.</p>}
      {none.length > 0 && <h3>Nobody can spare these</h3>}
      {none.map((o) => (
        <OrderRow key={o.id} o={o} off />
      ))}
      {away.length > 0 && (
        <button class="fold" onClick={() => setFar(!far)}>
          {far ? 'Hide' : 'Show'} {away.length} from further away
        </button>
      )}
      {far && away.map((o) => <OrderRow key={o.id} o={o} off={!src(o)} />)}
      <Sites />
      <Repairs />
    </>
  );
}

/** Where something could come from once that place is connected. */
function madeAt(k: GoodId): string {
  const by = PLACE_DEFS.filter((d) => d.makes[k]).map((d) => game.sim.s.places.find((p) => p.key === d.key)!);
  const off = by.find((p) => !p.joined);
  return by.some((p) => p.joined) ? `None to spare${off ? `. ${off.name} makes it too` : ''}` : `Made at ${off?.name}, which is not connected yet`;
}

function OrderRow({ o, off }: { o: Order; off?: boolean }) {
  const g = game;
  const left = o.due - g.sim.min;
  const way = Math.min(g.sim.due(o.node, o.good), o.qty - o.done);
  const from = off ? '' : (g.sourcesFor(o.node, o.good, o.qty - o.done)[0]?.name ?? '');
  return (
    <button class={`ord ${g.draft?.order === o.id ? 'on' : ''}`} title={off ? madeAt(o.good) : `${o.qty - o.done} ${GOODS[o.good].name.toLowerCase()}, closest at ${from}${way ? `. ${way} on the way` : ''}`} onClick={() => g.openOrderCard(o)}>
      <Good g={o.good} />
      <b>{o.qty - o.done}</b>
      <span>
        {short(g.sim.nameOf(o.node))}
        <u>{GOODS[o.good].name}</u>
      </span>
      {way > 0 ? <i title={`${way} on the way`}>+{way}</i> : <i />}
      <em class={o.late || left < 120 ? 'bad' : ''}>{o.late ? 'late' : dur(left)}</em>
    </button>
  );
}

let kind: 'all' | 'bad' | 'good' = 'all';
export function Log() {
  const s = game.sim;
  const list = [...s.s.log].reverse().filter((l) => kind === 'all' || (kind === 'bad' ? l.kind === 'bad' || l.kind === 'warn' : l.kind === 'good'));
  return (
    <>
      <div class="seg">
        {([['all', 'All'], ['bad', 'Trouble'], ['good', 'Progress']] as const).map(([k, n]) => (
          <button key={k} class={kind === k ? 'on' : ''} onClick={() => ((kind = k), game.poke())}>
            {n}
          </button>
        ))}
      </div>
      {list.slice(0, 80).map((l, i) => (
        <button key={list.length - i} class={`log ${l.kind}`} onClick={() => l.ref && game.locate(l.ref) && game.select({ kind: game.kindOf(l.ref), id: l.ref }, true)}>
          <em>
            {Math.floor(l.t / 1440) + 1} {clock(l.t)}
          </em>
          <span>
            {l.text}
            {l.n ? ` (${l.n} times)` : ''}
          </span>
        </button>
      ))}
      {!list.length && <p class="empty">Nothing here yet.</p>}
    </>
  );
}
