import type { Stock } from './goods';
import type { RobotType } from './types';

export interface RobotSpec {
  type: RobotType;
  name: string;
  code: string;
  blurb: string;
  /** cells per game minute on open flat ground */
  speed: number;
  capacity: number;
  battery: number;
  drain: number;
  /** steepest ground it can climb, percent */
  maxSteep: number;
  /** speed multiplier by ground: open, forest, scree, ruins, shallow, deep. 0 is impassable */
  ground: number[];
  fall: number;
  cost: Stock;
  /** assembly time in game minutes */
  build: number;
}

export const ROBOTS: Record<RobotType, RobotSpec> = {
  light: {
    type: 'light', name: 'Stilt', code: 'ST', blurb: 'Light legged. Nimble, goes almost anywhere, carries little.',
    speed: 1.55, capacity: 90, battery: 100, drain: 0.4, maxSteep: 48,
    ground: [1, 0.78, 0.7, 0.82, 0.6, 0.28], fall: 1.15,
    cost: { parts: 3, cells: 2, metals: 2 }, build: 180,
  },
  heavy: {
    type: 'heavy', name: 'Drover', code: 'DR', blurb: 'Heavy legged. Slow and thirsty, hauls three times as much.',
    speed: 1.0, capacity: 280, battery: 190, drain: 0.78, maxSteep: 34,
    ground: [1, 0.68, 0.6, 0.8, 0.62, 0.3], fall: 0.85,
    cost: { parts: 6, cells: 4, metals: 6 }, build: 300,
  },
  wheeled: {
    type: 'wheeled', name: 'Courser', code: 'CO', blurb: 'Fast wheeled. Cannot cross scree, deep rivers or steep slopes.',
    speed: 2.9, capacity: 170, battery: 170, drain: 0.5, maxSteep: 16,
    ground: [0.9, 0.45, 0, 0.62, 0.35, 0], fall: 0.7,
    cost: { parts: 5, cells: 4, metals: 4, resins: 3 }, build: 240,
  },
};
export const ROBOT_TYPES: RobotType[] = ['light', 'heavy', 'wheeled'];

export const SPARE_KG: Record<RobotType, number> = { light: 14, heavy: 30, wheeled: 24 };
export const COVER_KG: Record<RobotType, number> = { light: 6, heavy: 16, wheeled: 12 };

export interface Kit {
  type: RobotType;
  spare: boolean;
  cover: boolean;
}
export const batteryCap = (r: Kit) => ROBOTS[r.type].battery * (r.spare ? 1.55 : 1);
export const payload = (r: Kit) =>
  ROBOTS[r.type].capacity - (r.spare ? SPARE_KG[r.type] : 0) - (r.cover ? COVER_KG[r.type] : 0);
