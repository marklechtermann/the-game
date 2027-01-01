import { TAU, clamp, rng } from './util.js';
import { BUILDINGS, TEAMS, UNITS } from './data.js';

// All graphics are drawn by code when the game starts. Vehicles and soldiers are "stacks": many thin
// slices on top of each other, rotated per direction, which gives solid bodies seen from above.

export const PX = 48; // world pixels per tile
const SCALE = 2; // sprite pixels per world pixel
const SHX = 0.5, SHY = 0.34; // shadow offset per pixel of height

const make = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function poly(g, pts) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); }
function disc(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); }

export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (hex[0] === '#' ? [n >> 16, (n >> 8) & 255, n & 255] : hex.match(/\d+/g).map(Number)).map((v) => Math.round(clamp(f > 1 ? v + (255 - v) * (f - 1) : v * f, 0, 255)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/* ---------- Stacks ---------- */

const part = (z0, z1, side, top, path, deco) => ({ z0, z1, side, top, path, deco });

function bakeStack(parts, cell, n) {
  const cols = 8, size = cell * SCALE;
  const canvas = make(cols * size, Math.ceil(n / cols) * size), g = canvas.getContext('2d');
  const tmp = make(size, size), t = tmp.getContext('2d');
  const max = Math.max(...parts.map((p) => p.z1)), cy = cell * 0.56;
  for (let k = 0; k < n; k++) {
    const a = k / n * TAU, ox = (k % cols) * size, oy = Math.floor(k / cols) * size;
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.clearRect(0, 0, size, size);
    t.fillStyle = '#000';
    for (let z = 0; z <= max; z += 1) {
      t.setTransform(SCALE, 0, 0, SCALE, (cell / 2 + z * SHX) * SCALE, (cy + z * SHY) * SCALE);
      t.rotate(a);
      for (const p of parts) if (z >= p.z0 && z <= p.z1) { p.path(t); t.fill(); }
    }
    g.globalAlpha = 0.34;
    g.drawImage(tmp, ox, oy);
    g.globalAlpha = 1;

    t.setTransform(1, 0, 0, 1, 0, 0);
    t.clearRect(0, 0, size, size);
    for (let z = 0; z <= max; z += 0.5) {
      t.setTransform(SCALE, 0, 0, SCALE, cell / 2 * SCALE, (cy - z) * SCALE);
      t.rotate(a);
      for (const p of parts) {
        if (z < p.z0 || z > p.z1) continue;
        const top = z + 0.5 > p.z1;
        p.path(t);
        t.fillStyle = top ? p.top : shade(p.side, 0.72 + 0.38 * (z - p.z0) / Math.max(1, p.z1 - p.z0));
        t.fill();
        if (!top || p.z1 - p.z0 < 1) continue;
        t.strokeStyle = 'rgba(255,255,255,.22)'; t.lineWidth = 0.7; t.stroke();
        if (p.deco) p.deco(t);
      }
    }
    // Light from the upper left.
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalCompositeOperation = 'source-atop';
    const l = t.createLinearGradient(size * 0.25, size * 0.2, size * 0.75, size * 0.8);
    l.addColorStop(0, 'rgba(255,246,214,.2)'); l.addColorStop(0.5, 'rgba(0,0,0,0)'); l.addColorStop(1, 'rgba(0,0,20,.24)');
    t.fillStyle = l; t.fillRect(0, 0, size, size);
    t.globalCompositeOperation = 'source-over';
    g.drawImage(tmp, ox, oy);
  }
  return { canvas, cell, n, size, cols, cy };
}

/** Draws the direction of a stack that is closest to angle a, at world pixel x, y. */
export function drawStack(g, s, a, x, y, scale = 1) {
  const k = ((Math.round(a / TAU * s.n) % s.n) + s.n) % s.n;
  const w = s.cell * scale;
  g.drawImage(s.canvas, (k % s.cols) * s.size, Math.floor(k / s.cols) * s.size, s.size, s.size, x - w / 2, y - s.cy * scale, w, w);
}

/* ---------- Vehicles ---------- */

const STEEL = '#6d6f6b', DARK = '#2a2b28', GUN = '#4b4e4c';

function tracks(x, w, y, h, z) {
  const deco = (sy) => (g) => {
    g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 1.1;
    g.beginPath();
    for (let i = x + 2.5; i < x + w - 1; i += 3.2) { g.moveTo(i, sy + 0.6); g.lineTo(i, sy + h - 0.6); }
    g.stroke();
  };
  return [-y - h, y].map((sy) => part(0, z, '#22231f', '#494a43', (g) => rr(g, x, sy, w, h, 3), deco(sy)));
}
function wheels(list, r, w, z) {
  return list.map(([x, y]) => part(0, z, '#1b1b19', '#3a3a36', (g) => rr(g, x - r, y - w / 2, r * 2, w, 2)));
}
const grille = (x, y, w, h) => (g) => {
  g.fillStyle = 'rgba(0,0,0,.45)';
  for (let i = 0; i < 4; i++) g.fillRect(x + i * w / 4, y, w / 7, h);
};

const VEHICLES = {
  tank: (c) => ({
    cell: 92,
    body: [
      ...tracks(-22, 44, 8.5, 7.5, 7),
      part(3, 9.5, c.hull, c.hull, (g) => poly(g, [[-20, -9], [15, -9], [21, -6], [21, 6], [15, 9], [-20, 9]])),
      part(9.5, 11.5, c.hull, c.hull, (g) => rr(g, -19, -8, 31, 16, 2), (g) => {
        grille(-17, -6, 9, 12)(g);
        g.fillStyle = c.light; g.fillRect(8, -7, 2, 14);
      }),
    ],
    turret: [
      part(12, 18, c.main, c.main, (g) => poly(g, [[-13, -7], [-4, -9], [7, -6.5], [11, -3], [11, 3], [7, 6.5], [-4, 9], [-13, 7]]), (g) => {
        g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(-12, -5, 4, 10);
        g.fillStyle = c.light; g.fillRect(-3, -7, 1.8, 14);
      }),
      part(14, 16.5, GUN, '#7c807d', (g) => g.beginPath() || g.rect(9, -1.5, 21, 3)),
      part(13.5, 17, GUN, '#6a6e6b', (g) => g.beginPath() || g.rect(28, -2.5, 4.5, 5)),
      part(18, 20, c.dark, shade(c.main, 0.8), (g) => disc(g, -3, 2.5, 3.2)),
    ],
  }),
  heavy: (c) => ({
    cell: 128,
    body: [
      ...tracks(-27, 54, 11.5, 9, 9),
      part(3, 12, c.hull, c.hull, (g) => poly(g, [[-25, -12], [18, -12], [26, -8], [26, 8], [18, 12], [-25, 12]])),
      part(7, 11, c.dark, c.main, (g) => { g.beginPath(); g.rect(-20, -20, 38, 7); g.rect(-20, 13, 38, 7); }),
      part(12, 14, c.hull, c.hull, (g) => rr(g, -24, -11, 38, 22, 2), (g) => {
        grille(-22, -8, 11, 16)(g);
        g.fillStyle = c.light; g.fillRect(10, -10, 2.4, 20);
      }),
    ],
    turret: [
      part(14, 22, c.main, c.main, (g) => poly(g, [[-17, -10], [-6, -13], [8, -11], [14, -6], [14, 6], [8, 11], [-6, 13], [-17, 10]]), (g) => {
        g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(-16, -7, 5, 14);
        g.fillStyle = c.light; g.fillRect(-5, -11, 2, 22);
      }),
      ...[-5, 5].flatMap((y) => [
        part(16.5, 19.5, GUN, '#7c807d', (g) => g.beginPath() || g.rect(11, y - 1.8, 24, 3.6)),
        part(16, 20, GUN, '#666a67', (g) => g.beginPath() || g.rect(32, y - 2.8, 5, 5.6)),
      ]),
      part(22, 25, c.dark, shade(c.main, 0.8), (g) => disc(g, -5, 4, 4)),
      part(22, 27, DARK, '#555555', (g) => rr(g, -12, -8, 6, 5, 1)),
    ],
  }),
  buggy: (c) => ({
    cell: 66,
    body: [
      ...wheels([[-11, -10], [-11, 10], [11, -10], [11, 10]], 5, 5, 7.5),
      part(3, 8, c.hull, c.hull, (g) => poly(g, [[-16, -7], [6, -7], [17, -5], [17, 5], [6, 7], [-16, 7]]), (g) => {
        g.fillStyle = c.light; g.fillRect(10, -5, 2, 10);
      }),
      part(8, 12, '#39424a', '#26343f', (g) => poly(g, [[-5, -6], [4, -6], [8, -4.5], [8, 4.5], [4, 6], [-5, 6]])),
      part(12, 13, c.main, c.main, (g) => rr(g, -6, -5.5, 9, 11, 2)),
      part(8, 11, STEEL, '#85877f', (g) => rr(g, -15, -5, 7, 10, 1)),
    ],
    turret: [
      part(13, 16, DARK, '#5b5e5b', (g) => disc(g, -2, 0, 3.6)),
      part(15, 17, GUN, '#8b8f8c', (g) => { g.beginPath(); g.rect(0, -2, 13, 1.4); g.rect(0, 0.7, 13, 1.4); }),
    ],
  }),
  arty: (c) => ({
    cell: 126,
    body: [
      ...tracks(-22, 42, 8, 7, 7),
      part(3, 10, c.hull, c.hull, (g) => rr(g, -21, -9, 40, 18, 3), (g) => { g.fillStyle = c.light; g.fillRect(14, -8, 2, 16); }),
      part(10, 17, c.main, c.main, (g) => rr(g, -18, -9, 20, 18, 2), (g) => { grille(-16, -6, 9, 12)(g); }),
      ...Array.from({ length: 13 }, (_, i) => part(14 + i * 1.05, 17.5 + i * 1.05, GUN, '#858985', (g) => g.beginPath() || g.rect(-4 + i * 3, -1.9, 3.4, 3.8))),
      part(26.5, 31.5, GUN, '#5f6360', (g) => g.beginPath() || g.rect(34, -3, 5, 6)),
    ],
  }),
  harvester: (c, full) => ({
    cell: 96,
    body: [
      ...tracks(-24, 44, 10, 8, 8),
      part(3, 10, '#57584f', '#6c6d62', (g) => rr(g, -24, -11, 46, 22, 2)),
      part(10, 21, '#8a7f5d', '#4b4536', (g) => rr(g, -24, -13, 30, 26, 2), (g) => {
        g.fillStyle = full ? '#d98a1c' : '#2a271f'; rr(g, -21.5, -10.5, 25, 21, 1); g.fill();
        if (full) {
          const r = rng(5);
          for (let i = 0; i < 34; i++) {
            g.fillStyle = ['#ffd064', '#ffb52e', '#b96812'][i % 3];
            const x = -20 + r() * 21, y = -9 + r() * 17, s = 1.5 + r() * 2;
            poly(g, [[x, y - s], [x + s, y], [x, y + s], [x - s, y]]); g.fill();
          }
        }
      }),
      part(10, 19, c.main, c.main, (g) => poly(g, [[8, -10], [17, -10], [20, -7], [20, 7], [17, 10], [8, 10]]), (g) => {
        g.fillStyle = '#1f2f3a'; g.fillRect(15, -7, 3.4, 14);
        g.fillStyle = c.light; g.fillRect(9.5, -9, 2, 18);
      }),
      part(1, 7, '#5b5c55', '#8b8c82', (g) => rr(g, 22, -14, 7, 28, 1), (g) => {
        g.fillStyle = '#d9b23a'; for (let i = -13; i < 13; i += 6) g.fillRect(23, i, 5, 3);
      }),
    ],
  }),
};

/* ---------- Infantry ---------- */

function soldier(c, rocket, step) {
  const s = 1.3, q = step * 2.6;
  return [
    part(0, 6, '#2c2e26', '#3b3d33', (g) => { g.beginPath(); g.ellipse(q * s, -1.8 * s, 2 * s, 1.4 * s, 0, 0, TAU); g.ellipse(-q * s, 1.8 * s, 2 * s, 1.4 * s, 0, 0, TAU); }),
    part(6, 13, c.main, c.main, (g) => rr(g, -2.3 * s, -3.7 * s, 4.6 * s, 7.4 * s, 2), (g) => { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(-2.2 * s, -2 * s, 1.6 * s, 4 * s); }),
    rocket
      ? part(12, 15, '#3c4034', '#6e7562', (g) => g.beginPath() || g.rect(-6 * s, 1.4 * s, 14 * s, 2.3 * s))
      : part(9.5, 11, '#1f1f1c', '#45453f', (g) => g.beginPath() || g.rect(0, 1.2 * s, 8.5 * s, 1.2 * s)),
    part(13, 17.5, shade(c.main, 0.75), shade(c.main, 1.18), (g) => disc(g, 0.3, -0.3, 2.3 * s)),
  ];
}

/* ---------- Buildings ---------- */

class Art {
  constructor(w, h, top) {
    this.w = w * PX; this.h = h * PX; this.top = top;
    this.canvas = make((this.w + 48) * SCALE, (this.h + top + 24) * SCALE);
    this.g = this.canvas.getContext('2d');
    this.g.scale(SCALE, SCALE);
    this.g.translate(8, top);
    this.shadows = []; this.draws = [];
  }
  slab(color = '#8f8c80') {
    const { g, w, h } = this;
    g.fillStyle = 'rgba(0,0,0,.25)'; rr(g, 2, 3, w - 2, h - 2, 5); g.fill();
    g.fillStyle = shade(color, 0.72); rr(g, 2, 2, w - 4, h - 3, 5); g.fill();
    g.fillStyle = color; rr(g, 2, 2, w - 4, h - 6, 5); g.fill();
    g.save(); g.clip();
    const r = rng(w * 7 + h);
    g.strokeStyle = 'rgba(0,0,0,.16)'; g.lineWidth = 1;
    g.beginPath();
    for (let x = 24; x < w; x += 24) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, h); }
    for (let y = 24; y < h; y += 24) { g.moveTo(0, y + 0.5); g.lineTo(w, y + 0.5); }
    g.stroke();
    for (let i = 0; i < w * h / 260; i++) {
      g.fillStyle = r() < 0.6 ? 'rgba(0,0,0,.07)' : 'rgba(255,255,255,.08)';
      g.beginPath(); g.ellipse(r() * w, r() * h, 2 + r() * 9, 1 + r() * 5, r() * 3, 0, TAU); g.fill();
    }
    g.restore();
  }
  hazard(x, y, w, h) {
    this.draws.push((g) => {
      g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
      g.fillStyle = '#d6ae35'; g.fillRect(x, y, w, h);
      g.fillStyle = '#25241f';
      for (let i = -h; i < w + h; i += 8) { poly(g, [[x + i, y + h], [x + i + 4, y + h], [x + i + 4 + h, y], [x + i + h, y]]); g.fill(); }
      g.restore();
    });
  }
  box(x, y, w, h, z, H, c, deco, front) {
    this.shadows.push((g) => { for (let t = z; t <= z + H; t += 2) g.fillRect(x + t * SHX, y + t * SHY, w, h); });
    this.draws.push((g) => {
      const fy = y + h - z - H;
      const l = g.createLinearGradient(0, fy, 0, fy + H);
      l.addColorStop(0, shade(c.front, 1.05)); l.addColorStop(1, shade(c.front, 0.68));
      g.fillStyle = l; g.fillRect(x, fy, w, H);
      if (front) { g.save(); g.translate(x, fy); front(g, w, H); g.restore(); }
      g.save(); g.translate(x, y - z - H);
      const t = g.createLinearGradient(0, 0, w, h);
      t.addColorStop(0, shade(c.top, 1.14)); t.addColorStop(1, shade(c.top, 0.88));
      g.fillStyle = t; g.fillRect(0, 0, w, h);
      if (deco) deco(g, w, h);
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, h);
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, h - 1, w, 1); g.fillRect(w - 1, 0, 1, h);
      g.restore();
    });
  }
  cyl(x, y, r, z, H, c, deco) {
    this.shadows.push((g) => { for (let t = z; t <= z + H; t += 2) { disc(g, x + t * SHX, y + t * SHY, r); g.fill(); } });
    this.draws.push((g) => {
      const l = g.createLinearGradient(x - r, 0, x + r, 0);
      l.addColorStop(0, shade(c.front, 0.9)); l.addColorStop(0.3, shade(c.front, 1.25)); l.addColorStop(1, shade(c.front, 0.5));
      g.fillStyle = l;
      g.beginPath(); g.moveTo(x - r, y - z - H); g.lineTo(x - r, y - z); g.arc(x, y - z, r, Math.PI, 0, true); g.lineTo(x + r, y - z - H); g.fill();
      if (c.band) { g.strokeStyle = c.band; g.lineWidth = 3; g.beginPath(); g.arc(x, y - z - H * 0.55, r - 0.5, Math.PI * 0.99, 0.01, true); g.stroke(); }
      const t = g.createLinearGradient(x - r, y - z - H - r, x + r, y - z - H + r);
      t.addColorStop(0, shade(c.top, 1.2)); t.addColorStop(1, shade(c.top, 0.82));
      g.fillStyle = t; disc(g, x, y - z - H, r); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 1; g.stroke();
      if (deco) { g.save(); g.translate(x, y - z - H); deco(g, r); g.restore(); }
    });
  }
  pipe(pts, z, width, color) {
    this.shadows.push((g) => { g.lineWidth = width; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x + z * SHX, y + z * SHY) : g.moveTo(x + z * SHX, y + z * SHY))); g.stroke(); });
    this.draws.push((g) => {
      for (const [lw, f, dy] of [[width, 0.55, 0.8], [width * 0.7, 1, 0], [width * 0.25, 1.4, -width * 0.2]]) {
        g.strokeStyle = shade(color, f); g.lineWidth = lw; g.lineJoin = 'round';
        g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y - z + dy) : g.moveTo(x, y - z + dy))); g.stroke();
      }
    });
  }
  draw(fn) { this.draws.push(fn); }
  done() {
    const s = make(this.canvas.width, this.canvas.height), t = s.getContext('2d');
    t.scale(SCALE, SCALE); t.translate(8, this.top);
    for (const f of this.shadows) f(t);
    this.g.save(); this.g.setTransform(1, 0, 0, 1, 0, 0); this.g.globalAlpha = 0.36; this.g.drawImage(s, 0, 0); this.g.restore();
    for (const f of this.draws) f(this.g);
    return { canvas: this.canvas, top: this.top, left: 8, w: this.canvas.width / SCALE, h: this.canvas.height / SCALE };
  }
}

const fan = (x, y, r) => (g) => {
  g.fillStyle = 'rgba(0,0,0,.5)'; disc(g, x, y, r); g.fill();
  g.strokeStyle = '#a9aaa2'; g.lineWidth = 1.2; g.stroke();
  for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(x, y); g.arc(x, y, r - 1, k * TAU / 4, k * TAU / 4 + 0.7); g.fillStyle = '#7d7f78'; g.fill(); }
};
const windows = (n, y, h, lit = '#ffd98a') => (g, w) => {
  const step = w / n;
  for (let i = 0; i < n; i++) { g.fillStyle = '#1d2328'; g.fillRect(i * step + step * 0.2, y, step * 0.6, h); g.fillStyle = lit; g.globalAlpha = i % 3 === 1 ? 0.25 : 0.8; g.fillRect(i * step + step * 0.2 + 0.7, y + 0.7, step * 0.6 - 1.4, h - 1.4); g.globalAlpha = 1; }
};

const WALL = { top: '#a7a497', front: '#8b8779' }, IRON = { top: '#7f837f', front: '#646864' };

const PLANS = {
  yard(c) {
    const a = new Art(3, 3, 64); a.slab();
    a.hazard(18, 122, 62, 6);
    a.box(12, 26, 76, 84, 0, 34, { top: '#8e9089', front: '#75776f' }, (g, w, h) => {
      g.fillStyle = c.main; g.fillRect(6, 6, w - 12, 15); g.fillStyle = c.light; g.fillRect(6, 23, w - 12, 2);
      g.strokeStyle = 'rgba(0,0,0,.18)'; for (let y = 32; y < h; y += 7) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      fan(19, 52, 10)(g); fan(56, 52, 10)(g);
      g.fillStyle = '#35505f'; g.fillRect(12, 68, w - 24, 8);
    }, (g, w, H) => {
      g.fillStyle = '#23241f'; g.fillRect(8, 8, w - 16, H - 8);
      g.strokeStyle = 'rgba(255,255,255,.12)'; for (let y = 12; y < H; y += 4) { g.beginPath(); g.moveTo(8, y); g.lineTo(w - 8, y); g.stroke(); }
    });
    a.box(96, 64, 36, 42, 0, 20, WALL, (g, w) => { g.fillStyle = c.main; g.fillRect(4, 4, w - 8, 9); fan(18, 28, 7)(g); }, windows(4, 6, 7));
    a.box(98, 22, 26, 22, 0, 9, { top: '#9a7b45', front: '#7b6135' }, (g, w, h) => { g.strokeStyle = 'rgba(0,0,0,.35)'; g.strokeRect(3, 3, w - 6, h - 6); g.beginPath(); g.moveTo(3, 3); g.lineTo(w - 3, h - 3); g.stroke(); });
    // Crane.
    a.box(106, 42, 8, 8, 0, 52, { top: '#e0b43c', front: '#c0962a' });
    a.box(44, 43, 84, 6, 52, 5, { top: '#e8bd45', front: '#b88e25' }, (g, w, h) => { g.strokeStyle = 'rgba(0,0,0,.4)'; g.beginPath(); for (let x = 0; x < w; x += 8) { g.moveTo(x, 0); g.lineTo(x + 4, h); g.lineTo(x + 8, 0); } g.stroke(); });
    a.draw((g) => { g.strokeStyle = '#222'; g.lineWidth = 1; g.beginPath(); g.moveTo(52, -6); g.lineTo(52, 12); g.stroke(); g.fillStyle = '#333'; g.fillRect(49, 12, 6, 4); });
    return a.done();
  },
  power(c) {
    const a = new Art(2, 2, 52); a.slab();
    a.pipe([[40, 74], [58, 74], [58, 60]], 6, 5, '#9a9c93');
    a.cyl(67, 32, 17, 0, 40, { top: '#c9c6ba', front: '#aeaa9c', band: c.main }, (g, r) => { g.fillStyle = '#24231f'; disc(g, 0, 0, r - 4); g.fill(); g.fillStyle = 'rgba(255,255,255,.14)'; disc(g, 2, 3, r - 8); g.fill(); });
    a.box(9, 24, 38, 56, 0, 24, WALL, (g, w, h) => {
      g.fillStyle = c.main; g.fillRect(4, 4, w - 8, 9);
      g.fillStyle = '#4a4c47'; for (let i = 0; i < 3; i++) g.fillRect(7, 19 + i * 11, w - 14, 7);
      g.fillStyle = 'rgba(120,220,255,.75)'; for (let i = 0; i < 3; i++) g.fillRect(9, 21 + i * 11, w - 18, 2.5);
    }, windows(4, 7, 8, '#9fe6ff'));
    a.cyl(67, 68, 17, 0, 40, { top: '#c9c6ba', front: '#aeaa9c', band: c.main }, (g, r) => { g.fillStyle = '#24231f'; disc(g, 0, 0, r - 4); g.fill(); g.fillStyle = 'rgba(255,255,255,.14)'; disc(g, 2, 3, r - 8); g.fill(); });
    return a.done();
  },
  refinery(c) {
    const a = new Art(3, 2, 60); a.slab();
    a.hazard(50, 82, 44, 8);
    a.cyl(118, 30, 9, 0, 54, { top: '#86857c', front: '#77766c', band: c.main }, (g, r) => { g.fillStyle = '#1a1814'; disc(g, 0, 0, r - 2.5); g.fill(); });
    a.box(50, 16, 54, 48, 0, 34, IRON, (g, w) => {
      g.fillStyle = c.main; g.fillRect(4, 4, w - 8, 10); g.fillStyle = c.light; g.fillRect(4, 16, w - 8, 2);
      fan(15, 33, 8)(g); fan(38, 33, 8)(g);
    }, (g, w, H) => { g.fillStyle = '#191a17'; g.fillRect(8, 10, w - 16, H - 10); g.fillStyle = '#ffb52e'; g.globalAlpha = 0.5; g.fillRect(12, H - 6, w - 24, 6); g.globalAlpha = 1; });
    a.pipe([[28, 24], [52, 24]], 22, 5, '#a5a699');
    a.cyl(27, 30, 20, 0, 26, { top: '#b9b6a6', front: '#a19e8e', band: c.main }, (g, r) => { g.strokeStyle = 'rgba(0,0,0,.3)'; for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(k * 1.57 + 0.5) * r, Math.sin(k * 1.57 + 0.5) * r); g.stroke(); } g.fillStyle = '#6f6d62'; disc(g, 0, 0, 4); g.fill(); });
    a.cyl(25, 70, 16, 0, 18, { top: '#b9b6a6', front: '#a19e8e', band: '#d6ae35' }, (g) => { g.fillStyle = '#6f6d62'; disc(g, 0, 0, 3.5); g.fill(); });
    a.pipe([[108, 74], [130, 74], [130, 44]], 5, 5, '#a5a699');
    a.box(104, 60, 24, 24, 0, 14, WALL, (g) => fan(12, 12, 7)(g), windows(3, 4, 5));
    return a.done();
  },
  barracks(c) {
    const a = new Art(2, 2, 40); a.slab('#968f78');
    a.box(10, 18, 54, 56, 0, 20, { top: '#77795c', front: '#8c866f' }, (g, w, h) => {
      const l = g.createLinearGradient(0, 0, w, 0);
      l.addColorStop(0, 'rgba(255,255,255,.2)'); l.addColorStop(0.49, 'rgba(255,255,255,.05)'); l.addColorStop(0.51, 'rgba(0,0,0,.18)'); l.addColorStop(1, 'rgba(0,0,0,.36)');
      g.fillStyle = l; g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(0,0,0,.16)'; for (let y = 5; y < h; y += 5) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      g.fillStyle = c.main; g.fillRect(0, h / 2 - 7, w, 14); g.fillStyle = c.light; g.fillRect(0, h / 2 - 8.5, w, 1.5); g.fillRect(0, h / 2 + 7, w, 1.5);
    }, (g, w, H) => { g.fillStyle = '#22211c'; g.fillRect(w / 2 - 8, 5, 16, H - 5); g.fillStyle = '#ffd98a'; g.fillRect(6, 7, 7, 5); g.fillRect(w - 13, 7, 7, 5); });
    // Sandbags and a flag.
    a.draw((g) => { for (let i = 0; i < 6; i++) { g.fillStyle = i % 2 ? '#b09c6b' : '#a08c5e'; g.beginPath(); g.ellipse(72 + (i % 3) * 7, 76 - Math.floor(i / 3) * 4, 4.6, 3, 0, 0, TAU); g.fill(); g.strokeStyle = 'rgba(0,0,0,.3)'; g.lineWidth = 0.7; g.stroke(); } });
    a.box(77, 24, 2.5, 2.5, 0, 42, { top: '#dddddd', front: '#bbbbbb' });
    a.draw((g) => { g.fillStyle = c.main; poly(g, [[79.5, -17], [95, -13], [79.5, -7]]); g.fill(); g.fillStyle = 'rgba(255,255,255,.25)'; poly(g, [[79.5, -17], [95, -13], [79.5, -13]]); g.fill(); });
    return a.done();
  },
  factory(c) {
    const a = new Art(3, 3, 48); a.slab();
    a.hazard(36, 126, 72, 7);
    a.cyl(124, 20, 7, 0, 46, { top: '#86857c', front: '#77766c' }, (g, r) => { g.fillStyle = '#1a1814'; disc(g, 0, 0, r - 2); g.fill(); });
    a.box(10, 22, 108, 92, 0, 36, { top: '#858880', front: '#74776f' }, (g, w, h) => {
      // Saw-tooth roof with skylights.
      for (let i = 0; i < 4; i++) {
        const y = 20 + i * 18, l = g.createLinearGradient(0, y, 0, y + 17);
        l.addColorStop(0, '#a5a89f'); l.addColorStop(0.62, '#7b7e76'); l.addColorStop(0.63, '#31505f'); l.addColorStop(1, '#5f93a8');
        g.fillStyle = l; g.fillRect(5, y, w - 10, 16);
      }
      g.fillStyle = c.main; g.fillRect(4, 4, w - 8, 12); g.fillStyle = c.light; g.fillRect(4, 17, w - 8, 1.5);
    }, (g, w, H) => {
      g.fillStyle = c.main; g.fillRect(0, 0, w, 4);
      g.fillStyle = '#1c1d1a'; g.fillRect(24, 7, w - 48, H - 7);
      g.strokeStyle = 'rgba(255,255,255,.13)'; for (let y = 11; y < H; y += 4) { g.beginPath(); g.moveTo(24, y); g.lineTo(w - 24, y); g.stroke(); }
    });
    a.box(120, 62, 18, 46, 0, 20, WALL, (g) => { fan(9, 12, 6)(g); fan(9, 32, 6)(g); }, windows(2, 6, 6));
    return a.done();
  },
  radar(c) {
    const a = new Art(2, 2, 62); a.slab();
    a.box(10, 30, 50, 48, 0, 20, WALL, (g, w, h) => { g.fillStyle = c.main; g.fillRect(4, 4, w - 8, 8); g.fillStyle = '#565953'; g.fillRect(6, 18, 14, 10); g.fillRect(6, 32, 14, 10); fan(36, h - 12, 7)(g); }, windows(5, 6, 6, '#8fffb4'));
    a.box(66, 54, 20, 24, 0, 13, IRON, (g, w) => { g.fillStyle = c.light; g.fillRect(3, 3, w - 6, 3); });
    a.cyl(46, 44, 7, 20, 18, { top: '#c8c6bb', front: '#a8a598' });
    return a.done();
  },
  turret(c) {
    const a = new Art(1, 1, 30); a.slab();
    a.cyl(24, 27, 17, 0, 9, { top: '#a29e8f', front: '#85816f', band: c.main }, (g, r) => { g.strokeStyle = 'rgba(0,0,0,.3)'; g.lineWidth = 1; disc(g, 0, 0, r - 4); g.stroke(); });
    return a.done();
  },
};

const turretGun = (c) => [
  part(9, 20, c.main, c.main, (g) => poly(g, [[-13, -8], [-5, -11], [8, -8], [12, -4], [12, 4], [8, 8], [-5, 11], [-13, 8]]), (g) => { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(-12, -6, 5, 12); g.fillStyle = c.light; g.fillRect(-3, -9, 2, 18); }),
  part(13, 16.5, GUN, '#868a87', (g) => g.beginPath() || g.rect(10, -2, 21, 4)),
  part(12.5, 17, GUN, '#6a6e6b', (g) => g.beginPath() || g.rect(29, -3, 5, 6)),
];

const dish = (c) => [
  part(38, 42, STEEL, '#9a9c93', (g) => disc(g, 0, 0, 5)),
  ...Array.from({ length: 27 }, (_, i) => {
    const k = (i - 13) / 13, w = Math.sqrt(Math.max(0.02, 1 - k * k)) * 21, x = k * k * 5 - k * 4;
    return part(41 + i, 41.5 + i, '#c9c6b8', '#dedbcf', (g) => { g.beginPath(); g.moveTo(x + w * 0.22, -w); g.quadraticCurveTo(x - w * 0.34, 0, x + w * 0.22, w); g.lineTo(x + w * 0.22 - 3, w * 0.98); g.quadraticCurveTo(x - w * 0.34 - 4, 0, x + w * 0.22 - 3, -w * 0.98); g.closePath(); });
  }),
  part(53, 55, c.main, c.main, (g) => g.beginPath() || g.rect(-3, -1, 17, 2)),
  part(52, 56, c.main, c.light, (g) => disc(g, 14, 0, 2.6)),
];

/* ---------- Nature and effects ---------- */

function bakeTrees() {
  const r = rng(21), list = [];
  for (let v = 0; v < 5; v++) {
    const c = make(84 * SCALE, 96 * SCALE), g = c.getContext('2d');
    g.scale(SCALE, SCALE); g.translate(36, 70);
    g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(13, 6, 23, 11, 0.35, 0, TAU); g.fill();
    g.fillStyle = '#4e3a24'; g.fillRect(-2.5, -16, 5, 18);
    if (v < 3) {
      const hue = [88, 100, 74][v], blobs = [];
      for (let i = 0; i < 26; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 15; blobs.push([Math.cos(a) * d, -28 + Math.sin(a) * d * 0.95, 6 + r() * 5]); }
      blobs.sort((p, q) => p[1] - p[0] * 0.3 < q[1] - q[0] * 0.3 ? 1 : -1);
      for (const [x, y, s] of blobs) {
        const k = clamp((-x - (y + 28)) / 34 + 0.5, 0, 1);
        g.fillStyle = `hsl(${hue + k * -10},${34 + k * 10}%,${15 + k * 19}%)`; disc(g, x, y, s); g.fill();
      }
      for (let i = 0; i < 46; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 17, x = Math.cos(a) * d - 2, y = -30 + Math.sin(a) * d; const k = clamp((-x - (y + 28)) / 34 + 0.5, 0, 1); g.fillStyle = `hsla(${hue - 14},45%,${24 + k * 26}%,.7)`; disc(g, x, y, 1 + r() * 1.6); g.fill(); }
    } else {
      const hue = v === 3 ? 128 : 112;
      for (let i = 0; i < 6; i++) {
        const y = -8 - i * 8, w = 18 - i * 2.8;
        g.fillStyle = `hsl(${hue},26%,${12 + i * 2.2}%)`; poly(g, [[-w, y], [0, y - 15], [w, y], [w * 0.4, y + 3.5], [0, y + 1.5], [-w * 0.4, y + 3.5]]); g.fill();
        g.fillStyle = `hsl(${hue - 8},30%,${20 + i * 2.6}%)`; poly(g, [[-w, y], [0, y - 15], [-w * 0.15, y + 2]]); g.fill();
      }
    }
    list.push(c);
  }
  return list;
}

function bakeCrystals() {
  const r = rng(77), list = [];
  for (let v = 0; v < 4; v++) {
    for (let level = 0; level < 4; level++) {
      const c = make(64 * SCALE, 64 * SCALE), g = c.getContext('2d');
      g.scale(SCALE, SCALE); g.translate(8, 12);
      const shards = [];
      for (let k = 0; k <= level; k++) { // Each level adds a cluster with one big crystal.
        const x = 10 + r() * 28, y = 18 + r() * 22;
        shards.push([x, y, 15 + r() * 7, (r() - 0.5) * 0.5]);
        for (let i = 0; i < 4; i++) shards.push([x + (r() - 0.5) * 20, y + (r() - 0.3) * 11, 6 + r() * 7, (r() - 0.5) * 1.1]);
      }
      shards.sort((a, b) => a[1] - b[1]);
      const glow = g.createRadialGradient(24, 26, 2, 24, 26, 28);
      glow.addColorStop(0, `rgba(255,170,40,${0.1 + level * 0.06})`); glow.addColorStop(1, 'rgba(255,170,40,0)');
      g.fillStyle = glow; g.fillRect(-8, -12, 64, 64);
      for (const [x, y, h, lean] of shards) {
        const w = h * 0.3 + 1, tx = x + lean * h * 0.6, ty = y - h;
        g.fillStyle = 'rgba(0,0,0,.28)'; poly(g, [[x - w, y], [x + h * 0.75, y + h * 0.35], [x + w, y + 1]]); g.fill();
        g.fillStyle = '#ffc747'; poly(g, [[x - w, y - h * 0.2], [tx, ty], [x, y + 1.5]]); g.fill();
        g.fillStyle = '#c06d12'; poly(g, [[x + w, y - h * 0.2], [tx, ty], [x, y + 1.5]]); g.fill();
        g.fillStyle = 'rgba(255,246,200,.85)'; poly(g, [[x - w, y - h * 0.2], [tx, ty], [x - w * 0.45, y - h * 0.1]]); g.fill();
      }
      list.push(c);
    }
  }
  return list;
}

function radial(size, stops) {
  const c = make(size, size), g = c.getContext('2d'), l = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [p, col] of stops) l.addColorStop(p, col);
  g.fillStyle = l; g.fillRect(0, 0, size, size);
  return c;
}
function puff(size, seed, rgb) {
  const c = make(size, size), g = c.getContext('2d'), r = rng(seed);
  for (let i = 0; i < 16; i++) {
    const a = r() * TAU, d = r() * size * 0.24, s = size * (0.1 + r() * 0.16), x = size / 2 + Math.cos(a) * d, y = size / 2 + Math.sin(a) * d;
    const k = 1 - (x + y) / size * 0.45, l = g.createRadialGradient(x, y, 0, x, y, s), col = rgb.map((v) => Math.round(v * (0.75 + k * 0.5)));
    l.addColorStop(0, `rgba(${col},.42)`); l.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = l; g.fillRect(0, 0, size, size);
  }
  return c;
}

/* ---------- Everything together ---------- */

export async function bakeSprites(progress) {
  const S = { body: [{}, {}], turret: [{}, {}], full: [], men: [{}, {}], buildings: [{}, {}], gun: [], dish: [] };
  const jobs = [];
  for (const team of [0, 1]) {
    const c = TEAMS[team];
    for (const key of Object.keys(VEHICLES)) jobs.push(() => {
      const v = VEHICLES[key](c);
      S.body[team][key] = bakeStack(v.body, v.cell, 32);
      if (v.turret) S.turret[team][key] = bakeStack(v.turret, v.cell, 32);
      if (key === 'harvester') S.full[team] = bakeStack(VEHICLES.harvester(c, true).body, v.cell, 32);
    });
    for (const key of ['rifle', 'rocket']) jobs.push(() => { S.men[team][key] = [0, 1, 0, -1].map((st) => bakeStack(soldier(c, key === 'rocket', st), 40, 16)); });
    jobs.push(() => {
      for (const key of Object.keys(PLANS)) S.buildings[team][key] = PLANS[key](c);
      S.gun[team] = bakeStack(turretGun(c), 92, 32);
      S.dish[team] = bakeStack(dish(c), 150, 32);
    });
  }
  jobs.push(() => {
    S.trees = bakeTrees(); S.crystals = bakeCrystals();
    S.smoke = [1, 2, 3].map((i) => puff(96, i, [92, 88, 84])); S.dust = puff(96, 9, [178, 158, 120]); S.white = puff(96, 5, [225, 225, 222]);
    S.fire = radial(96, [[0, 'rgba(255,250,215,1)'], [0.25, 'rgba(255,205,90,.95)'], [0.55, 'rgba(255,110,25,.55)'], [1, 'rgba(180,30,0,0)']]);
    S.glow = radial(128, [[0, 'rgba(255,225,150,.9)'], [0.4, 'rgba(255,160,60,.35)'], [1, 'rgba(255,120,30,0)']]);
    S.scorch = [1, 2, 3].map((i) => puff(96, i + 30, [22, 18, 14]));
  });
  for (let i = 0; i < jobs.length; i++) {
    jobs[i]();
    progress((i + 1) / jobs.length);
    await new Promise((r) => setTimeout(r));
  }
  return S;
}

/** A picture of a unit or building for the sidebar. */
export function icon(S, key, team = 0) {
  const W = 132, H = 96, c = make(W, H), g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#5d6a5a'); bg.addColorStop(0.6, '#4a5140'); bg.addColorStop(1, '#33382c');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const u = UNITS[key], a = 0.62;
  if (u && u.cat === 'infantry') {
    for (const [x, y] of [[40, 50], [92, 50], [66, 66]]) drawStack(g, S.men[team][key][0], a, x, y, 2.1);
  } else if (u) {
    const z = key === 'heavy' ? 1.35 : key === 'buggy' ? 1.9 : 1.5, body = key === 'harvester' ? S.full[team] : S.body[team][key];
    drawStack(g, body, a, W / 2 - 4, H / 2 + 12, z);
    if (S.turret[team][key]) drawStack(g, S.turret[team][key], a, W / 2 - 4, H / 2 + 12, z);
  } else {
    const d = BUILDINGS[key], s = S.buildings[team][key], z = key === 'turret' ? 1.35 : Math.min(92 / (d.h * PX + s.top * 0.55), 120 / (d.w * PX));
    const x = W / 2 - d.w * PX * z / 2, y = H - 4 - d.h * PX * z - (key === 'turret' ? 6 : 0);
    g.drawImage(s.canvas, x - s.left * z, y - s.top * z, s.w * z, s.h * z);
    if (key === 'turret') drawStack(g, S.gun[team], a, x + 24 * z, y + 27 * z, z);
    if (key === 'radar') drawStack(g, S.dish[team], a, x + 46 * z, y + 44 * z, z);
  }
  return c;
}
