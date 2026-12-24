import { game, SPEEDS, type Sel } from './game';
import type { View } from './render/view';
import { wake } from './ui/audio';

export function bindInput(c: HTMLCanvasElement, view: View) {
  let mode: 'none' | 'pan' = 'none';
  let px = 0;
  let py = 0;
  let moved = 0;
  const keys = new Set<string>();

  const pick = (x: number, y: number): Sel => {
    const m = view.toMap(x, y);
    const z = game.cam.z;
    const s = game.sim;
    let best: Sel = null;
    let bd = 13 / z;
    for (const t of s.s.trains) if (Math.hypot(t.x - m.x, t.y - m.y) < 13 / z && !t.at) return { kind: 'train', id: t.id };
    for (const r of s.s.robots) {
      if (r.at && r.state !== 'stranded') continue;
      const d = Math.hypot(r.x - m.x, r.y - m.y);
      if (d < bd) (bd = d), (best = { kind: 'robot', id: r.id });
    }
    if (best) return best;
    for (const c of s.s.wild.camps) if (Math.hypot(c.x - m.x, c.y - m.y) < 14 / z) return { kind: 'camp', id: c.id };
    for (const b of s.s.wild.bts) if (!game.forecast && z > 1.9 && Math.hypot(b.x - m.x, b.y - m.y) < 16 / z) return { kind: 'bt', id: b.id };
    for (const p of s.s.places) if (Math.hypot(p.x - m.x, p.y - m.y) < 24 / z) return { kind: 'place', id: p.id };
    for (const q of s.s.structs) if ((q.kind !== 'road' && q.kind !== 'rail' || q.state !== 'done') && Math.hypot(q.x - m.x, q.y - m.y) < 13 / z) return { kind: 'struct', id: q.id };
    bd = 8 / z;
    for (const l of s.s.lanes) {
      if (l.retired) continue;
      for (let i = 0; i < l.pts.length; i += 2) {
        const d = Math.hypot(l.pts[i] - m.x, l.pts[i + 1] - m.y);
        if (d < Math.max(bd, 0.55)) (bd = d), (best = { kind: 'lane', id: l.id });
      }
    }
    if (best) return best;
    for (const l of s.s.rails)
      for (let i = 0; i < l.pts.length; i += 2) if (Math.hypot(l.pts[i] - m.x, l.pts[i + 1] - m.y) < Math.max(7 / z, 0.6)) return { kind: 'rail', id: l.id };
    for (const q of s.s.structs)
      if (q.pts) for (let i = 0; i < q.pts.length; i += 2) if (Math.hypot(q.pts[i] - m.x, q.pts[i + 1] - m.y) < Math.max(7 / z, 0.6)) return { kind: 'struct', id: q.id };
    return best;
  };

  // Drop-downs keep the keyboard after use otherwise, and the speed keys stop working.
  addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'SELECT' || (t as HTMLInputElement).type === 'checkbox') t.blur();
  });
  // A tool panel must not hide the ground being pointed at.
  addEventListener('pointermove', (e) => {
    const p = document.querySelector('.right.see');
    if (!p) return;
    const b = p.getBoundingClientRect();
    p.classList.toggle('away', e.target === c && e.clientX > b.left && e.clientY < b.bottom && e.clientY > b.top);
  });
  c.addEventListener('contextmenu', (e) => e.preventDefault());
  c.addEventListener('pointerdown', (e) => {
    wake();
    if (game.screen !== 'play') return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    c.setPointerCapture(e.pointerId);
    px = e.clientX;
    py = e.clientY;
    moved = 0;
    mode = 'pan';
  });
  c.addEventListener('pointermove', (e) => {
    view.mouse = { x: e.clientX, y: e.clientY };
    const m = view.toMap(e.clientX, e.clientY);
    if (mode === 'pan') {
      const dx = e.clientX - px;
      const dy = e.clientY - py;
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 4) {
        game.cam.x -= dx / game.cam.z;
        game.cam.y -= dy / game.cam.z;
        game.camTo = null;
        view.clamp();
      }
      px = e.clientX;
      py = e.clientY;
    } else if (game.screen === 'play') {
      if (game.stroke) game.aimAt(m.x, m.y);
      else if (game.tool === 'road' || game.tool === 'bridge') game.toolMove(m.x, m.y);
      const h = game.tool === 'none' ? pick(e.clientX, e.clientY) : null;
      if (h?.id !== game.hover?.id) game.hover = h;
      c.style.cursor = game.tool === 'none' ? (h ? 'pointer' : 'grab') : 'crosshair';
    }
  });
  const up = (e: PointerEvent) => {
    if (mode === 'pan' && moved <= 4 && e.button === 0 && game.screen === 'play') {
      const m = view.toMap(e.clientX, e.clientY);
      if (game.tool === 'none') game.select(pick(e.clientX, e.clientY));
      else if (game.tool === 'draw' || game.tool === 'edit' || game.tool === 'rail') game.clickAt(m.x, m.y);
      else game.placeAt(m.x, m.y);
    }
    mode = 'none';
  };
  c.addEventListener('pointerup', up);
  c.addEventListener('pointercancel', () => (mode = 'none'));
  c.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (game.screen !== 'play') return;
      // Pinch and mouse wheels zoom. Two-finger trackpad scrolling pans.
      const mouse = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 80 && Number.isInteger(e.deltaY));
      if (e.ctrlKey || e.metaKey || mouse) {
        const k = e.ctrlKey && !mouse ? Math.exp(-e.deltaY * 0.012) : Math.exp(-Math.sign(e.deltaY) * 0.18);
        view.zoomAt(e.clientX, e.clientY, k);
      } else {
        game.cam.x += e.deltaX / game.cam.z;
        game.cam.y += e.deltaY / game.cam.z;
        game.camTo = null;
        view.clamp();
      }
    },
    { passive: false },
  );

  addEventListener('keydown', (e) => {
    if (game.screen !== 'play') return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
    if (e.metaKey || e.ctrlKey) {
      if (e.key === 'z') {
        e.preventDefault();
        game.undoStroke();
      }
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) game.togglePause();
      return;
    }
    const n = '1234'.indexOf(e.key);
    if (n >= 0) return game.setSpeed(SPEEDS[n + 1]);
    if (e.key === 'Escape') {
      if (game.menu || game.help) (game.menu = game.help = false), game.poke();
      else if (game.stroke) game.undoStroke();
      else if (game.tool !== 'none') game.cancelTool();
      else game.select(null);
      return;
    }
    if (e.key === 'Backspace' && game.stroke) return game.undoStroke();
    if (e.key === 'Enter' && game.draft) return game.send();
    if (e.key === 'r' || e.key === 'R') return game.tool === 'draw' ? game.cancelTool() : game.beginDraw();
    if (e.key === '+' || e.key === '=') return view.zoomAt(innerWidth / 2, innerHeight / 2, 1.3);
    if (e.key === '-') return view.zoomAt(innerWidth / 2, innerHeight / 2, 1 / 1.3);
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  let last = performance.now();
  const glide = (now: number) => {
    const d = (Math.min(50, now - last) / 1000) * (620 / game.cam.z);
    last = now;
    const h = (a: string, b: string) => (keys.has(a) || keys.has(b) ? 1 : 0);
    const dx = h('KeyD', 'ArrowRight') - h('KeyA', 'ArrowLeft');
    const dy = h('KeyS', 'ArrowDown') - h('KeyW', 'ArrowUp');
    if ((dx || dy) && game.screen === 'play') {
      game.cam.x += dx * d;
      game.cam.y += dy * d;
      game.camTo = null;
      view.clamp();
    }
    requestAnimationFrame(glide);
  };
  requestAnimationFrame(glide);
}
