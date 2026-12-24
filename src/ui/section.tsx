import type { Section } from '../sim/section';

const W = 500;
const H = 100;
/** A route seen from the side: the ground, the battery running down over it, and trouble as bands. */
export function SectionView({ s, load }: { s: Section; load?: number }) {
  if (s.h.length < 2) return null;
  const lo = Math.min(...s.h);
  // A nearly flat way should look flat.
  const range = Math.max(120, Math.max(...s.h) - lo) * 1.25;
  const X = (i: number, n: number) => ((i / (n - 1)) * W).toFixed(1);
  const ground = s.h.map((h, i) => `${X(i, s.h.length)} ${(H - 4 - ((h - lo) / range) * (H - 18)).toFixed(1)}`).join('L');
  const bat = s.bat.map((b, i) => `${X(i, s.bat.length)} ${(H - b * (H - 4)).toFixed(1)}`).join('L');
  const has = (k: string) => s.bands.some((b) => b.kind === k);
  const ticks = Array.from({ length: Math.min(60, Math.floor(s.km)) }, (_, i) => ((i + 1) / s.km) * W);
  return (
    <div class="section">
      <p class="key">
        <span>
          <i class="k1" />
          Ground, {Math.round(s.up)} m up
        </span>
        {s.bat.length > 0 && (
          <span>
            <i class="k2" />
            Battery{load !== undefined ? `, ${Math.round(load * 100)}% loaded` : ''}
          </span>
        )}
        {has('mule') && (
          <span>
            <i class="k3" />
            MULEs
          </span>
        )}
        {has('rain') && (
          <span>
            <i class="k4" />
            Timefall
          </span>
        )}
        {has('block') && (
          <span class="bad">
            <i class="k5" />
            Cannot pass
          </span>
        )}
        <b>{s.km.toFixed(1)} km</b>
      </p>
      <svg class="prof" viewBox={`0 0 ${W} ${H + 8}`} preserveAspectRatio="none" role="img" aria-label="The route from the side">
        <defs>
          <pattern id="hz" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path d="M0 0V7" stroke="#f07a66" stroke-width="1.600" opacity=".6" />
          </pattern>
          <pattern id="rn" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">
            <path d="M0 0V6" stroke="#a8d2e3" stroke-width="1.200" opacity=".5" />
          </pattern>
        </defs>
        {s.bands.map((b, i) => {
          const x = b.a * W;
          const w = Math.max(3, (b.b - b.a) * W);
          if (b.kind === 'road') return <rect key={i} x={x} y={H - 1} width={w} height={4} class="rd" />;
          return <rect key={i} x={x} y={0} width={w} height={H} class={b.kind} fill={b.kind === 'mule' ? 'url(#hz)' : b.kind === 'rain' ? 'url(#rn)' : undefined} />;
        })}
        <path d={`M${ground}L${W} ${H}L0 ${H}z`} class="ea" />
        <path d={`M${ground}`} class="el" />
        <path class="ax" d={`M0 ${H}H${W}${ticks.map((x, i) => `M${x.toFixed(1)} ${H}v${(i + 1) % 5 ? 3 : 7}`).join('')}`} />
        {bat && <path class="bl" d={`M${bat}`} />}
        {s.stops.map((x, i) => (
          <path key={i} class="st" d={`M${(x * W).toFixed(1)} 0V${H}`} />
        ))}
        {s.calls.map((c, i) => (
          <path key={`c${i}`} class="cl" d={`M${(c.at * W).toFixed(1)} 0V${H + 7}`} />
        ))}
      </svg>
      {s.calls.length > 0 && (
        <p class="calls">
          {s.calls.map((c, i) => (
            <span key={i} style={c.at > 0.5 ? { right: `${(1 - c.at) * 100}%` } : { left: `${c.at * 100}%` }}>
              {c.name}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
