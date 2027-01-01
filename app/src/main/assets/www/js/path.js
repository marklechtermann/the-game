import { N } from './map.js';

// A* on the tile grid. The working arrays are reused between searches.
const G = new Float32Array(N * N);
const F = new Float32Array(N * N);
const FROM = new Int32Array(N * N);
const SEEN = new Uint32Array(N * N);
const DONE = new Uint32Array(N * N);
const HEAP = new Int32Array(N * N * 8);
let run = 0;
let size = 0;

function push(i) {
  let k = size++;
  while (k > 0) {
    const p = (k - 1) >> 1;
    if (F[HEAP[p]] <= F[i]) break;
    HEAP[k] = HEAP[p]; k = p;
  }
  HEAP[k] = i;
}
function pop() {
  const top = HEAP[0], last = HEAP[--size];
  let k = 0;
  for (;;) {
    let c = k * 2 + 1;
    if (c >= size) break;
    if (c + 1 < size && F[HEAP[c + 1]] < F[HEAP[c]]) c++;
    if (F[HEAP[c]] >= F[last]) break;
    HEAP[k] = HEAP[c]; k = c;
  }
  HEAP[k] = last;
  return top;
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

/**
 * Finds a way from (sx, sy) to within goalR of (tx, ty). `blocked` marks solid tiles, `extra` adds
 * cost (standing units). Returns points to visit, or null when there is no way.
 */
export function findPath(blocked, extra, sx, sy, tx, ty, goalR, radius) {
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const start = y0 * N + x0;
  const goal = Math.max(goalR, 0.72);
  run++; size = 0;
  G[start] = 0; F[start] = Math.hypot(sx - tx, sy - ty); FROM[start] = -1; SEEN[start] = run;
  push(start);
  let end = -1;
  while (size > 0) {
    const i = pop();
    if (DONE[i] === run) continue;
    DONE[i] = run;
    const x = i % N, y = (i / N) | 0;
    if (Math.hypot(x + 0.5 - tx, y + 0.5 - ty) <= goal) { end = i; break; }
    for (let d = 0; d < 8; d++) {
      const nx = x + DX[d], ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
      const j = ny * N + nx;
      if (blocked[j] || DONE[j] === run) continue;
      if (d > 3 && (blocked[y * N + nx] || blocked[ny * N + x])) continue;
      const g = G[i] + (d > 3 ? 1.414 : 1) + extra[j];
      if (SEEN[j] === run && g >= G[j]) continue;
      SEEN[j] = run; G[j] = g; FROM[j] = i;
      F[j] = g + Math.hypot(nx + 0.5 - tx, ny + 0.5 - ty);
      push(j);
    }
  }
  if (end < 0) return null;
  const cells = [];
  for (let i = end; i !== -1; i = FROM[i]) cells.push([(i % N) + 0.5, ((i / N) | 0) + 0.5]);
  cells.reverse();
  if (goalR < 0.72) cells.push([tx, ty]);
  // Straighten: skip points while the direct line is free.
  const out = [];
  let from = [sx, sy], k = 1;
  while (k < cells.length) {
    let far = k;
    while (far + 1 < cells.length && far - k < 14 && lineClear(blocked, from[0], from[1], cells[far + 1][0], cells[far + 1][1], radius)) far++;
    out.push(cells[far]);
    from = cells[far];
    k = far + 1;
  }
  if (!out.length) out.push(cells[cells.length - 1]);
  return out;
}

export function lineClear(blocked, x0, y0, x1, y1, r) {
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
  if (len < 0.01) return true;
  const nx = -dy / len * r, ny = dx / len * r;
  const steps = Math.ceil(len / 0.25);
  for (let s = 0; s <= steps; s++) {
    const x = x0 + dx * s / steps, y = y0 + dy * s / steps;
    if (hit(blocked, x + nx, y + ny) || hit(blocked, x - nx, y - ny)) return false;
  }
  return true;
}
function hit(blocked, x, y) {
  if (x < 0 || y < 0 || x >= N || y >= N) return true;
  return blocked[(y | 0) * N + (x | 0)] !== 0;
}
