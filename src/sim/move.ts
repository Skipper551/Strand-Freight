import { Ground } from './terrain';
import { ROBOTS } from './robotTypes';
import type { RobotType } from './types';

export interface Step {
  /** cells per minute, 0 when blocked */
  v: number;
  /** battery units per cell */
  drain: number;
  /** chance of a fall in this cell */
  fall: number;
}

export interface CellInfo {
  ground: number;
  /** cross slope, percent */
  slope: number;
  /** climb along the direction of travel, percent, negative downhill */
  grade: number;
  /** 0..1 */
  trail: number;
  /** 0..1 road quality */
  road: number;
  bridge: boolean;
  rain: number;
}

/** Steepness a robot feels: full when climbing straight up, half when following a contour. */
export const steepness = (c: CellInfo) => Math.max(Math.abs(c.grade), 0.5 * c.slope) * (c.road > 0 || c.bridge ? 0.55 : 1);

export type Block = '' | 'scree' | 'deep' | 'steep';

export function blockReason(type: RobotType, c: CellInfo): Block {
  const spec = ROBOTS[type];
  const paved = c.bridge || (c.road > 0 && c.ground !== Ground.Deep);
  if (!paved && spec.ground[c.ground] === 0) return c.ground === Ground.Scree ? 'scree' : 'deep';
  if (steepness(c) > spec.maxSteep) return 'steep';
  return '';
}

const out: Step = { v: 0, drain: 0, fall: 0 };

/** The one movement model. Both the planner and the live robots use it. Returns a shared object. */
export function stepCost(type: RobotType, c: CellInfo, load: number, cond: number): Step {
  const spec = ROBOTS[type];
  if (blockReason(type, c)) {
    out.v = 0;
    out.drain = 0;
    out.fall = 1;
    return out;
  }
  const paved = c.bridge || (c.road > 0 && c.ground !== Ground.Deep);
  let g = paved ? 1 : spec.ground[c.ground];
  if (!paved && c.ground < Ground.Shallow) g += (1 - g) * 0.6 * c.trail + 0.12 * c.trail;
  if (c.road > 0 && !c.bridge) g *= 1 + (type === 'wheeled' ? 0.55 : 0.3) * c.road;
  const st = steepness(c) / spec.maxSteep;
  const slow = 1 / (1 + 1.6 * st * st + (c.grade > 0 ? 0.5 * st : 0));
  const v = spec.speed * g * slow * (1 - 0.22 * load) * (1 - 0.15 * c.rain) * (cond < 40 ? 0.8 : 1);
  let d = spec.drain * (0.55 + 0.45 / g) * (1 + 0.7 * load) * (1 + (c.grade > 0 ? 1.7 : 0.4) * st);
  if (!paved && c.ground === Ground.Deep) d *= 1.5;
  let f = 0.00012 + 0.0035 * st * st * st;
  if (!paved) f += [0, 0.0003, 0.0011, 0.0005, 0.0012, 0.014][c.ground] * (1 - 0.6 * c.trail);
  f *= spec.fall * (0.6 + 0.7 * load) * (1 + 0.8 * c.rain) * (1 + (100 - cond) / 120);
  if (paved) f *= 0.25;
  out.v = v;
  out.drain = d;
  out.fall = f;
  return out;
}
