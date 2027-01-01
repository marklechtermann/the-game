import { TAU, angleDiff, clamp, lerp, smoothstep } from './util.js';
import { BUILDINGS, LOAD_MAX, TEAMS, WEAPONS } from './data.js';
import { N, T } from './map.js';
import { PX, drawStack } from './sprites.js';

export class Renderer {
  constructor(canvas, terrain, sprites) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.terrain = terrain;
    this.S = sprites;
    this.cam = { x: N / 2, y: N / 2, zoom: 0.75 };
    this.fogNow = new Float32Array(N * N).fill(1);
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = this.fogCanvas.height = N;
    this.fogImg = this.fogCanvas.getContext('2d').createImageData(N, N);
    this.time = 0;
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cw = r.width; this.ch = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.clampCam();
  }

  minZoom() { return Math.max(0.36, this.cw / (N * PX), this.ch / (N * PX)); }
  clampCam() {
    const c = this.cam;
    c.zoom = clamp(c.zoom, this.minZoom(), 2);
    const hw = this.cw / (2 * PX * c.zoom), hh = this.ch / (2 * PX * c.zoom);
    c.x = clamp(c.x, Math.min(hw, N / 2), Math.max(N - hw, N / 2));
    c.y = clamp(c.y, Math.min(hh, N / 2), Math.max(N - hh, N / 2));
  }
  toWorld(sx, sy) { const k = PX * this.cam.zoom; return { x: this.cam.x + (sx - this.cw / 2) / k, y: this.cam.y + (sy - this.ch / 2) / k }; }
  toScreen(x, y) { const k = PX * this.cam.zoom; return { x: (x - this.cam.x) * k + this.cw / 2, y: (y - this.cam.y) * k + this.ch / 2 }; }

  frame(world, fx, alpha, dt, ui) {
    this.time += dt;
    const g = this.g, c = this.cam, s = c.zoom * this.dpr;
    const shake = fx.shake > 0 ? fx.shake * 5 : 0;
    const ox = Math.round(this.canvas.width / 2 - c.x * PX * s + (Math.random() - 0.5) * shake * this.dpr);
    const oy = Math.round(this.canvas.height / 2 - c.y * PX * s + (Math.random() - 0.5) * shake * this.dpr);
    const hw = this.cw / (2 * PX * c.zoom), hh = this.ch / (2 * PX * c.zoom);
    const view = { x0: c.x - hw, y0: c.y - hh, x1: c.x + hw, y1: c.y + hh, has(x, y, m = 1) { return x > this.x0 - m && x < this.x1 + m && y > this.y0 - m && y < this.y1 + m; } };
    this.view = view;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#0a0c09'; g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(s, 0, 0, s, ox, oy);
    g.imageSmoothingEnabled = true;

    for (const k of this.terrain.chunks) {
      if (k.x + k.size < view.x0 || k.x > view.x1 || k.y + k.size < view.y0 || k.y > view.y1) continue;
      g.drawImage(k.canvas, k.x * PX, k.y * PX, k.size * PX + 0.6, k.size * PX + 0.6);
    }
    this.water(g, world, view);
    fx.drawDecals(g, view);

    const fogged = !ui.noFog;
    const shown = (t) => !fogged || t.owner === 0 || world.seenBy(0, t) || (!t.unit && t.seen);
    const items = [];
    for (const b of world.buildings) if (view.has(b.cx, b.cy, 4) && shown(b)) items.push([b.y + b.h - 0.35, 0, b]);
    for (const u of world.units) if (view.has(u.x, u.y, 2) && shown(u)) items.push([lerp(u.py, u.y, alpha) + 0.2, 1, u]);
    for (const t of world.map.trees) if (view.has(t.x, t.y, 2)) items.push([t.y, 2, t]);
    const { ore } = world.map;
    for (let y = Math.max(0, view.y0 | 0); y <= Math.min(N - 1, view.y1 + 1); y++) {
      for (let x = Math.max(0, view.x0 | 0); x <= Math.min(N - 1, view.x1); x++) {
        const i = y * N + x;
        if (ore[i] > 0 && (!fogged || world.explored[i])) items.push([y + 0.55, 3, i]);
      }
    }
    items.sort((a, b) => a[0] - b[0]);

    // Slabs and selection marks lie on the ground, below everything that stands on it.
    for (const id of ui.sel) { const u = world.get(id); if (u) this.ring(g, u, alpha); }
    for (const [, kind, o] of items) {
      if (kind === 0) this.building(g, o, world);
      else if (kind === 1) this.unit(g, o, alpha);
      else if (kind === 2) { const w = 84 * o.s, h = 96 * o.s; g.drawImage(this.S.trees[o.v], o.x * PX - 36 * o.s, o.y * PX - 70 * o.s, w, h); } else {
        const level = clamp(Math.floor(ore[o] / 150), 0, 3), v = world.map.variant[o];
        g.drawImage(this.S.crystals[v * 4 + level], (o % N) * PX - 8, ((o / N) | 0) * PX - 12, 64, 64);
      }
    }
    for (const sh of world.shots) this.shot(g, sh, alpha);
    fx.draw(g, view);
    if (fogged) this.fog(g, world, dt);

    for (const u of world.units) {
      if (!view.has(u.x, u.y) || !shown(u)) continue;
      const sel = ui.sel.has(u.id);
      if (sel || (u.hitAt && world.time - u.hitAt < 2.5)) this.bar(g, lerp(u.px, u.x, alpha) * PX, lerp(u.py, u.y, alpha) * PX - (u.d.cat === 'infantry' ? 27 : 36), u.d.cat === 'infantry' ? 18 : 36, u.hp / u.max, sel && u.key === 'harvester' ? u.load / LOAD_MAX : -1);
    }
    for (const b of world.buildings) {
      if (!view.has(b.cx, b.cy, 3) || !shown(b)) continue;
      const sel = ui.selB === b.id;
      if (sel) this.brackets(g, b);
      if (sel || (b.hitAt && world.time - b.hitAt < 2.5) || b.repairing) this.bar(g, b.cx * PX, b.y * PX - 14, b.w * PX * 0.8, b.hp / b.max, -1);
      if (sel && b.rally) this.rally(g, b);
    }
    if (ui.ghost) this.ghost(g, ui.ghost, world);
    if (ui.box) this.box(g, ui.box);
  }

  water(g, world, view) {
    const { type, variant } = world.map;
    g.strokeStyle = '#d7efff'; g.lineWidth = 1.3; g.lineCap = 'round';
    for (let y = Math.max(0, view.y0 | 0); y <= Math.min(N - 1, view.y1); y++) {
      for (let x = Math.max(0, view.x0 | 0); x <= Math.min(N - 1, view.x1); x++) {
        const i = y * N + x;
        if (type[i] !== T.WATER && type[i] !== T.FORD) continue;
        const ph = this.time * 0.9 + variant[i] * 1.7 + x * 2.1 + y * 1.3, a = Math.sin(ph);
        if (a < 0.1) continue;
        g.globalAlpha = a * (type[i] === T.WATER ? 0.3 : 0.16);
        const px = (x + 0.2 + variant[i] * 0.15) * PX + Math.cos(ph * 0.5) * 5, py = (y + 0.5 + Math.sin(x * 5 + y) * 0.3) * PX, w = 8 + variant[i] * 3;
        g.beginPath(); g.moveTo(px - w, py); g.quadraticCurveTo(px - w / 2, py - 3, px, py); g.quadraticCurveTo(px + w / 2, py + 3, px + w, py); g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  unit(g, u, alpha) {
    const S = this.S, x = lerp(u.px, u.x, alpha) * PX, y = lerp(u.py, u.y, alpha) * PX;
    const a = u.pa + angleDiff(u.pa, u.a) * alpha;
    if (u.d.cat === 'infantry') {
      const f = u.v > 0.05 ? Math.floor(u.walk * 5 + u.id) % 4 : 0;
      drawStack(g, S.men[u.owner][u.key][f], a, x, y, 1.05);
      return;
    }
    const kick = u.recoil > 0 ? u.recoil * 2.5 : 0;
    const body = u.key === 'harvester' && u.load > LOAD_MAX * 0.4 ? S.full[u.owner] : S.body[u.owner][u.key];
    const shiver = u.hstate === 'load' ? Math.sin(this.time * 40 + u.id) * 0.7 : 0;
    const arty = u.key === 'arty' ? kick : 0;
    drawStack(g, body, a, x + shiver - Math.cos(a) * arty, y - Math.sin(a) * arty);
    const t = S.turret[u.owner][u.key];
    if (t) { const ta = u.pta + angleDiff(u.pta, u.ta) * alpha; drawStack(g, t, ta, x - Math.cos(ta) * kick, y - Math.sin(ta) * kick); }
  }

  building(g, b, world) {
    const S = this.S, s = S.buildings[b.owner][b.key], x = b.x * PX - s.left, y = b.y * PX - s.top;
    const age = world.time - b.born;
    if (age < 1.3) { // The building rises from the ground.
      const k = smoothstep(0, 1.3, age), h = s.h * k;
      g.globalAlpha = 0.25; g.drawImage(s.canvas, x, y, s.w, s.h); g.globalAlpha = 1;
      const sy = s.h - h;
      g.drawImage(s.canvas, 0, sy * 2, s.canvas.width, h * 2, x, y + sy, s.w, h);
      g.fillStyle = 'rgba(255,210,110,.8)'; g.fillRect(b.x * PX, y + sy, b.w * PX, 2);
      return;
    }
    g.drawImage(s.canvas, x, y, s.w, s.h);
    const bx = b.x * PX, by = b.y * PX;
    if (b.key === 'factory' && b.door > 0) {
      const k = Math.min(1, b.door * 2);
      g.globalAlpha = k * 0.85; g.fillStyle = '#ffcf75'; g.fillRect(bx + 34, by + 85, 60, 29); g.globalAlpha = 1;
    }
    if (b.key === 'turret') {
      const kick = b.recoil * 3;
      drawStack(g, S.gun[b.owner], b.ta, bx + 24 - Math.cos(b.ta) * kick, by + 27 - Math.sin(b.ta) * kick);
    }
    if (b.key === 'radar') drawStack(g, S.dish[b.owner], world.lowPower(b.owner) ? 0.8 : this.time * 0.8, bx + 46, by + 44);
    if (b.flash > 0.6) { g.globalAlpha = 0.14; g.fillStyle = '#fff'; g.fillRect(bx + 4, by + 2, b.w * PX - 8, b.h * PX - 6); g.globalAlpha = 1; }
  }

  shot(g, s, alpha) {
    const x = lerp(s.px, s.x, alpha) * PX, y = lerp(s.py, s.y, alpha) * PX, z = lerp(s.pz, s.z, alpha) * PX + 12;
    if (s.kind === 'arc') {
      g.globalAlpha = 0.35; g.fillStyle = '#000'; g.beginPath(); g.ellipse(x, y, 4, 2.5, 0, 0, TAU); g.fill(); g.globalAlpha = 1;
      g.fillStyle = '#26241f'; g.beginPath(); g.arc(x, y - z, 3.6, 0, TAU); g.fill();
      g.fillStyle = '#ffb14a'; g.beginPath(); g.arc(x - 0.8, y - z - 0.8, 1.6, 0, TAU); g.fill();
      return;
    }
    g.save(); g.translate(x, y - z); g.rotate(s.a);
    if (s.kind === 'rocket') { g.fillStyle = '#dcdad0'; g.fillRect(-5, -1.5, 9, 3); g.fillStyle = '#c8402c'; g.fillRect(3, -1.5, 3, 3); } else {
      g.globalCompositeOperation = 'lighter';
      for (const o of s.w.twin ? [-4, 4] : [0]) { g.fillStyle = 'rgba(255,190,90,.55)'; g.fillRect(-13, o - 1.6, 15, 3.2); g.fillStyle = '#fff2c4'; g.fillRect(-4, o - 1.2, 8, 2.4); }
    }
    g.restore();
    const glow = this.S.glow, r = 26; g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.5; g.drawImage(glow, x - r / 2, y - z - r / 2, r, r); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  fog(g, world, dt) {
    const now = this.fogNow, { visible, explored } = world, d = this.fogImg.data, k = Math.min(1, dt * 7);
    for (let i = 0; i < N * N; i++) now[i] += ((visible[i] ? 0 : explored[i] ? 0.42 : 1) - now[i]) * k;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x, l = x ? i - 1 : i, r = x < N - 1 ? i + 1 : i, u = y ? i - N : i, o = y < N - 1 ? i + N : i;
        d[i * 4] = 8; d[i * 4 + 1] = 11; d[i * 4 + 2] = 10;
        d[i * 4 + 3] = (now[i] * 0.4 + (now[l] + now[r] + now[u] + now[o]) * 0.15) * 255;
      }
    }
    this.fogCanvas.getContext('2d').putImageData(this.fogImg, 0, 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.fogCanvas, 0, 0, N * PX, N * PX);
  }

  ring(g, u, alpha) {
    const x = lerp(u.px, u.x, alpha) * PX, y = lerp(u.py, u.y, alpha) * PX + 2, r = u.d.cat === 'infantry' ? 11 : u.r * PX + 7;
    g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.4)'; g.beginPath(); g.ellipse(x, y, r, r * 0.86, 0, 0, TAU); g.stroke();
    g.lineWidth = 2; g.strokeStyle = '#b9ff8a'; g.stroke();
  }
  brackets(g, b) {
    const x = b.x * PX + 1, y = b.y * PX + 1, w = b.w * PX - 2, h = b.h * PX - 2, l = 13;
    for (const [lw, col] of [[5, 'rgba(0,0,0,.45)'], [2.5, b.owner ? '#ff8f7a' : '#b9ff8a']]) {
      g.lineWidth = lw; g.strokeStyle = col; g.beginPath();
      for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) { g.moveTo(cx + sx * l, cy); g.lineTo(cx, cy); g.lineTo(cx, cy + sy * l); }
      g.stroke();
    }
  }
  bar(g, x, y, w, k, load) {
    g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x - w / 2 - 1, y - 1, w + 2, 6);
    g.fillStyle = k > 0.6 ? '#7ddb52' : k > 0.3 ? '#f1c232' : '#ef4a35'; g.fillRect(x - w / 2, y, w * clamp(k, 0, 1), 4);
    if (load >= 0) { g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x - w / 2 - 1, y + 5, w + 2, 4); g.fillStyle = '#ffb52e'; g.fillRect(x - w / 2, y + 5, w * load, 3); }
  }
  rally(g, b) {
    const x = b.rally.x * PX, y = b.rally.y * PX;
    g.setLineDash([7, 7]); g.lineWidth = 2; g.strokeStyle = 'rgba(185,255,138,.7)'; g.beginPath(); g.moveTo(b.cx * PX, (b.y + b.h) * PX); g.lineTo(x, y); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#ddd'; g.fillRect(x - 1, y - 24, 2, 24); g.fillStyle = TEAMS[0].dot; g.beginPath(); g.moveTo(x + 1, y - 24); g.lineTo(x + 15, y - 19); g.lineTo(x + 1, y - 13); g.fill();
  }
  ghost(g, gh, world) {
    const d = BUILDINGS[gh.key], s = this.S.buildings[0][gh.key], near = world.nearBase(0, gh.x, gh.y, d.w, d.h);
    g.globalAlpha = 0.62; g.drawImage(s.canvas, gh.x * PX - s.left, gh.y * PX - s.top, s.w, s.h);
    if (gh.key === 'turret') drawStack(g, this.S.gun[0], -0.8, gh.x * PX + 24, gh.y * PX + 27);
    for (let j = gh.y; j < gh.y + d.h; j++) for (let i = gh.x; i < gh.x + d.w; i++) {
      g.globalAlpha = 0.42; g.fillStyle = near && world.tileOk(0, i, j) ? '#6dff5a' : '#ff3a24'; g.fillRect(i * PX + 1, j * PX + 1, PX - 2, PX - 2);
    }
    g.globalAlpha = 1;
    if (d.weapon) { g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 2; g.setLineDash([10, 8]); g.beginPath(); g.arc((gh.x + 0.5) * PX, (gh.y + 0.5) * PX, WEAPONS[d.weapon].range * PX, 0, TAU); g.stroke(); g.setLineDash([]); }
  }
  box(g, b) {
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1), w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
    g.fillStyle = 'rgba(185,255,138,.13)'; g.fillRect(x, y, w, h); g.strokeStyle = '#b9ff8a'; g.lineWidth = 1.5; g.strokeRect(x, y, w, h);
    if (w < 10 && h < 10) { g.beginPath(); g.arc(b.x1, b.y1, 30, 0, TAU); g.stroke(); }
  }
}
