import type { GoodId } from './goods';
import type { Place } from './types';

export interface PlaceDef {
  key: string;
  name: string;
  kind: 'city' | 'settlement';
  blurb: string;
  /** crates per day at size 1 */
  makes: Partial<Record<GoodId, number>>;
  uses: Partial<Record<GoodId, number>>;
  /** goods that slow production when missing */
  needs: GoodId[];
  /** distance and bearing from the home city, in cells and radians (y points south) */
  dist: [number, number];
  angle: [number, number];
  /** measure `dist` and `angle` from this place instead of the home city */
  near?: string;
  /** trust needed before it joins the chiral network */
  joinAt: number;
}

export const PLACE_DEFS: PlaceDef[] = [
  {
    key: 'harrow', name: 'Harrow Knot City', kind: 'city',
    blurb: 'Your first base. Foundries and cell plants, and a lot of people to feed.',
    makes: { metals: 120, resins: 70, cells: 80, parts: 6, electronics: 4 },
    uses: { provisions: 55, medicine: 14, textiles: 20, parts: 14, ceramics: 26, electronics: 6 },
    needs: ['provisions', 'parts'], dist: [0, 0], angle: [0, 0], joinAt: 0,
  },
  {
    key: 'tallow', name: 'Tallow Farm', kind: 'settlement',
    blurb: 'Terraced fields under old greenhouse frames. Feeds anyone who can fetch it.',
    makes: { provisions: 115, textiles: 16 },
    uses: { cells: 9, parts: 4, medicine: 4, resins: 5 },
    needs: ['cells', 'parts'], dist: [27, 32], angle: [-1.1, 0.2], joinAt: 18,
  },
  {
    key: 'kiln', name: 'Kiln Yard', kind: 'settlement',
    blurb: 'A clay works that never let its fires go out.',
    makes: { ceramics: 74 },
    uses: { provisions: 11, resins: 9, cells: 7, textiles: 3 },
    needs: ['resins', 'cells'], dist: [102, 114], angle: [-0.95, -0.6], joinAt: 18,
  },
  {
    key: 'lathe', name: 'Lathe Hollow', kind: 'settlement',
    blurb: 'Machinists in a drained quarry. They can fix or fake almost any part.',
    makes: { parts: 56, electronics: 10 },
    uses: { metals: 30, provisions: 12, cells: 7, medicine: 3 },
    needs: ['metals', 'cells'], near: 'kiln', dist: [32, 42], angle: [-0.4, 0.7], joinAt: 22,
  },
  {
    key: 'saltmarsh', name: 'Saltmarsh Infirmary', kind: 'settlement',
    blurb: 'A field hospital that grows its own cultures in the brine.',
    makes: { medicine: 46 },
    uses: { provisions: 13, textiles: 10, crystals: 5, ceramics: 6, cells: 6 },
    needs: ['provisions', 'textiles'], dist: [168, 186], angle: [0.12, 0.36], joinAt: 24,
  },
  {
    key: 'shardfall', name: 'Shardfall Station', kind: 'settlement',
    blurb: 'Prospectors working a crystal field the timefall keeps feeding.',
    makes: { crystals: 34 },
    uses: { provisions: 14, medicine: 7, cells: 10, parts: 5, textiles: 4 },
    needs: ['cells', 'provisions'], near: 'saltmarsh', dist: [34, 44], angle: [-1.1, 0.2], joinAt: 28,
  },
  {
    key: 'selwyn', name: 'Selwyn Knot City', kind: 'city',
    blurb: 'Across the whole region. Chip lines, looms and a harbour with no ships.',
    makes: { electronics: 60, textiles: 70, resins: 50, medicine: 14, provisions: 45 },
    uses: { provisions: 75, metals: 44, ceramics: 30, crystals: 16, cells: 22, parts: 16, medicine: 10 },
    needs: ['metals', 'cells'], dist: [0, 0], angle: [0, 0], joinAt: 38,
  },
  {
    key: 'cairn', name: 'Cairn Knot City', kind: 'city',
    blurb: 'Walled in by mountains. Deep mines, thin air, and no word in years.',
    makes: { metals: 110, crystals: 60, ceramics: 40 },
    uses: { provisions: 62, medicine: 24, textiles: 30, cells: 30, electronics: 22, parts: 24, resins: 20 },
    needs: ['provisions', 'parts'], dist: [0, 0], angle: [0, 0], joinAt: 50,
  },
];

/** Where settlements stood in regions made before they were spread out. Older saves still load on their own map. */
export const FIRST_LAYOUT: Record<string, { dist: [number, number]; angle: [number, number]; near?: string }> = {
  tallow: { dist: [27, 32], angle: [-1.1, 0.2] },
  kiln: { dist: [46, 56], angle: [0.55, 1.15] },
  lathe: { dist: [74, 86], angle: [-0.75, -0.2] },
  saltmarsh: { dist: [138, 158], angle: [0.12, 0.42] },
  shardfall: { dist: [205, 235], angle: [-0.22, 0.06] },
};

/** Distribution centres make and use nothing themselves. They are not part of the generated map. */
export const DC_DEF: PlaceDef = {
  key: 'dc', name: 'Distribution centre', kind: 'settlement', blurb: 'Holds goods close to where they are needed, so robots make short trips and trains have somewhere to unload.',
  makes: {}, uses: {}, needs: [], dist: [0, 0], angle: [0, 0], joinAt: 0,
};
const byKey = new Map([...PLACE_DEFS, DC_DEF].map((d) => [d.key, d]));
export const defOf = (key: string) => byKey.get(key)!;

/** A place robots can charge at and call home. */
export const isBase = (p: Place) => p.joined && (p.kind === 'city' || (p.kind === 'dc' && p.bays > 0));
