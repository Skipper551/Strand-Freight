import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { game } from '../game';
import { GOODS, type GoodId } from '../sim/goods';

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

export function Chip({ g, q, children }: { g: GoodId; q?: number; children?: ComponentChildren }) {
  return (
    <span class="chip" title={GOODS[g].name}>
      <i style={{ background: GOODS[g].color }} />
      {q !== undefined && <b>{Math.floor(q)}</b>} {GOODS[g].name}
      {children}
    </span>
  );
}
export function Bar({ v, tone, mark }: { v: number; tone?: string; mark?: number }) {
  const t = tone ?? (v > 0.6 ? 'good' : v > 0.3 ? 'warn' : 'bad');
  return (
    <span class={`bar ${t}`}>
      <i style={{ width: `${Math.min(100, Math.max(0, v * 100))}%` }} />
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
