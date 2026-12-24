import { game } from '../game';
import { PLACE_DEFS } from '../sim/places';

/** One short line about the next thing to do. Taught by doing, so each goes away once done. */
export function coach(): { text: string; tone?: 'goal' } | null {
  const g = game;
  const s = g.sim.s;
  const first = s.stats.delivered === 0;
  if (g.tool === 'edit')
    return { text: g.stroke ? 'Rejoin the lane further along to finish' : 'Hold and drag from the lane, around the trouble, and back onto it' };
  if (g.tool === 'draw') {
    const d = g.draft;
    const a = d?.src ? g.sim.nameOf(d.src) : '';
    const b = d ? g.sim.nameOf(d.dst) : '';
    if (!g.stroke) return { text: d ? `Hold and drag from ${a} to ${b}. Lines packed together are steep ground` : 'Hold and drag from any place or lane to another' };
    if (g.stroke.end) return { text: 'Let go to finish the lane' };
    return { text: 'You can let go, move the map and carry on from the end. Backspace undoes a piece' };
  }
  if (g.tool === 'generator') return { text: 'Click a spot on or beside a lane. Robots inside the circle can recharge' };
  if (first) {
    if (g.draft) {
      if (g.plan?.ok) return { text: 'The trip checks out. Press Send' };
      return null;
    }
    if (s.robots.some((r) => r.job)) return { text: 'On its way. Speed up time with 1 to 4, pause with Space' };
    return { text: 'Tallow Farm is running short. Click its order on the left' };
  }
  if (g.draft) return null;
  const joined = s.places.filter((p) => p.joined).length;
  const next = PLACE_DEFS.map((d) => s.places.find((p) => p.key === d.key)!).find((p) => !p.joined);
  if (!next) return null;
  const def = PLACE_DEFS.find((d) => d.key === next.key)!;
  if (joined === 1 && next.trust > 6) return { text: `Keep supplying ${next.name}. At ${def.joinAt} trust it joins the network (now ${Math.floor(next.trust)})`, tone: 'goal' };
  return { text: `Next: connect ${next.name}. Trust ${Math.floor(next.trust)} of ${def.joinAt}`, tone: 'goal' };
}
