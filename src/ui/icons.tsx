import type { ComponentChildren } from 'preact';
import type { Tool } from '../game';
import { GOODS, type GoodId } from '../sim/goods';
import type { RobotType } from '../sim/types';

/** Line drawings on a 16 unit square, used by the panels and by the map. */
export const GOOD_PATHS: Record<GoodId, string> = {
  provisions: 'M3 13C3 7 7 3 13 3c0 6-4 10-10 10zM3 13l6-6',
  medicine: 'M6 2.500h4V6h3.500v4H10v3.500H6V10H2.500V6H6z',
  textiles: 'M4 2.500v11M8 2.500v11M12 2.500v11M2.500 5h11M2.500 11h11',
  parts: 'M8 1.800l5.400 3.100v6.200L8 14.200l-5.400-3.100V4.900zM8 5.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400z',
  electronics: 'M4.500 4.500h7v7h-7zM6.500 4.500V2M9.500 4.500V2M6.500 14v-2.500M9.500 14v-2.500M4.500 6.500H2M4.500 9.500H2M14 6.500h-2.500M14 9.500h-2.500',
  cells: 'M4.500 4h7v9.500h-7zM6.500 4V2.300h3V4M6.300 7h3.400M6.300 10h3.400',
  metals: 'M2 13l1.400-4h4l1.400 4zM8.800 13l1.200-4h2.700L14 13zM5.200 7.500L6.600 3.500h3.600l1.400 4z',
  ceramics: 'M5 2.500h6l-1 2.800c2.600 1.800 2.600 5.700.200 8.200H5.800c-2.400-2.500-2.400-6.400.200-8.200z',
  resins: 'M8 2c3 3.800 4.500 5.700 4.500 7.900A4.400 4.400 0 0 1 8 14.200a4.400 4.400 0 0 1-4.500-4.300C3.500 7.700 5 5.800 8 2z',
  crystals: 'M8 1.500l4 4.500-4 8.500L4 6zM4 6h8',
};
export const SHAPES: Record<RobotType, string> = {
  light: 'M8 2l6 11H2z',
  heavy: 'M3 3h10v10H3z',
  wheeled: 'M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11z',
};

const ICONS = {
  orders: 'M4 5h10l4 4v10H4zM14 5v4h4M7 12h8M7 15.500h5',
  fleet: 'M11 4l4 4H7zM8 8v3l-3 7M14 8v3l3 7M11 8v10M7.500 11h7',
  routine: 'M5 7h9a4 4 0 0 1 0 8H8M10.500 12L8 15l2.500 3M3.500 7a1.500 1.500 0 1 0 3 0 1.500 1.500 0 1 0-3 0',
  build: 'M4 18h14M6 18v-6l5-5 5 5v6M11 7V3.500M8.500 14.500h5',
  log: 'M5 4.500v13M5 6h12M5 11h9M5 16h11',
  routes: 'M4 17c3 0 2-6 6-6s3-6 8-6M4 17h.01M18 5h.01',
  power: 'M12 3l-6 9h4l-1 7 7-10h-4.500z',
  rain: 'M7 4L5 9M12 4l-2 5M17 4l-2 5M8 12l-2 5M13 12l-2 5M18 12l-2 5',
  threat: 'M6 18L13 5M16 18L9 5M4 14h14',
  wear: 'M3 8h6l2 3 2-3h6M3 14h5l3 3 3-3h5',
  close: 'M5 5l12 12M17 5L5 17',
};
export type IconName = keyof typeof ICONS;

const TOOLS: Partial<Record<Tool, string>> = {
  draw: 'M6 40C18 40 16 24 28 24S38 8 50 8M6 40h.01M50 8h.01M28 24h.01',
  generator: 'M16 44h24M20 44V20h16v24M28 20V6M22 11h12M30 25l-5 8h5l-3 7',
  shelter: 'M6 26L28 10l22 16M12 24v20M44 24v20M6 44h44M20 32v6M28 30v6M36 32v6',
  road: 'M14 44L24 8M42 44L32 8M28 12v6M28 24v6M28 36v6',
  bridge: 'M4 26h48M4 32h48M10 32c6 0 6 12 6 12M46 32c-6 0-6 12-6 12M10 26C16 12 40 12 46 26M28 16v10',
  dc: 'M8 44V18l20-10 20 10v26zM16 44V30h10v14M32 30h10M32 36h10M32 42h10',
  rail: 'M20 6L14 46M36 6l6 40M19 14h18M17.500 24h21M16 34h24M14.500 43h27',
};

export function Ic({ k, s = 22 }: { k: IconName; s?: number }) {
  return (
    <svg class="ic" width={s} height={s} viewBox="0 0 22 22" aria-hidden="true">
      <path d={ICONS[k]} />
    </svg>
  );
}
export function Good({ g, s = 18 }: { g: GoodId; s?: number }) {
  return (
    <svg class="gi" width={s} height={s} viewBox="0 0 16 16" style={{ color: GOODS[g].color }} aria-hidden="true">
      <path d={GOOD_PATHS[g]} />
    </svg>
  );
}
export function Shape({ t, s = 16, full }: { t: RobotType; s?: number; full?: boolean }) {
  return (
    <svg class={full ? 'sh full' : 'sh'} width={s} height={s} viewBox="0 0 16 16" aria-hidden="true">
      <path d={SHAPES[t]} />
    </svg>
  );
}
export function ToolArt({ t }: { t: Tool }) {
  return (
    <svg class="art" width="56" height="52" viewBox="0 0 56 52" aria-hidden="true">
      <path d={TOOLS[t]} />
    </svg>
  );
}
export const Mark = () => (
  <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
    <path d="M4 20C10 20 8 13 13 13S16 6 22 6" />
    <circle cx="4" cy="20" r="2.500" />
    <circle cx="22" cy="6" r="2.500" />
  </svg>
);
export type Kids = ComponentChildren;
