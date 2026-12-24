import { game } from '../game';
import { sfx } from './audio';

let sim: unknown = null;
let seen = 0;
/** Turns new log lines into sounds. */
export function watch() {
  const s = game.sim;
  if (sim !== s) {
    sim = s;
    seen = s.min;
    return;
  }
  let k: 'good' | 'warn' | 'join' | null = null;
  for (let i = s.s.log.length - 1; i >= 0 && s.s.log[i].t > seen; i--) {
    const l = s.s.log[i];
    if (l.text.includes('joined the chiral network')) k = 'join';
    else if (l.kind === 'bad' && k !== 'join') k = 'warn';
    else if (l.kind === 'good' && !k) k = 'good';
  }
  seen = s.min;
  if (k) sfx(k);
}
