import { angleDiff, clamp } from './util.js';

const TAP_SLOP = 10, HOLD_MS = 260;

/**
 * Touch: drag moves the map, two fingers zoom and turn it, a tap selects or commands, hold and drag
 * draws a selection box. Mouse: left drag draws the box, right drag moves the map, middle drag turns
 * and tilts it, the wheel zooms. A building to place follows the mouse: left click builds it, right click
 * puts it off. With touch it is moved by finger and built with the button below.
 */
export class Input {
  constructor(canvas, game) {
    this.c = canvas; this.game = game;
    this.p = new Map(); this.mode = ''; this.vel = { x: 0, y: 0 }; this.boxOnce = false;
    this.mouse = false; this.hover = null; // the last pointer was a mouse; where it is on the map
    for (const t of ['pointerdown', 'pointermove']) window.addEventListener(t, (e) => { this.mouse = e.pointerType === 'mouse'; }, { capture: true });
    canvas.addEventListener('pointerleave', () => { this.hover = null; });
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.cancel(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
    this.keys = new Set();
    window.addEventListener('keydown', (e) => this.keys.add(e.key));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key));
  }

  at(e) { const r = this.c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  down(e) {
    if (!this.game.playing) return;
    try { this.c.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capture */ }
    const q = this.at(e);
    this.p.set(e.pointerId, { ...q, sx: q.x, sy: q.y });
    this.vel.x = this.vel.y = 0;
    clearTimeout(this.timer);
    if (this.p.size === 2) { this.mode = 'pinch'; this.game.box = null; this.pinch = this.span(); this.twist = 0; return; }
    if (this.p.size > 2) return;
    if (e.pointerType === 'mouse') {
      if (e.button === 0 && this.game.ghost) { this.mode = ''; this.game.moveGhost(q.x, q.y); this.game.confirmPlace(); return; }
      this.mode = ['mouse', 'orbit', 'mousepan'][e.button] || 'mouse'; return;
    }
    if (this.game.ghost && this.game.overGhost(q.x, q.y)) { this.mode = 'ghost'; return; }
    if (this.boxOnce) { this.startBox(q); return; }
    this.mode = 'maybe';
    this.timer = setTimeout(() => {
      if (this.mode === 'maybe' && !this.game.ghost) { this.startBox(q); if (navigator.vibrate) navigator.vibrate(12); }
    }, HOLD_MS);
  }
  startBox(q) { this.mode = 'box'; this.game.box = { x0: q.x, y0: q.y, x1: q.x, y1: q.y }; }

  span() {
    const [a, b] = [...this.p.values()];
    return { a: Math.atan2(b.y - a.y, b.x - a.x), d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  move(e) {
    this.hover = e.pointerType === 'mouse' ? this.at(e) : null;
    const f = this.p.get(e.pointerId);
    if (!f) return;
    const q = this.at(e), dx = q.x - f.x, dy = q.y - f.y;
    f.x = q.x; f.y = q.y;
    const far = Math.hypot(f.x - f.sx, f.y - f.sy) > TAP_SLOP;
    switch (this.mode) {
      case 'maybe': if (far) { clearTimeout(this.timer); this.mode = 'pan'; this.pan(f.x - f.sx, f.y - f.sy); this.stamp = performance.now(); } break;
      case 'mouse': if (far) this.startBox({ x: f.sx, y: f.sy }); break;
      case 'mousepan': case 'pan': {
        this.pan(dx, dy);
        const now = performance.now(), dt = clamp(now - this.stamp, 4, 60) / 1000; this.stamp = now;
        this.vel.x = this.vel.x * 0.6 + dx / dt * 0.4; this.vel.y = this.vel.y * 0.6 + dy / dt * 0.4;
        break;
      }
      case 'orbit': { const r = this.game.renderer; r.cam.tilt += dy * 0.004; r.turnAt(r.cw / 2, r.ch / 2, -dx * 0.006); break; }
      case 'box': this.game.box.x1 = q.x; this.game.box.y1 = q.y; break;
      case 'ghost': this.game.moveGhost(q.x, q.y); break;
      case 'pinch': {
        const n = this.span(), o = this.pinch;
        this.pan(n.x - o.x, n.y - o.y);
        this.zoomAt(n.x, n.y, n.d / o.d);
        // Turning starts only after a clear twist, so that zooming keeps the map straight.
        const turn = angleDiff(o.a, n.a), before = Math.abs(this.twist);
        this.twist += turn;
        if (before > 0.22) this.game.renderer.turnAt(n.x, n.y, turn);
        this.pinch = n;
        break;
      }
    }
  }

  up(e) {
    const f = this.p.get(e.pointerId);
    if (!f) return;
    this.p.delete(e.pointerId);
    clearTimeout(this.timer);
    const mode = this.mode, still = Math.hypot(f.x - f.sx, f.y - f.sy) <= TAP_SLOP;
    if (mode === 'pinch') { this.mode = this.p.size === 1 ? 'pan' : ''; this.stamp = performance.now(); return; }
    this.mode = '';
    if (mode === 'box') {
      const b = this.game.box; this.game.box = null;
      this.setBoxOnce(false);
      if (Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > 14) this.game.selectBox(b); else this.game.tap(f.x, f.y);
    } else if (mode === 'maybe' || mode === 'mouse') this.game.tap(f.x, f.y);
    else if (mode === 'mousepan' && still) { if (this.game.ghost) this.game.ghost = null; else this.game.deselect(); }
    if (mode !== 'pan' || performance.now() - this.stamp > 60) this.vel.x = this.vel.y = 0;
  }
  cancel(e) { this.p.delete(e.pointerId); clearTimeout(this.timer); this.mode = ''; this.game.box = null; }

  setBoxOnce(on) { this.boxOnce = on; document.getElementById('b-box').classList.toggle('on', on); }

  pan(dx, dy) { this.game.renderer.pan(dx, dy); }
  zoomAt(x, y, f) { this.game.renderer.zoomAt(x, y, f); }

  step(dt) {
    const v = this.vel;
    if (!this.p.size && Math.hypot(v.x, v.y) > 12) { this.pan(v.x * dt, v.y * dt); const k = Math.pow(0.02, dt); v.x *= k; v.y *= k; }
    const k = this.keys, s = 700 * dt;
    const x = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0), y = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
    if (x || y) this.pan(x * s, y * s);
    // Every frame, because the map can also move under a resting mouse.
    if (this.game.ghost && this.mouse && this.hover) this.game.moveGhost(this.hover.x, this.hover.y);
  }
}
