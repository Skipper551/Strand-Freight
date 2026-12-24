import type { Stock } from './goods';
import type { Sim } from './sim';
import type { Struct, StructKind } from './types';

export interface StructDef {
  kind: StructKind;
  name: string;
  blurb: string;
  cost: Stock;
  /** crew time in game minutes once the materials are there */
  crew: number;
}

export const STRUCTS: Record<'generator', StructDef> = {
  generator: {
    kind: 'generator', name: 'Generator', blurb: 'Charges robots that pass within 900 m, four at a time.',
    cost: { metals: 8, resins: 4, cells: 3 }, crew: 150,
  },
};

const LETTERS = ['Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Larch', 'Maple', 'Nettle', 'Oak', 'Pine', 'Rowan', 'Sedge', 'Thorn', 'Willow', 'Yew'];
export function siteName(sim: Sim, base: string) {
  const n = sim.s.structs.filter((s) => s.name.startsWith(base)).length;
  return `${base} ${LETTERS[n % LETTERS.length]}${n >= LETTERS.length ? ` ${Math.floor(n / LETTERS.length) + 1}` : ''}`;
}

export function placeStruct(sim: Sim, kind: 'generator', x: number, y: number): Struct {
  const d = STRUCTS[kind];
  const s: Struct = {
    id: sim.id('s'), kind, name: siteName(sim, d.name), x, y, state: 'supply', need: { ...d.cost }, got: {},
    progress: 0, cond: 100, born: sim.min,
  };
  sim.s.structs.push(s);
  sim.refresh();
  return s;
}

export function crewTime(s: Struct) {
  return s.kind === 'generator' ? STRUCTS.generator.crew : 200;
}

export function buildTick(sim: Sim, minutes: number) {
  let changed = false;
  for (const s of sim.s.structs) {
    if (s.state === 'supply') {
      if (Object.keys(s.need).every((g) => (s.got[g as keyof Stock] ?? 0) >= (s.need[g as keyof Stock] ?? 0))) {
        s.state = 'build';
        s.progress = 0;
        changed = true;
      }
    } else if (s.state === 'build') {
      s.progress += minutes / crewTime(s);
      if (s.progress >= 1) {
        s.state = 'done';
        s.cond = 100;
        changed = true;
        sim.log('good', `${s.name} is running`, { ref: s.id });
        if (!sim.s.milestones.power) sim.s.milestones.power = sim.min;
      }
    }
  }
  if (changed) sim.refresh();
}
