import { clamp, makeNoise, rng, smoothstep } from './util.js';

export const N = 64;
export const T = { GROUND: 0, WATER: 1, ROCK: 2, FORD: 3, TREE: 4 };
const SQ = Math.SQRT1_2;

// The level: the player's half (lower left). The other half is the same, rotated by 180 degrees.
const START = [10, 53];
const ROCKS = [
  [0.5, 36.5, 2.4], [3.5, 37.5, 2.2], [6.5, 38, 2], [9, 39, 1.7],
  [18.5, 38, 1.6], [20.5, 39.5, 2.2], [22.5, 42, 2.1], [23.5, 44.5, 1.6],
  [24, 55, 1.6], [25, 57.5, 2.2], [26, 60.5, 2.3], [26.5, 63.5, 2],
  [12, 25, 1.9], [10, 23, 1.5], [14, 27.5, 1.3], [37, 53, 2], [40, 55, 2.1], [43, 56, 1.4], [25, 32, 1.4], [33, 42, 1.5],
];
const ORE = [[19, 59, 2.7], [5, 43.5, 2.5], [31, 51, 3.1], [17, 32, 2.8], [27.5, 38.5, 2.1]];
const ROADS = [
  [[10, 53], [14, 44], [14, 37], [24, 36], [32, 32]],
  [[10, 53], [20, 50], [26, 49], [38, 46], [47.1, 49.4]],
  [[14, 37], [9, 30], [14.6, 16.9]],
];
const FORDS = [-23, 0, 23];

const mirrored = (list) => list.flatMap(([x, y, r]) => [[x, y, r], [N - x, N - y, r]]);

/** Distance to the river bank: negative in the water. Also returns the position along the river. */
function river(x, y) {
  const cx = x - N / 2, cy = y - N / 2;
  const s = (cx - cy) * SQ, t = (cx + cy) * SQ;
  return [Math.abs(s - 3.2 * Math.sin(t * 0.16)) - 1.9 - 0.45 * Math.cos(t * 0.45), t];
}

const rocks = mirrored(ROCKS);
function rockField(x, y) {
  let v = 0;
  for (const [rx, ry, r] of rocks) {
    const d2 = ((x - rx) ** 2 + (y - ry) ** 2) / (r * r);
    if (d2 < 4) { const k = 1 - d2 / 4; v += k * k * 1.8; }
  }
  return v; // about 1 at the radius of a single blob
}

function segDist(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
}
function roadDist(x, y) {
  let d = 99;
  for (const road of ROADS) {
    for (let i = 1; i < road.length; i++) {
      d = Math.min(d, segDist(x, y, road[i - 1], road[i]), segDist(N - x, N - y, road[i - 1], road[i]));
    }
  }
  return d;
}

export class GameMap {
  constructor(seed = 7) {
    const r = rng(seed);
    const noise = makeNoise(seed + 1);
    this.seed = seed;
    this.type = new Uint8Array(N * N);
    this.ore = new Float32Array(N * N);
    this.oreMax = new Float32Array(N * N);
    this.variant = new Uint8Array(N * N);
    this.trees = [];
    this.starts = [{ x: START[0], y: START[1] }, { x: N - START[0], y: N - START[1] }];
    const ore = mirrored(ORE);

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x, cx = x + 0.5, cy = y + 0.5;
        this.variant[i] = Math.floor(r() * 4);
        const [bank, t] = river(cx, cy);
        if (bank < 0.15) this.type[i] = FORDS.some((f) => Math.abs(t - f) < 3) ? T.FORD : T.WATER;
        else if (rockField(cx, cy) > 0.95) this.type[i] = T.ROCK;
      }
    }
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x, cx = x + 0.5, cy = y + 0.5;
        if (this.type[i] !== T.GROUND) continue;
        for (const [ox, oy, or] of ore) {
          const d = Math.hypot(cx - ox, cy - oy) + noise(cx * 0.9, cy * 0.9) * 0.6;
          if (d < or) this.ore[i] = this.oreMax[i] = Math.round(260 + 340 * (1 - d / or));
        }
      }
    }
    // Trees on one half, mirrored to the other.
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (x >= y) continue;
        const i = y * N + x, cx = x + 0.5, cy = y + 0.5;
        const m = N * N - 1 - i;
        if (this.type[i] !== T.GROUND || this.type[m] !== T.GROUND) continue;
        if (Math.hypot(cx - START[0], cy - START[1]) < 11.5) continue;
        if (river(cx, cy)[0] < 0.9 || roadDist(cx, cy) < 2.1) continue;
        if (ore.some(([ox, oy, or]) => Math.hypot(cx - ox, cy - oy) < or + 1.3)) continue;
        const edge = Math.min(x, N - 1 - y) < 1 ? 0.25 : 0;
        if (noise.fbm(cx * 0.19, cy * 0.19, 2) + edge + r() * 0.16 < 0.2) continue;
        for (const j of [i, m]) {
          this.type[j] = T.TREE;
          const tx = j % N, ty = Math.floor(j / N);
          const count = r() < 0.45 ? 2 : 1;
          for (let k = 0; k < count; k++) {
            this.trees.push({ x: tx + 0.3 + r() * 0.4, y: ty + 0.45 + k * 0.3 + r() * 0.2, v: Math.floor(r() * 5), s: 0.8 + r() * 0.45 });
          }
        }
      }
    }
  }

  solid(x, y) {
    if (x < 0 || y < 0 || x >= N || y >= N) return true;
    const t = this.type[y * N + x];
    return t === T.WATER || t === T.ROCK || t === T.TREE;
  }
}

export const WATER_LEVEL = -0.1;
const PER_TILE = 4; // height samples per tile

/** How far a point is from the river bank and how rocky it is, both with an irregular edge. */
function shape(noise, x, y) {
  const wob = noise(x * 1.1, y * 1.1) * 0.32 + noise(x * 2.7, y * 2.7) * 0.14;
  const [b, t] = river(x, y);
  return { wob, bank: b + wob, rf: smoothstep(0.62, 1.25, rockField(x, y) + wob * 0.9), ford: Math.min(...FORDS.map((f) => Math.abs(t - f))) };
}

/** The relief of the level, only for the eye: soft hills, a river bed and raised rock. In tiles. */
export function makeRelief(map) {
  const noise = makeNoise(map.seed + 5), hills = makeNoise(map.seed + 21), W = N * PER_TILE + 1;
  const h = new Float32Array(W * W);
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const x = i / PER_TILE, y = j / PER_TILE, s = shape(noise, x, y);
      let v = hills.fbm(x * 0.1, y * 0.1, 3) * 1.15;
      for (const p of map.starts) v *= 0.12 + 0.88 * smoothstep(5, 13, Math.hypot(x - p.x, y - p.y));
      v *= smoothstep(0.2, 3, s.bank);
      v += noise(x * 1.7, y * 1.7) * 0.02 - smoothstep(0.55, -0.9, s.bank) * (0.17 + 0.6 * smoothstep(2.2, 4.2, s.ford));
      if (s.bank > 0.5) v = Math.max(v, WATER_LEVEL + 0.05); // no puddles beside the river
      h[j * W + i] = v + s.rf * (0.3 + noise(x * 0.9, y * 0.9) * 0.25);
    }
  }
  const at = (x, y) => {
    const fx = clamp(x, 0, N - 0.001) * PER_TILE, fy = clamp(y, 0, N - 0.001) * PER_TILE, i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, k = j * W + i;
    return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + W] * (1 - u) + h[k + W + 1] * u) * v;
  };
  return { h, W, step: 1 / PER_TILE, at };
}

/**
 * Paints the ground into square canvases. Colour and fine relief are computed per pixel at a third of
 * the resolution, then grain and small details are drawn on top at full resolution.
 */
export async function paintTerrain(map, res, progress) {
  const noise = makeNoise(map.seed + 5);
  const low = Math.round(res / 3);
  const S = N * low;
  const height = new Float32Array(S * S);
  const rock = new Float32Array(S * S);
  const bankF = new Float32Array(S * S);
  const crack = new Float32Array(S * S);
  const facet = boulders(map.seed);
  const pause = () => new Promise((r) => setTimeout(r));

  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const i = py * S + px, x = (px + 0.5) / low, y = (py + 0.5) / low;
      let { wob, bank, rf, ford } = shape(noise, x, y);
      // In a ford the water is so shallow that the gravel shows.
      if (bank < 0) bank *= lerpFord(ford);
      const rough = noise.fbm(x * 2.1, y * 2.1, 3);
      rock[i] = rf;
      bankF[i] = bank;
      height[i] = rough * 0.16 + Math.min(0, bank) * 0.25;
      if (rf > 0) {
        const f = facet(x + wob * 0.25, y + wob * 0.25);
        height[i] += rf * (0.7 + f.h + rough * 0.25);
        crack[i] = f.edge;
      }
    }
    if (py % 96 === 0) { progress(0.5 * py / S); await pause(); }
  }

  const base = document.createElement('canvas');
  base.width = base.height = S;
  const bctx = base.getContext('2d');
  const img = bctx.createImageData(S, S);
  const D = img.data;
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const i = py * S + px, x = (px + 0.5) / low, y = (py + 0.5) / low;
      const big = noise.fbm(x * 0.11, y * 0.11, 3), mid = noise.fbm(x * 0.55 + 9, y * 0.55, 3);
      // Grass, drier on the large scale.
      const dry = clamp(0.5 + big * 1.3 + mid * 0.35, 0, 1);
      let r = 74 + dry * 42, g = 97 + dry * 22, b = 46 + dry * 20;
      // Bare earth on roads, in the bases and around crystals.
      const rd = roadDist(x, y) + mid * 1.5;
      let dirt = smoothstep(1.6, 0.4, rd) * 0.9;
      for (const s of map.starts) dirt = Math.max(dirt, smoothstep(9, 3, Math.hypot(x - s.x, y - s.y) + mid * 5) * 0.85);
      dirt = Math.max(dirt, smoothstep(0.16, 0.42, mid * 0.8 + big * 0.5) * 0.75);
      const dv = mid * 20;
      r += (139 + dv - r) * dirt; g += (118 + dv - g) * dirt; b += (82 + dv - b) * dirt;
      // Shore and water.
      const bank = bankF[i];
      if (bank < 1) {
        const sand = smoothstep(1, 0.25, bank) * 0.9;
        r += (164 + dv - r) * sand; g += (146 + dv - g) * sand; b += (104 + dv - b) * sand;
        if (bank < 0.12) {
          const wet = smoothstep(0.12, -0.15, bank), deep = smoothstep(-0.1, -1.5, bank);
          const wr = 104 - deep * 50, wg = 98 - deep * 40, wb = 72 - deep * 22; // the river bed, water is drawn on top
          const k = wet * (0.55 + deep * 0.45);
          r += (wr - r) * k; g += (wg - g) * k; b += (wb - b) * k;
        }
      }
      const rf = rock[i];
      if (rf > 0) {
        const strata = noise(x * 1.2, y * 6) * 6 + mid * 20 - smoothstep(0.1, 0, crack[i]) * 34;
        r += (132 + strata - r) * rf; g += (121 + strata - g) * rf; b += (104 + strata - b) * rf;
      }
      // Only the fine relief: hills and rocks get their light from the 3D scene.
      const a = height[Math.max(0, py - 1) * S + Math.max(0, px - 1)];
      const c = height[Math.min(S - 1, py + 1) * S + Math.min(S - 1, px + 1)];
      const light = 1 + clamp((c - a) * 0.9, -0.28, 0.24);
      const o = i * 4;
      D[o] = r * light; D[o + 1] = g * light; D[o + 2] = b * light; D[o + 3] = 255;
    }
    if (py % 96 === 0) { progress(0.5 + 0.35 * py / S); await pause(); }
  }
  bctx.putImageData(img, 0, 0);

  const grain = grainPattern(map.seed);
  const r = rng(map.seed + 11);
  const PER = 16; // tiles per chunk
  const chunks = [];
  for (let cy = 0; cy < N / PER; cy++) {
    for (let cx = 0; cx < N / PER; cx++) {
      const c = document.createElement('canvas');
      c.width = c.height = PER * res;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      // One extra source pixel around the chunk keeps the seams invisible.
      g.drawImage(base, cx * PER * low, cy * PER * low, PER * low, PER * low, 0, 0, c.width, c.height);
      g.globalCompositeOperation = 'overlay';
      g.fillStyle = g.createPattern(grain, 'repeat');
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = 'source-over';
      g.save();
      g.scale(res, res);
      g.translate(-cx * PER, -cy * PER);
      for (let y = cy * PER; y < (cy + 1) * PER; y++) {
        for (let x = cx * PER; x < (cx + 1) * PER; x++) details(g, map, x, y, r);
      }
      g.restore();
      chunks.push({ x: cx * PER, y: cy * PER, size: PER, canvas: c, ctx: g });
      progress(0.85 + 0.15 * chunks.length / 16);
      await pause();
    }
  }
  return { chunks, res, thumb: thumbnail(base) };
}

/** Broken rock: every cell is a boulder with its own height and a tilted top. */
function boulders(seed) {
  const r = rng(seed + 31), t = new Float32Array(4096 * 5);
  for (let i = 0; i < t.length; i++) t[i] = r();
  const SIZE = 1.15, out = { h: 0, edge: 0 };
  return (x, y) => {
    x /= SIZE; y /= SIZE;
    const cx = Math.floor(x), cy = Math.floor(y);
    let d1 = 9, d2 = 9, k1 = 0, ox = 0, oy = 0;
    for (let j = cy - 1; j <= cy + 1; j++) {
      for (let i = cx - 1; i <= cx + 1; i++) {
        const k = ((i & 63) + (j & 63) * 64) * 5, dx = x - i - t[k], dy = y - j - t[k + 1], d = Math.hypot(dx, dy);
        if (d < d1) { d2 = d1; d1 = d; k1 = k; ox = dx; oy = dy; } else if (d < d2) d2 = d;
      }
    }
    out.edge = d2 - d1;
    out.h = t[k1 + 2] * 0.8 + ox * (t[k1 + 3] - 0.5) * 1.5 + oy * (t[k1 + 4] - 0.5) * 1.5 - smoothstep(0.16, 0, out.edge) * 0.22;
    return out;
  };
}

const lerpFord = (d) => 0.1 + 0.9 * smoothstep(2.2, 4.2, d);

function thumbnail(base) {
  const c = document.createElement('canvas');
  c.width = c.height = 192;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(base, 0, 0, 192, 192);
  return c;
}

function grainPattern(seed) {
  const r = rng(seed + 3);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const img = g.createImageData(256, 256);
  for (let i = 0; i < 65536; i++) {
    const v = 128 + (r() + r() - 1) * 62;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 150;
  }
  g.putImageData(img, 0, 0);
  return c;
}

function details(g, map, x, y, r) {
  const t = map.type[y * N + x];
  if (t === T.WATER || t === T.ROCK) return;
  if (t === T.FORD) {
    for (let k = 0; k < 7; k++) pebble(g, x + r(), y + r(), 0.03 + r() * 0.05, r);
    return;
  }
  const n = Math.floor(r() * 5);
  for (let k = 0; k < n; k++) {
    const px = x + r(), py = y + r(), s = 0.05 + r() * 0.07;
    g.strokeStyle = r() < 0.5 ? 'rgba(52,74,30,.55)' : 'rgba(146,160,82,.5)';
    g.lineWidth = 0.016;
    g.beginPath();
    for (let b = -1; b <= 1; b++) { g.moveTo(px + b * 0.015, py); g.lineTo(px + b * s * 0.55, py - s); }
    g.stroke();
  }
  if (r() < 0.16) pebble(g, x + r(), y + r(), 0.03 + r() * 0.06, r);
}

function pebble(g, x, y, s, r) {
  g.fillStyle = 'rgba(0,0,0,.28)';
  g.beginPath(); g.ellipse(x + s * 0.35, y + s * 0.3, s, s * 0.75, 0, 0, 7); g.fill();
  const v = 120 + r() * 50;
  g.fillStyle = `rgb(${v},${v - 8},${v - 24})`;
  g.beginPath(); g.ellipse(x, y, s, s * 0.75, 0, 0, 7); g.fill();
  g.fillStyle = 'rgba(255,255,255,.22)';
  g.beginPath(); g.ellipse(x - s * 0.25, y - s * 0.22, s * 0.5, s * 0.3, 0, 0, 7); g.fill();
}
