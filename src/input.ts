import { game, SPEEDS, type Sel, type Tab, type Tool } from './game';
import type { View } from './render/view';
import { wake } from './ui/audio';

const TABS: Record<string, Tab> = { o: 'orders', f: 'fleet', t: 'routine', l: 'log' };
const TOOL_KEYS: Record<string, Tool> = { r: 'draw', g: 'generator', h: 'shelter', p: 'road', j: 'bridge', c: 'dc', k: 'rail' };
/** Single letter keys. W, A, S and D stay free for moving the map. */
function command(k: string): boolean {
  if (TABS[k]) return game.toggleTab(TABS[k]), true;
  if (TOOL_KEYS[k]) return game.useTool(TOOL_KEYS[k]), true;
  switch (k) {
    case 'b':
      return game.toggleBuild(), true;
    case 'n':
      return game.nextSignal(), true;
    case 'm':
      return (game.menu = !game.menu), game.poke(), true;
    case 'e':
      if (game.sel?.kind === 'place') game.supply(game.sel.id);
      else game.say('Pick a place first, then E sends something there');
      return true;
    case 'v':
      return game.toggleFollow(), true;
  }
  return false;
}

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
    // Vehicles pulling in must not hide the place they are at. A stranded one there is found from its alert.
    for (const p of s.s.places) if (Math.hypot(p.x - m.x, p.y - m.y) < 13 / z) return { kind: 'place', id: p.id };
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
    // The whole of a BT area can be clicked where nothing else is.
    for (const b of s.s.wild.bts) if (!game.forecast && Math.hypot(b.x - m.x, b.y - m.y) < b.r) return { kind: 'bt', id: b.id };
    return best;
  };

  const tagAt = (x: number, y: number) => (game.draft || game.tool !== 'none' || game.soDraft ? null : view.tags.find((t) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) ?? null);
  const placeAt = (x: number, y: number) => {
    const m = view.toMap(x, y);
    return game.sim.s.places.find((p) => Math.hypot(p.x - m.x, p.y - m.y) < 26 / game.cam.z) ?? null;
  };

  // Drop-downs keep the keyboard after use otherwise, and the speed keys stop working.
  addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'SELECT' || (t as HTMLInputElement).type === 'checkbox') t.blur();
  });
  // The same goes for buttons, or Enter would press the last one clicked instead of confirming.
  addEventListener('click', (e) => e.detail > 0 && (e.target as HTMLElement).closest('button')?.blur());
  // A tool panel must not hide the ground being pointed at.
  addEventListener('pointermove', (e) => {
    const p = document.querySelector('.tray.see');
    if (!p) return;
    const b = p.getBoundingClientRect();
    p.classList.toggle('away', e.target === c && e.clientX > b.left && e.clientX < b.right && e.clientY > b.top);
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
        game.follow = '';
        view.clamp();
      }
      px = e.clientX;
      py = e.clientY;
    } else if (game.screen === 'play') {
      if (game.stroke) game.aimAt(m.x, m.y);
      else if (game.tool === 'road' || game.tool === 'bridge') game.toolMove(m.x, m.y);
      const tag = tagAt(e.clientX, e.clientY);
      const places = game.tool === 'connect' || game.tool === 'target' || !!game.soDraft || (game.draft && game.tool === 'none');
      const at = places ? placeAt(e.clientX, e.clientY) : null;
      const h: Sel = tag ? null : places ? at && { kind: 'place', id: at.id } : game.tool === 'none' ? pick(e.clientX, e.clientY) : null;
      if (h?.id !== game.hover?.id) game.hover = h;
      c.style.cursor = tag || h ? 'pointer' : game.tool === 'none' ? 'grab' : 'crosshair';
    }
  });
  const up = (e: PointerEvent) => {
    if (mode === 'pan' && moved <= 4 && e.button === 0 && game.screen === 'play') {
      const m = view.toMap(e.clientX, e.clientY);
      const tag = tagAt(e.clientX, e.clientY);
      const at = placeAt(e.clientX, e.clientY);
      if (tag) game.openOrderCard(tag.order);
      else if (game.tool === 'connect') at && game.toggleLink(at.id);
      else if (game.tool === 'target') at ? game.sendRobot(at.id) : game.say('Click a place for it to go to');
      else if (game.soDraft && at) game.pickEnd(at.id);
      else if (game.draft && game.tool === 'none') at && game.setSource(at.id);
      else if (game.tool === 'none') game.select(pick(e.clientX, e.clientY));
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
        game.follow = '';
        view.clamp();
      }
    },
    { passive: false },
  );

  addEventListener('keydown', (e) => {
    if (game.screen !== 'play') return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
    if (t.tagName === 'BUTTON' && (e.key === 'Enter' || e.code === 'Space')) return;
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
    // Behind the menu, the help or the closing card nothing else listens.
    if (game.menu || game.help || game.finale) {
      if (e.key === 'Escape' || (e.key.toLowerCase() === 'm' && game.menu)) game.back();
      else if (e.key === 'Enter' && game.finale) game.confirm();
      return;
    }
    const n = '1234'.indexOf(e.key);
    if (n >= 0) return game.setSpeed(SPEEDS[n + 1]);
    if (e.key === 'Escape') return game.back();
    // With a lane in hand Tab belongs to it. Moving the focus to a button would make Enter press that instead.
    if (e.key === 'Tab' && game.stroke) {
      e.preventDefault();
      if (game.ways().length < 2) return;
      return game.pickWay((game.stroke!.pick + 1) % game.ways().length);
    }
    if (e.key.toLowerCase() === 'x' && !e.repeat) return game.toggleBot();
    if (e.key === 'Backspace' && game.stroke) return game.undoStroke();
    if (e.key === 'Enter') return game.confirm();
    if (!e.repeat && !e.altKey && command(e.key.toLowerCase())) return;
    if (e.key === '+' || e.key === '=') return view.zoomAt(innerWidth / 2, innerHeight / 2, 1.3);
    if (e.key === '-') return view.zoomAt(innerWidth / 2, innerHeight / 2, 1 / 1.3);
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  for (const k of ['pointerdown', 'wheel', 'keydown'] as const) addEventListener(k, () => (game.touchedAt = performance.now()), { passive: true });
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
      game.follow = '';
      view.clamp();
    }
    requestAnimationFrame(glide);
  };
  requestAnimationFrame(glide);
}
