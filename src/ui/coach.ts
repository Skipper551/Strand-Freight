import { game } from '../game';
import { WELL } from '../sim/economy';
import { behind, planName, planShare, promised } from '../sim/growth';
import { PLACE_DEFS } from '../sim/places';
import type { Struct } from '../sim/types';
import { dur } from './bits';

/** Whether a site stands about on the way between the two ends of the open order. */
function onWay(q: Struct): boolean {
  const [a, b] = [game.draft?.src, game.draft?.dst].map((id) => (id ? game.sim.node(id) : null));
  if (!a || !b) return false;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y) < 22;
}

/** With everyone connected: a promise first, then what is asked for, then how long nobody has gone short. */
function later(): { text: string; tone: 'goal'; go?: string } {
  const sim = game.sim;
  const s = sim.s;
  const p = promised(sim);
  if (p) {
    const pl = p.plan!;
    const ready = planShare(pl) >= 1;
    return { text: ready ? `${planName(pl)} for ${p.name}: a crew is at work` : `${planName(pl)} for ${p.name}: ${Math.round(planShare(pl) * 100)}% of the materials, ${dur(pl.until! - sim.min)} left${behind(sim, p) ? ', and it is running late' : ''}`, tone: 'goal', go: p.id };
  }
  const run = s.stats.run ?? { days: 0, best: 0 };
  const low = s.places.filter((q) => !q.dc && q.sat < WELL).sort((a, b) => a.sat - b.sat);
  const best = run.best >= 0.1 ? ` Longest run so far: ${run.best.toFixed(1)} days` : '';
  if (low.length) return { text: `${low[0].name} has ${Math.round(low[0].sat * 100)}% of what it needs. Bring everyone to ${WELL * 100}%.${best}`, tone: 'goal', go: low[0].id };
  return { text: `Nobody has gone short for ${run.days.toFixed(1)} days, and needs rise every day.${run.best > run.days + 0.05 ? best : ''}`, tone: 'goal' };
}

/** One short line about the next thing to do. Taught by doing, so each goes away once done. */
export function coach(): { text: string; tone?: 'goal'; go?: string } | null {
  const g = game;
  const s = g.sim.s;
  const first = s.stats.delivered === 0;
  if (g.tool === 'edit') {
    if (g.rejoin) return { text: 'This is a way around the trouble. Press Enter to use it, or click points to steer it' };
    if (!g.stroke) return { text: 'Click the lane where the change should begin' };
    return { text: 'Click waypoints around the trouble, then click the lane again to rejoin it' };
  }
  if (g.tool === 'draw') {
    const d = g.draft;
    if (!g.stroke) return { text: 'Click a place or lane to start from' };
    if (g.ways().length > 1) return { text: 'Click one of the ways to lay it, or the end for the one that is lit' };
    if (g.finishing()) return { text: 'Click to finish the lane here' };
    if (g.stroke.ways.length) return { text: 'Click more waypoints, or a place or lane to finish. Backspace takes one back' };
    if (d) return { text: `Click ${g.sim.nameOf(d.dst)} and the route finds its own way. Click points before it to steer` };
    return { text: 'Click waypoints to steer the route, then a place or lane to finish' };
  }
  if (g.tool === 'rail') {
    if (!g.stroke) return { text: 'Click a base to start the line from' };
    if (g.finishing()) return { text: 'Click to mark out this line' };
    return { text: 'Click another base. Waypoints on the way steer the track' };
  }
  if (g.tool === 'road') return { text: g.roadStart ? 'Click where the road should end' : g.roadPick ? 'Click where the road should start, or pave the whole lane below' : 'Point at a lane to pave' };
  if (g.tool === 'bridge') return { text: g.bridgePick ? 'Click to mark this crossing' : 'Point at a river' };
  if (g.tool === 'dc') return { text: 'Choose its modules below, then click a spot on a lane' };
  if (g.tool === 'shelter') return { text: 'Click a spot on a lane. Robots with goods that spoil will wait there while it rains' };
  if (g.tool === 'generator') return { text: 'Click a spot on or beside a lane. Robots inside the circle can recharge' };
  if (g.tool === 'connect') return { text: 'Click a place to connect it, or to cut it off again' };
  if (g.tool === 'target') return null;
  if (g.soDraft) return { text: g.soDraft.a && g.soDraft.b ? 'Press Enter to set it going' : g.soDraft.a ? 'Click the place at the other end' : 'Click the two places it should run between' };
  if (g.botOn) return null;
  if (first) {
    if (g.draft) {
      if (g.plan?.ok) return { text: 'The trip checks out. Press Send' };
      return null;
    }
    if (s.robots.some((r) => r.job)) return { text: 'On its way. Speed up time with 1 to 4, pause with Space' };
    return { text: 'Tallow Farm is running short. Click the order above it on the map' };
  }
  if (g.draft) return g.plan && !g.plan.ok && /charger|generator/.test(g.plan.why) && s.structs.find((q) => q.id === g.draft!.dst)?.kind !== 'generator' ? { text: s.structs.some((q) => q.kind === 'generator' && onWay(q)) ? 'Still too far for one battery. Press G and put another generator where the longest stretch without one is' : 'Too far for one battery. Press G and put a generator beside the lane, about half way' } : null;
  const joined = s.places.filter((p) => p.joined && !p.dc).length;
  const next = PLACE_DEFS.map((d) => s.places.find((p) => p.key === d.key)!).find((p) => !p.joined);
  if (!next) return s.rails.length || s.milestones.all! + 720 < g.sim.min ? later() : { text: 'Everyone is on the network. Track between bases is under Build', tone: 'goal' };
  const def = PLACE_DEFS.find((d) => d.key === next.key)!;
  if (joined === 2 && !s.standing.length && !g.soDraft) return { text: 'Standing orders are open. Press T, then click Harrow and ' + s.places.find((p) => p.joined && p.key !== 'harrow')!.name };
  if (s.standing.length && !s.robots.some((r) => r.group)) return { text: g.tab === 'fleet' ? 'No robot is in the group yet. Drag across some, and move them to it' : 'No robot is in the group yet. Press F, drag across some, and move them to it' };
  if (joined === 1 && next.trust > 6) return { text: `Keep supplying ${next.name}. At ${def.joinAt} trust it joins the network (now ${Math.floor(next.trust)})`, tone: 'goal', go: next.id };
  const cities = s.places.filter((p) => p.joined && p.kind === 'city').length;
  if (cities > 1 && !s.rails.length) return { text: 'Two bases are on the network. Track between them is under Build', tone: 'goal' };
  return { text: `Next: connect ${next.name}. Trust ${Math.floor(next.trust)} of ${def.joinAt}`, tone: 'goal', go: next.id };
}
