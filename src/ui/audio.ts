import { game } from '../game';

/** All sound is synthesised here. Nothing is sampled. */
let ctx: AudioContext | null = null;
let bus: GainNode | null = null;

export function wake() {
  if (!game.sound) return;
  try {
    if (!ctx) {
      ctx = new AudioContext();
      bus = ctx.createGain();
      bus.gain.value = 0.5;
      bus.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

function tone(f: number, at: number, len: number, vol: number, type: OscillatorType = 'sine', to = f) {
  if (!ctx || !bus) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(bus);
  o.start(t);
  o.stop(t + len + 0.02);
}

export type Sfx = 'pick' | 'lane' | 'send' | 'deny' | 'place' | 'good' | 'warn' | 'join';
export function sfx(k: Sfx) {
  if (!game.sound || !ctx) return;
  switch (k) {
    case 'pick': return tone(620, 0, 0.06, 0.08, 'triangle');
    case 'lane': return void [392, 523, 659].forEach((f, i) => tone(f, i * 0.05, 0.16, 0.09, 'triangle'));
    case 'send': return void (tone(330, 0, 0.12, 0.1, 'triangle', 495), tone(660, 0.09, 0.2, 0.07));
    case 'deny': return void (tone(190, 0, 0.12, 0.1, 'square', 150));
    case 'place': return void (tone(140, 0, 0.16, 0.16, 'sine', 90), tone(840, 0.02, 0.05, 0.04, 'triangle'));
    case 'good': return void (tone(587, 0, 0.14, 0.06), tone(880, 0.08, 0.24, 0.05));
    case 'warn': return void (tone(440, 0, 0.14, 0.08, 'triangle'), tone(370, 0.16, 0.2, 0.08, 'triangle'));
    case 'join': return void [294, 440, 587, 740, 880].forEach((f, i) => tone(f, i * 0.09, 0.7, 0.07));
  }
}
