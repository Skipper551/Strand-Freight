import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { game } from '../game';
import type { Alert } from '../sim/alerts';
import { amount, GOODS, type GoodId, type Stock } from '../sim/goods';
import { Good, Ic } from './icons';

export function useGame() {
  const [, set] = useState(0);
  useEffect(() => game.sub(() => set((n) => (n + 1) % 1e9)), []);
  return game;
}

export const dur = (m: number) => {
  if (!Number.isFinite(m)) return 'never';
  m = Math.max(0, Math.round(m));
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${String(mm).padStart(2, '0')}m` : `${mm}m`;
};
export const clock = (m: number) =>
  `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
export const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`;
export const num = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(1)}k` : String(Math.floor(n)));
/** Place names lose their second half where room is short. */
export const short = (t: string) => t.replace(/ (Knot City|Farm|Yard|Hollow|Infirmary|Station)/g, '').replace(/\bCentre /g, 'C. ');
export const low = (g: GoodId) => GOODS[g].name.toLowerCase();

export function Chip({ g, q, children }: { g: GoodId; q?: number; children?: ComponentChildren }) {
  return (
    <span class="chip" title={GOODS[g].name}>
      <Good g={g} s={16} />
      {q !== undefined && <b>{Math.floor(q)}</b>} {q !== undefined && Math.floor(q) === 1 ? amount(1, g).slice(2).replace(/^crate of /, '') : GOODS[g].name}
      {children}
    </span>
  );
}
/** Goods as icons with amounts. Coral where there is not enough. */
export function Costs({ need, have }: { need: Stock; have?: Stock }) {
  return (
    <span class="costs">
      {(Object.keys(need) as GoodId[]).map((k) => (
        <span key={k} title={`${need[k]} ${low(k)}${have && (have[k] ?? 0) < need[k]! ? `, ${Math.floor(have[k] ?? 0)} here` : ''}`} class={have && (have[k] ?? 0) < need[k]! ? 'bad' : ''}>
          <Good g={k} s={16} />
          {need[k]}
        </span>
      ))}
    </span>
  );
}
/** Healthy is quiet, low is coral, and cargo or progress is gold. */
export function Bar({ v, tone, mark, way = 0 }: { v: number; tone?: 'net' | 'bad' | 'ok'; mark?: number; way?: number }) {
  const w = Math.min(1, Math.max(0, v));
  return (
    <span class={`bar ${tone ?? (v > 0.3 ? 'ok' : 'bad')}`}>
      <i style={{ width: `${w * 100}%` }} />
      {way > 0 && <s style={{ left: `${w * 100}%`, width: `${Math.min(1 - w, way) * 100}%` }} />}
      {mark !== undefined && <u style={{ left: `${mark * 100}%` }} />}
    </span>
  );
}
export function Row({ k, children }: { k: ComponentChildren; children: ComponentChildren }) {
  return (
    <div class="row">
      <span>{k}</span>
      <span class="v">{children}</span>
    </div>
  );
}
export function Key({ k }: { k: string }) {
  return <kbd>{k}</kbd>;
}
/** Up to four figures side by side. */
export function Figs({ list }: { list: { v: string; k: string; bad?: boolean; title?: string }[] }) {
  return (
    <div class="figs" style={{ gridTemplateColumns: `repeat(${list.length}, 1fr)` }}>
      {list.map((f) => (
        <p key={f.k} class={f.bad ? 'warn' : ''} title={f.title}>
          <b>{f.v}</b>
          <span>{f.k}</span>
        </p>
      ))}
    </div>
  );
}

/** What is wrong with the thing on show, with a button that starts the fix. */
export function Why({ id, not }: { id: string; not?: string }) {
  const list = game.alerts().filter((a) => a.key !== not && (a.ref === id || a.refs?.includes(id)));
  return (
    <>
      {list.slice(0, 2).map((a) => (
        <Cause key={a.key} a={a} />
      ))}
    </>
  );
}
export function Cause({ a }: { a: Pick<Alert, 'text' | 'fix' | 'act' | 'tone'> }) {
  return (
    <div class={`why ${a.tone}`}>
      <p>
        <b>{a.text}.</b> {a.fix && `${a.fix}${/[.?]$/.test(a.fix) ? '' : '.'}`}
      </p>
      {a.act && <button onClick={() => game.act(a.act!)}>{a.act.label}</button>}
    </div>
  );
}

/** The one frame used for everything that can be selected. */
export function Sheet({ kind, name, note, children, foot }: { kind: ComponentChildren; name: string; note?: string; children: ComponentChildren; foot?: ComponentChildren }) {
  return (
    <aside class="insp">
      <header>
        <div>
          <p class="cap">{kind}</p>
          <h2 title={note}>{name}</h2>
        </div>
        <Close f={() => game.select(null)} />
      </header>
      <div class="body">{children}</div>
      {foot && <footer>{foot}</footer>}
    </aside>
  );
}
export function Close({ f }: { f: () => void }) {
  return (
    <button class="sq" title="Close (Esc)" aria-label="Close" onClick={f}>
      <Ic k="close" s={18} />
    </button>
  );
}
