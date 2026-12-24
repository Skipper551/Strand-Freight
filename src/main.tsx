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
addEventListener('visibilitychange', () => document.hidden && game.save());
addEventListener('pagehide', () => game.save());
// For scripted play and debugging from the console.
Object.assign(window, { game, view });
