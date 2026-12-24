import { render } from 'preact';
import '@fontsource/ibm-plex-sans-condensed/300.css';
import '@fontsource/ibm-plex-sans-condensed/400.css';
import '@fontsource/ibm-plex-sans-condensed/500.css';
import '@fontsource/ibm-plex-sans-condensed/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './style.css';
import { game } from './game';
import { bindInput } from './input';
import { View } from './render/view';
import { App } from './ui/app';
import { tour } from './ui/tour';
import { watch } from './ui/watch';

game.boot();
const net = document.getElementById('net') as HTMLCanvasElement;
const view = new View(document.getElementById('land') as HTMLCanvasElement, net);
bindInput(net, view);
render(<App />, document.getElementById('ui')!);

let last = performance.now();
let ui = 0;
let failed = false;
function loop(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  try {
    const alpha = game.advance(dt);
    game.tickRoute();
    view.frame(now, dt, alpha);
    if (now - ui > 220) {
      ui = now;
      watch(view);
      tour(view, now);
      name();
      game.poke();
    }
  } catch (e) {
    if (!failed) {
      failed = true;
      console.error(e);
      game.error = String((e as Error).stack ?? e);
      game.poke();
    }
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/** While a bot plays, the tab says how far it is. */
function name() {
  const on = game.sim.s.places.filter((p) => !p.dc);
  const t = game.screen === 'play' && game.botOn ? `Day ${game.sim.day}, ${on.filter((p) => p.joined).length} of ${on.length} connected` : 'Strand Freight';
  if (document.title !== t) document.title = t;
}

// Pages in the background get no frames and slow timers. A worker still keeps time, so the bot plays on behind other
// tabs. A network you play yourself waits for you.
let beat: Worker | null = null;
function behind() {
  if (document.hidden) game.save();
  beat?.terminate();
  beat = null;
  if (!document.hidden || !game.botOn || game.screen !== 'play') return;
  const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 250)'], { type: 'text/javascript' }));
  beat = new Worker(url);
  URL.revokeObjectURL(url);
  beat.onmessage = () => {
    const now = performance.now();
    game.advance((now - last) / 1000, 100, 1);
    last = now;
    name();
  };
}
addEventListener('visibilitychange', behind);
addEventListener('pagehide', () => game.save());
// For scripted play and debugging from the console.
Object.assign(window, { game, view });
