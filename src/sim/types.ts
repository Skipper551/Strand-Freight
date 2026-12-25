import type { GoodId, Stock } from './goods';

export type RobotType = 'light' | 'heavy' | 'wheeled';

export interface Item {
  good: GoodId;
  qty: number;
}

export interface Effect {
  kind: string;
  label: string;
  until: number;
  /** multiplies output of one good, or all when good is absent */
  makeMul?: number;
  useMul?: number;
  good?: GoodId;
}

export interface Place {
  id: string;
  key: string;
  name: string;
  kind: 'city' | 'settlement' | 'dc';
  x: number;
  y: number;
  size: number;
  trust: number;
  joined: boolean;
  stock: Stock;
  /** share of recent demand met, per good, 0..1 */
  fill: Stock;
  sat: number;
  effects: Effect[];
  docks: number;
  bays: number;
  benches: number;
  /** robots under assembly */
  yard: { type: RobotType; done: number; total: number; group?: string | null }[];
  /** keeps assembling this type for a group whenever it can */
  auto: { type: RobotType; group: string | null } | null;
  received: number;
  sizeHist: number[];
  /** running averages over about half a day: share of slots in use, and robots waiting */
  flow?: Record<'docks' | 'bays' | 'benches', { busy: number; queue: number }>;
  /** distribution centres only */
  dc?: Centre;
  /** expansions, and how many times each has been built */
  works?: Record<string, number>;
  /** undertakings that were kept here, and what the region has from them */
  gifts?: Record<string, number>;
  /** what it is gathering materials for or building */
  plan?: Plan | null;
  /** how much more everyone needs than on the day the last place joined */
  appetite?: number;
}
/** An expansion or a promised undertaking, from the first crate to the last day of work. */
export interface Plan {
  kind: 'expand' | 'ask';
  what: string;
  need: Stock;
  got: Stock;
  /** 0..1 crew progress, once everything is there */
  progress: number;
  /** minutes of work */
  crew: number;
  from: number;
  until?: number;
}
/** Something large that a place asks for. */
export interface Ask {
  id: string;
  node: string;
  what: string;
  need: Stock;
  /** the offer stands until then */
  until: number;
  days: number;
}
/** Module counts of a distribution centre. Storage comes in blocks. */
export interface Mods {
  docks: number;
  bays: number;
  benches: number;
  store: number;
}
export interface Centre {
  store: number;
  /** goods it keeps, or null to follow what the places it serves use */
  hold: GoodId[] | null;
  /** modules on order */
  works: { mods: Partial<Mods>; need: Stock; got: Stock; progress: number } | null;
  /** crates passed on so far */
  sent?: number;
  /** crates passed on to settlements lately, and how many km off they are from here and from the closest maker, times crates */
  use?: { crates: number; near: number; far: number };
}

export type StructKind = 'generator' | 'shelter' | 'bridge' | 'road' | 'rail' | 'dc';
export interface Struct {
  id: string;
  kind: StructKind;
  name: string;
  x: number;
  y: number;
  state: 'supply' | 'build' | 'done' | 'ruined';
  need: Stock;
  got: Stock;
  /** 0..1 crew progress */
  progress: number;
  cond: number;
  /** cells covered, for roads, bridges and track */
  cells?: number[];
  pts?: number[];
  /** groups the segments of one long build */
  project?: string;
  born: number;
  /** why the crew has stopped */
  halted?: string;
  /** worn, and waiting for repair materials in `need` */
  fix?: boolean;
  /** what it took to build, kept while `need` holds a repair */
  full?: Stock;
  /** modules a distribution centre will open with */
  mods?: Mods;
  /** track depot: its line, and which end */
  rail?: string;
  side?: 0 | 1;
}

/** Track between two stations. */
export interface RailLine {
  id: string;
  name: string;
  a: string;
  b: string;
  pts: number[];
  step: number;
  /** building sites at each end */
  depots: string[];
  /** condition of each stretch, 0..100 */
  cond: number[];
}

export interface Train {
  id: string;
  name: string;
  line: string;
  state: 'assembly' | 'dock' | 'run';
  timer: number;
  /** station it stands at */
  at: string | null;
  dir: 1 | -1;
  /** position along the line, in samples */
  s: number;
  v: number;
  cargo: Item[];
  quality: number;
  /** leaves when full, or by the clock */
  rule: 'full' | 'timed';
  /** hours between departures */
  every: number;
  nextAt: number;
  since: number;
  wait: string;
  moved: number;
  x: number;
  y: number;
  px?: number;
  py?: number;
}

/** A band of timefall crossing the map in a straight line. Speeds are in cells an hour. */
export interface Front {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  wide: number;
  deep: number;
  power: number;
  t0: number;
  t1: number;
}
export interface BtArea {
  id: string;
  x: number;
  y: number;
  r: number;
  /** heading and speed of its own drift */
  a: number;
  v: number;
}
export interface Camp {
  id: string;
  x: number;
  y: number;
  /** 0.5 to 2.4 */
  str: number;
  since: number;
  /** crates stolen since this morning */
  loot: number;
  taken: number;
  /** leaves passers-by alone until then */
  quiet: number;
  last: number;
  next?: { x: number; y: number; at: number };
}
export interface WorldEvent {
  id: string;
  kind: 'outbreak' | 'boom' | 'fire' | 'harvest' | 'washout';
  node: string;
  good?: GoodId;
  at: number;
  until: number;
  on: boolean;
}
export interface Wild {
  fronts: Front[];
  nextFront: number;
  bts: BtArea[];
  camps: Camp[];
  events: WorldEvent[];
  nextEvent: number;
  /** recent cargo traffic by 800 m block */
  heat: number[];
}

export interface Lane {
  id: string;
  name: string;
  /** evenly spaced points, x0,y0,x1,y1... */
  pts: number[];
  step: number;
  closed: boolean;
  /** replaced or deleted, kept only while robots are still on it */
  retired: boolean;
}

export interface Leg {
  lane: string;
  a: number;
  b: number;
}

export type RobotState =
  | 'idle'
  | 'move'
  | 'load'
  | 'unload'
  | 'charge'
  | 'repair'
  | 'down'
  | 'stranded'
  | 'shelter';

export interface Job {
  kind: 'haul' | 'move' | 'rescue';
  src?: string;
  dst: string;
  items: Item[];
  phase: 'toSrc' | 'toDst';
  due: number;
  /** standing order that created it */
  so?: string;
  home?: string;
  started: number;
  /** what it does straight after, when it carries something on the way out to its real load */
  next?: Job;
}

export interface Robot {
  id: string;
  type: RobotType;
  name: string;
  group: string | null;
  battery: number;
  cond: number;
  spare: boolean;
  cover: boolean;
  /** node the robot is parked at, or null while on a lane */
  at: string | null;
  x: number;
  y: number;
  heading: number;
  state: RobotState;
  timer: number;
  /** why it is waiting, shown to the player */
  wait: string;
  waitSince: number;
  legs: Leg[];
  s: number;
  v: number;
  drain: number;
  job: Job | null;
  cargo: Item[];
  /** cargo condition 0..1 */
  quality: number;
  odo: number;
  hauled: number;
  born: number;
  /** charge level aimed for while charging */
  target: number;
  rescuer?: string;
  /** vertices where the plan says to charge */
  stops: string[];
  lastLeg?: Leg;
  /** position one tick ago, for smooth drawing */
  px?: number;
  py?: number;
}

export interface Order {
  id: string;
  node: string;
  good: GoodId;
  qty: number;
  done: number;
  posted: number;
  due: number;
  urgent: boolean;
  late: boolean;
}

export interface LogEntry {
  t: number;
  kind: 'good' | 'info' | 'warn' | 'bad';
  text: string;
  /** thing to focus on */
  ref?: string;
  x?: number;
  y?: number;
  n?: number;
}

export interface Group {
  id: string;
  name: string;
  color: string;
  home: string;
  /** haul materials to building sites */
  build: boolean;
  /** go and fetch stranded robots */
  rescue: boolean;
  caution: 'fast' | 'balanced' | 'safe';
  spare: boolean;
  cover: boolean;
}

export interface Standing {
  id: string;
  a: string;
  b: string;
  /** null means anything the other end wants */
  good: GoodId | null;
  both: boolean;
  group: string;
  priority: 1 | 2 | 3;
  /** fill the destination up to this share of its target */
  level: number;
  paused: boolean;
  moved: number;
  /** last reason nothing was sent */
  note: string;
}

/** What the bot that can play the game remembers. */
export interface BotState {
  on: boolean;
  group: string;
  /** places it has led a lane to */
  linked: string[];
  /** one-off jobs already done */
  done: string[];
  /** standing orders it made, so it never removes one of yours */
  orders: string[];
  /** its latest moves, newest last */
  said: { t: number; text: string; why: string; x?: number; y?: number }[];
  /** the last day it summed up */
  told?: number;
}
export interface State {
  bot?: BotState;
  v: number;
  seed: number;
  /** how the region's places are laid out; missing in saves from before settlements were spread out */
  layout?: number;
  tick: number;
  rng: number;
  nextId: number;
  places: Place[];
  structs: Struct[];
  lanes: Lane[];
  robots: Robot[];
  orders: Order[];
  groups: Group[];
  standing: Standing[];
  rails: RailLine[];
  trains: Train[];
  wild: Wild;
  log: LogEntry[];
  stats: { delivered: number; lost: number; kgkm: number; late: number; onTime: number; falls: number; days: DayStat[]; asks?: { done: number; failed: number; last?: { node: string; what: string; ok: boolean } }; run?: { days: number; best: number } };
  /** what places are asking for, two at a time */
  asks?: Ask[];
  nextAsk?: number;
  milestones: Record<string, number>;
}

export interface DayStat {
  day: number;
  delivered: number;
  robots: number;
  size: number;
  sat: number;
  trust: number;
}
