export const TAU = Math.PI * 2;
export const PX = 48; // screen pixels per tile at zoom 1
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

/** Shortest signed turn from angle a to angle b. */
export function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function turnTowards(a, b, max) {
  const d = angleDiff(a, b);
  return Math.abs(d) <= max ? b : a + Math.sign(d) * max;
}

/** Small seeded random generator (mulberry32), so the level is the same on every device. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value noise in [-1, 1]. */
export function makeNoise(seed) {
  const r = rng(seed);
  const g = new Float32Array(65536);
  for (let i = 0; i < g.length; i++) g[i] = r() * 2 - 1;
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = xi & 255, x1 = (xi + 1) & 255, y0 = (yi & 255) << 8, y1 = ((yi + 1) & 255) << 8;
    const a = g[y0 | x0], b = g[y0 | x1], c = g[y1 | x0], d = g[y1 | x1];
    return a + (b - a) * fx + (c - a + (a - b - c + d) * fx) * fy;
  };
  noise.fbm = (x, y, oct) => {
    let v = 0, amp = 0.5;
    for (let i = 0; i < oct; i++) {
      v += noise(x, y) * amp;
      x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; amp *= 0.5;
    }
    return v;
  };
  return noise;
}
