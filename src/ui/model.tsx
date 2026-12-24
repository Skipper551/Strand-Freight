import { GOODS, type GoodId } from '../sim/goods';
import { batteryCap, payload } from '../sim/robotTypes';
import type { Robot, RobotType } from '../sim/types';
import { GOOD_PATHS } from './icons';

/** Joints that wear, drawn from hip to foot. The far side is drawn first and fainter. */
type Limb = { d: string; far?: boolean; knee?: [number, number] };
const LEGS: Record<RobotType, Limb[]> = {
  light: [
    { d: 'M170 52L198 88 190 160h9', far: true },
    { d: 'M128 52L104 90 112 160h-9', far: true },
    { d: 'M206 48L250 92 236 160h12', knee: [250, 92] },
    { d: 'M98 48L52 90 68 160H56', knee: [52, 90] },
  ],
  heavy: [
    { d: 'M182 62L206 100 198 160h12', far: true },
    { d: 'M122 62L98 100 106 160H94', far: true },
    { d: 'M224 60L258 104 244 160h16', knee: [258, 104] },
    { d: 'M196 66L216 112 208 160h14', knee: [216, 112] },
    { d: 'M108 66L88 112 96 160H82', knee: [88, 112] },
    { d: 'M80 60L46 104 60 160H44', knee: [46, 104] },
  ],
  wheeled: [
    { d: 'M96 96L82 140', knee: [82, 140] },
    { d: 'M152 98V140', knee: [152, 140] },
    { d: 'M208 96L222 140', knee: [222, 140] },
  ],
};
const BODY: Record<RobotType, string> = {
  light: 'M92 40H212L204 54H100zM152 40V30M144 30h16',
  heavy: 'M70 44H234L226 66H78zM152 44V32M140 32h24M84 44v-6h26v6M194 44v-6h26v6',
  wheeled: 'M70 78H224L246 92 236 102H78L62 90zM210 78l10-14h12l6 22',
};
/** Where crates sit: hung under legged frames, stacked on the deck of a wheeled one. */
const BED: Record<RobotType, { x: number; y: number; cols: number; rows: number; up: boolean }> = {
  light: { x: 104, y: 62, cols: 4, rows: 2, up: false },
  heavy: { x: 92, y: 74, cols: 5, rows: 3, up: false },
  wheeled: { x: 78, y: 76, cols: 5, rows: 2, up: true },
};
const CELL = 24;

/** A small working drawing of one robot: its load, its battery, and where it is worn. */
export function Model({ r }: { r: Robot }) {
  const bed = BED[r.type];
  const slots = bed.cols * bed.rows;
  const kg = r.cargo.reduce((n, c) => n + GOODS[c.good].kg * c.qty, 0);
  const crates: GoodId[] = [];
  if (kg > 0) {
    const fill = Math.max(1, Math.round(Math.min(1, kg / payload(r)) * slots));
    for (const c of r.cargo) for (let i = 0; i < Math.max(1, Math.round((fill * GOODS[c.good].kg * c.qty) / kg)) && crates.length < slots; i++) crates.push(c.good);
  }
  // Damage shows leg by leg, starting with the one this robot favours.
  const legs = LEGS[r.type];
  const near = legs.map((l, i) => ({ l, i })).filter((q) => !q.l.far);
  const worn = r.cond > 85 ? 0 : r.cond > 65 ? 1 : r.cond > 42 ? 2 : near.length;
  const first = [...r.id].reduce((n, c) => n + c.charCodeAt(0), 0) % near.length;
  const hurt = new Set(Array.from({ length: Math.min(worn, near.length) }, (_, k) => near[(first + k) % near.length].i));
  const b = r.battery / batteryCap(r);
  const down = r.state === 'stranded' || r.state === 'down';
  const limb = (q: Limb, i: number) => (
    <g key={i}>
      <path d={q.d} class={`lg ${q.far ? 'far' : ''} ${hurt.has(i) ? 'hurt' : ''}`} />
      {q.knee && r.type !== 'wheeled' && <circle cx={q.knee[0]} cy={q.knee[1]} r="4" class={`jt ${hurt.has(i) ? 'hurt' : ''}`} />}
      {q.knee && r.type === 'wheeled' && (
        <>
          <circle cx={q.knee[0]} cy={q.knee[1]} r="20" class={`wh ${hurt.has(i) ? 'hurt' : ''}`} />
          <circle cx={q.knee[0]} cy={q.knee[1]} r="6" class="jt" />
        </>
      )}
    </g>
  );
  return (
    <svg class="model" viewBox="0 0 304 172" role="img" aria-label={`${r.name}: battery ${Math.round(b * 100)}%, condition ${Math.round(r.cond)}%`}>
      <path d="M0 164H304M20 164v4M60 164v4M100 164v4M140 164v4M180 164v4M220 164v4M260 164v4" class="gr" />
      <g transform={down ? 'translate(0 14) rotate(-7 152 150)' : undefined}>
        {legs.map((q, i) => (q.far ? limb(q, i) : null))}
        {r.cover && <path class="cv" d={r.type === 'wheeled' ? 'M70 30C90 8 214 8 234 30M70 30v46M234 30v34' : r.type === 'heavy' ? 'M62 40C92 6 212 6 242 40M78 28v-6M226 28v-6' : 'M74 40C98 12 206 12 230 40M86 40v-7M218 40v-7'} />}
        <path class="bd" d={BODY[r.type]} />
        {r.spare && <path class="sp" d={r.type === 'wheeled' ? 'M62 62h14v16H62z' : r.type === 'heavy' ? 'M140 48h24v14h-24z' : 'M140 42h24v10h-24z'} />}
        {Array.from({ length: slots }, (_, i) => {
          const c = i % bed.cols;
          const row = Math.floor(i / bed.cols);
          const x = bed.x + c * CELL;
          const y = bed.up ? bed.y - (row + 1) * CELL : bed.y + row * CELL;
          const g = crates[i];
          return g ? (
            <g key={i} transform={`translate(${x} ${y})`} style={{ color: GOODS[g].color }}>
              <rect x="1" y="1" width={CELL - 2} height={CELL - 2} class="cr" />
              <path d={GOOD_PATHS[g]} transform="translate(4 4)" class="cg" />
            </g>
          ) : (
            <rect key={i} x={x + 1} y={y + 1} width={CELL - 2} height={CELL - 2} class="em" />
          );
        })}
        {legs.map((q, i) => (q.far ? null : limb(q, i)))}
      </g>
      <g transform="translate(280 30)">
        {Array.from({ length: 10 }, (_, i) => (
          <rect key={i} x="0" y={i * 10} width="16" height="7" class={`cell ${b >= (10 - i) / 10 - 0.05 ? 'on' : ''} ${b < 0.2 ? 'low' : ''}`} />
        ))}
      </g>
    </svg>
  );
}
