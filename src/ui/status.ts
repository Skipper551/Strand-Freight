import { game } from '../game';
import type { Robot } from '../sim/types';

export function robotStatus(r: Robot): { text: string; tone: string } {
  const s = game.sim;
  if (r.state === 'stranded') return { text: `Stranded: ${r.wait[0].toLowerCase()}${r.wait.slice(1)}`, tone: 'bad' };
  if (r.wait) return { text: r.wait, tone: 'warn' };
  const j = r.job;
  const then = j?.next ? `, then on to ${s.nameOf(j.next.src!)}` : '';
  switch (r.state) {
    case 'load':
      return { text: `Loading at ${s.nameOf(r.at!)}`, tone: '' };
    case 'unload':
      return { text: `Unloading at ${s.nameOf(r.at!)}`, tone: '' };
    case 'charge':
      if (r.at && !r.job) return { text: `Ready, charging at ${s.nameOf(r.at)}`, tone: 'good' };
      return { text: r.at ? `Charging at ${s.nameOf(r.at)}` : 'Charging on the road', tone: '' };
    case 'repair':
      return { text: `In repair at ${s.nameOf(r.at!)}`, tone: '' };
    case 'shelter':
      return { text: 'Sheltering from the timefall', tone: '' };
    case 'down':
      return { text: 'Knocked down, getting up', tone: 'warn' };
    case 'move':
      if (j?.kind === 'rescue') return { text: `Off to help ${s.robot(j.dst)?.name ?? 'a robot'}`, tone: '' };
      if (j?.kind === 'move') return { text: `Returning to ${s.nameOf(j.dst)}`, tone: '' };
      if (j) return { text: j.phase === 'toSrc' ? `Collecting from ${s.nameOf(j.src!)}` : `Carrying to ${s.nameOf(j.dst)}${then}`, tone: '' };
      return { text: 'Moving', tone: '' };
    default:
      return { text: `Ready at ${r.at ? s.nameOf(r.at) : 'the roadside'}`, tone: 'good' };
  }
}
