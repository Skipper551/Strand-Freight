export type GoodId =
  | 'provisions'
  | 'medicine'
  | 'textiles'
  | 'parts'
  | 'electronics'
  | 'cells'
  | 'metals'
  | 'ceramics'
  | 'resins'
  | 'crystals';

export interface Good {
  id: GoodId;
  name: string;
  code: string;
  /** kilograms per crate */
  kg: number;
  /** how much a knock hurts it, 0..1 */
  fragile: number;
  /** how much timefall hurts it, 0..1 */
  rot: number;
  color: string;
  /** named in the plural */
  many: boolean;
}

const g = (id: GoodId, name: string, code: string, kg: number, fragile: number, rot: number, color: string): Good => ({
  id, name, code, kg, fragile, rot, color, many: /s$/.test(name),
});

export const GOODS: Record<GoodId, Good> = {
  provisions: g('provisions', 'Provisions', 'PRV', 10, 0.35, 1, '#a9d36b'),
  medicine: g('medicine', 'Medicine', 'MED', 5, 0.8, 0.8, '#ff8fa3'),
  textiles: g('textiles', 'Textiles', 'TEX', 7, 0.1, 0.9, '#d7b48a'),
  parts: g('parts', 'Machine parts', 'PRT', 13, 0.3, 0.5, '#b8c4d6'),
  electronics: g('electronics', 'Electronics', 'ELC', 6, 1, 0.7, '#7fb4ff'),
  cells: g('cells', 'Power cells', 'CEL', 11, 0.5, 0.4, '#ffe066'),
  metals: g('metals', 'Metals', 'MTL', 20, 0.05, 0.35, '#9aa7b5'),
  ceramics: g('ceramics', 'Ceramics', 'CER', 16, 0.7, 0.1, '#e39b6a'),
  resins: g('resins', 'Resins', 'RSN', 12, 0.1, 0.4, '#c79bff'),
  crystals: g('crystals', 'Chiral crystals', 'CHR', 8, 0.6, 0, '#5ff0e0'),
};
/** An amount in words. A single crate would read oddly with goods that are named in the plural. */
export const amount = (n: number, g: GoodId) => (n === 1 && GOODS[g].many ? `1 crate of ${GOODS[g].name.toLowerCase()}` : `${n} ${GOODS[g].name.toLowerCase()}`);
export const GOOD_IDS = Object.keys(GOODS) as GoodId[];
export type Stock = Partial<Record<GoodId, number>>;
export const kgOf = (items: { good: GoodId; qty: number }[]) => items.reduce((s, i) => s + GOODS[i.good].kg * i.qty, 0);
