import { game } from '../game';

/** All sound is synthesised here. Nothing is sampled. */
let ctx: AudioContext | null = null;
let bus: GainNode | null = null;
let air: { wind: GainNode; tone: BiquadFilterNode; rain: GainNode; hum: GainNode; pad: BiquadFilterNode } | null = null;

export function wake() {
  if (!game.sound) return;
  try {
    if (!ctx) {
      ctx = new AudioContext();
      bus = ctx.createGain();
      bus.gain.value = 0.5;
      bus.connect(ctx.destination);
      air = weather(ctx, bus);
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

/** Wind, timefall and the hum of a BT area. They run all the time and only their volume changes. */
function weather(c: AudioContext, out: AudioNode) {
  const noise = c.createBuffer(1, c.sampleRate * 5, c.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  src.start();
  const layer = (type: BiquadFilterType, f: number, q: number) => {
    const filter = c.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = f;
    filter.Q.value = q;
    const g = c.createGain();
    g.gain.value = 0;
    src.connect(filter).connect(g).connect(out);
    return { filter, g };
  };
  const wind = layer('bandpass', 260, 0.9);
  const rain = layer('highpass', 2400, 0.3);
  const hum = c.createGain();
  hum.gain.value = 0;
  for (const f of [49, 50.7, 98.4]) {
    const o = c.createOscillator();
    o.frequency.value = f;
    o.connect(hum);
    o.start();
  }
  hum.connect(out);
  const pad = c.createBiquadFilter();
  pad.type = 'lowpass';
  pad.frequency.value = 850;
  pad.connect(out);
  return { wind: wind.g, tone: wind.filter, rain: rain.g, hum, pad };
}

const NOTES = [146.8, 174.6, 196, 220, 261.6, 293.7, 329.6, 392];
let nextNote = 0;
/** One long soft note now and then, so quiet stretches are not empty. */
function drift() {
  if (!ctx || !air || ctx.currentTime < nextNote) return;
  const t = ctx.currentTime;
  nextNote = t + 5 + Math.random() * 9;
  const f = NOTES[Math.floor(Math.random() * NOTES.length)];
  for (const [k, v] of [[1, 0.05], [1.004, 0.04], [Math.random() < 0.4 ? 1.5 : 0.5, 0.03]]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = f * k;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 2.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 9);
    o.connect(g).connect(air.pad);
    o.start(t);
    o.stop(t + 9.1);
  }
}

/** Follows the middle of the screen. Every figure is 0 to 1. */
export function ambience(a: { rain: number; high: number; bt: number; near: number }) {
  if (!ctx || !air || !bus) return;
  const t = ctx.currentTime;
  const on = game.sound && game.screen === 'play' && !document.hidden;
  const set = (p: AudioParam, v: number, k = 0.7) => p.setTargetAtTime(v, t, k);
  const gust = 0.75 + 0.25 * Math.sin(t * 0.37) + 0.15 * Math.sin(t * 1.13 + 2);
  set(air.wind.gain, on ? (0.05 + 0.16 * a.high) * gust * (0.5 + 0.5 * a.near) : 0);
  set(air.tone.frequency, 200 + 260 * a.high + 60 * gust, 1.2);
  set(air.rain.gain, on ? 0.075 * a.rain * (0.4 + 0.6 * a.near) : 0, 0.5);
  set(air.hum.gain, on ? 0.05 * a.bt * a.near : 0, 0.8);
  if (on && game.music) drift();
}

export type Sfx = 'pick' | 'lane' | 'send' | 'deny' | 'place' | 'good' | 'warn' | 'join' | 'all' | 'step' | 'rails' | 'built';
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
    case 'built': return void (tone(220, 0, 0.1, 0.09, 'triangle'), tone(330, 0.1, 0.1, 0.08, 'triangle'), tone(440, 0.2, 0.3, 0.07, 'triangle'));
    case 'step': return void (tone(95, 0, 0.06, 0.09, 'triangle', 60), tone(80, 0.11, 0.06, 0.07, 'triangle', 55));
    case 'rails': return void (tone(70, 0, 0.09, 0.1, 'triangle', 50), tone(74, 0.08, 0.09, 0.08, 'triangle', 52));
    // The whole region is connected: the joining chord, twice as wide and four times as long.
    case 'all': return void [146.8, 220, 293.7, 440, 587, 740, 880, 1174.7].forEach((f, i) => (tone(f, i * 0.16, 4.5, 0.06), tone(f * 1.003, i * 0.16, 4.5, 0.04, 'triangle')));
    case 'join': return void [294, 440, 587, 740, 880].forEach((f, i) => tone(f, i * 0.09, 0.7, 0.07));
  }
}
