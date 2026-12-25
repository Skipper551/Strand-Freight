import { laneAccess, surveyLine, type Survey } from './explain';
import { resample } from './lanes';
import { gentleCost, robotCost, RouteField, smoothRoute, type Pt } from './route';
import { ROBOT_TYPES, ROBOTS, type Kit } from './robotTypes';
import type { Sim } from './sim';
import type { RobotType } from './types';

/** What a way is for: speed, an easy walk, or letting in a robot that the quickest one shuts out. */
export type WayKind = 'quick' | 'gentle' | RobotType;
export interface Way {
  kind: WayKind;
  /** the last stretch as the router found it */
  path: Pt[];
  /** the whole lane, rounded off, ready to be laid */
  line: Pt[];
  km: number;
  survey: Survey;
  access: Record<RobotType, string>;
  /** for each point of the path, how far it is from the nearest other way */
  apart: number[];
}
export const wayName = (k: WayKind) => (k === 'quick' ? 'Quickest' : k === 'gentle' ? 'Gentlest' : `Open to ${ROBOTS[k].name}s`);

/** Cells within which two ways count as the same. */
const SAME = 3;
const MOST = 3;
const gap = (p: Pt, line: Pt[]) => {
  let b = Infinity;
  for (const q of line) {
    const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
    if (d < b) b = d;
  }
  return Math.sqrt(b);
};

/**
 * Looks for ways that are worth choosing between. The searches start where the open stretch starts, are kept while the
 * pointer moves from one end to another, and only run once somebody waits for them.
 */
export class WayFinder {
  to: Pt | null = null;
  list: Way[] = [];
  private queue: WayKind[] = [];
  private fields = new Map<WayKind, RouteField>();

  constructor(private sim: Sim, private kit: Kit, private from: Pt, private legs: Pt[][], private load: number) {}

  /** Starts on the ways to one end, given the quickest. */
  aim(to: Pt, quick: Pt[]) {
    this.to = to;
    const q = this.make('quick', quick);
    this.list = [q];
    // Wheels come first: what they can use, every robot can.
    this.queue = [...ROBOT_TYPES].reverse().filter((t) => t !== this.kit.type && q.access[t]);
    this.queue.push('gentle');
  }
  drop() {
    this.to = null;
    this.list = [];
    this.queue = [];
  }
  get busy() {
    return this.queue.length > 0;
  }
  /** Searches for up to `ms`. True when another way was found. */
  grow(ms: number): boolean {
    const until = performance.now() + ms;
    while (this.to && this.queue.length) {
      const kind = this.queue[0];
      let f = this.fields.get(kind);
      if (!f) this.fields.set(kind, (f = new RouteField(this.sim, this.from, this.cost(kind))));
      while (f.state(this.to) === 'wait') {
        f.grow(1200);
        if (performance.now() > until) return false;
      }
      this.queue.shift();
      const path = f.path(this.to);
      if (path && this.admit(this.make(kind, path))) return true;
    }
    return false;
  }
  cost(kind: WayKind) {
    return kind === 'gentle' ? gentleCost(this.sim, this.kit.type) : robotCost(this.sim, kind === 'quick' ? this.kit.type : kind);
  }
  private make(kind: WayKind, path: Pt[]): Way {
    const line = smoothRoute(this.sim, [...this.legs, path].flat(), this.cost(kind));
    const lane = resample(line, 3);
    return { kind, path, line, km: ((lane.pts.length / 2 - 1) * lane.step) / 10, survey: surveyLine(this.sim, this.kit, lane, this.load), access: laneAccess(this.sim, lane), apart: [] };
  }
  /** Takes a way in if it goes elsewhere and is better at something. */
  private admit(w: Way): boolean {
    const [q] = this.list;
    if (this.list.length >= MOST || w.survey.blocks.length || w.km > q.km * 2.6) return false;
    if (w.kind === 'gentle') {
      const a = w.survey;
      const b = q.survey;
      if (!(a.fall < b.fall * 0.78 && b.fall - a.fall > 0.004) && a.battery > b.battery * 0.9) return false;
    } else if (w.access[w.kind as RobotType]) return false;
    // It must not be a way that is there already.
    if (this.list.some((o) => w.path.filter((p) => gap(p, o.path) > SAME).length < w.path.length * 0.2)) return false;
    this.list = [...this.list, w];
    for (const o of this.list) o.apart = o.path.map((p) => Math.min(...this.list.filter((v) => v !== o).map((v) => gap(p, v.path))));
    return true;
  }
}
