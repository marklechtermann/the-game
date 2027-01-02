import * as THREE from './vendor/three.module.min.js';
import { TAU, clamp, lerp, rng } from './util.js';
import { FOG_GLSL, shared } from './shade.js';
import { WATER_LEVEL } from './map.js';

const R = Math.random;
const CELL = { smoke0: 0, smoke1: 1, smoke2: 2, dust: 3, white: 4, fire: 5, glow: 6, ring: 7, scorch0: 8, scorch1: 9, scorch2: 10, streak: 11, ball: 12, ping: 13 };
const BILLBOARD = 0, STREAK = 1, FLAT = 2;

/* ---------- Pictures ---------- */

function atlas() {
  const S = 128, c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = S * 4;
  const at = (i, fn) => { g.save(); g.beginPath(); g.rect((i % 4) * S, (i >> 2) * S, S, S); g.clip(); g.translate((i % 4) * S, (i >> 2) * S); fn(); g.restore(); };
  const radial = (i, stops) => at(i, () => { const l = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2 - 2); for (const [o, col] of stops) l.addColorStop(o, col); g.fillStyle = l; g.fillRect(0, 0, S, S); });
  const puff = (i, seed, rgb, soft = 0.3) => at(i, () => {
    const r = rng(seed);
    for (let k = 0; k < 34; k++) {
      const a = r() * TAU, d = Math.sqrt(r()) * S * 0.27, s = S * (0.07 + r() * 0.14), x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d;
      const lit = 1.15 - (x + y) / S * 0.35 + (r() - 0.5) * 0.25, col = rgb.map((v) => Math.round(clamp(v * lit, 0, 255))), l = g.createRadialGradient(x, y, 0, x, y, s);
      l.addColorStop(0, `rgba(${col},${soft})`); l.addColorStop(0.55, `rgba(${col},${soft * 0.6})`); l.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = l; g.fillRect(0, 0, S, S);
    }
  });
  for (const k of [0, 1, 2]) { puff(CELL.smoke0 + k, k + 1, [74, 70, 66], 0.36); puff(CELL.scorch0 + k, k + 30, [20, 16, 12], 0.34); }
  puff(CELL.dust, 9, [176, 154, 116]); puff(CELL.white, 5, [222, 222, 218]);
  radial(CELL.fire, [[0, 'rgba(255,252,225,1)'], [0.22, 'rgba(255,214,110,.95)'], [0.5, 'rgba(255,120,30,.55)'], [0.8, 'rgba(190,40,0,.15)'], [1, 'rgba(160,20,0,0)']]);
  radial(CELL.glow, [[0, 'rgba(255,225,150,.9)'], [0.4, 'rgba(255,160,60,.3)'], [1, 'rgba(255,120,30,0)']]);
  radial(CELL.ring, [[0, 'rgba(255,255,255,0)'], [0.7, 'rgba(255,255,255,0)'], [0.9, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]);
  radial(CELL.streak, [[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(255,255,255,.7)'], [1, 'rgba(255,255,255,0)']]);
  radial(CELL.ball, [[0, 'rgba(70,64,54,1)'], [0.8, 'rgba(24,22,18,1)'], [0.95, 'rgba(24,22,18,1)'], [1, 'rgba(24,22,18,0)']]);
  at(CELL.ping, () => { for (const [w, col] of [[11, 'rgba(0,0,0,.45)'], [6, '#fff']]) { g.lineWidth = w; g.strokeStyle = col; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 9, 0, TAU); g.stroke(); } });
  const t = new THREE.CanvasTexture(c); t.flipY = false;
  return t;
}

/** Many pictures in one draw call: facing the camera, stretched along a direction, or flat on the ground. */
class Sprites {
  constructor(scene, map, cap, ground) {
    this.cap = cap; this.n = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (k, size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); return a; };
    this.a = attr('iPos', 4); this.b = attr('iDir', 4); this.c = attr('iCol', 4); this.d = attr('iKind', 3);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uFog: shared.uFog, uBias: { value: ground ? 0.25 : 0 } },
      vertexShader: `attribute vec4 iPos, iDir, iCol; attribute vec3 iKind; uniform float uBias; varying vec2 vUv; varying vec4 vCol; varying float vAdd; varying vec2 vG;
        void main() {
          float s = iPos.w, c = cos(iDir.w), n = sin(iDir.w); vec2 q = vec2(position.x * c - position.y * n, position.x * n + position.y * c);
          vec4 v = viewMatrix * vec4(iPos.xyz, 1.0);
          float bias = uBias;
          if (iKind.y > 1.5) v = viewMatrix * vec4(iPos.x + q.x * s, iPos.y, iPos.z + q.y * s, 1.0);
          else if (iKind.y > 0.5) { vec3 d = (viewMatrix * vec4(iDir.xyz, 0.0)).xyz; vec2 e = length(d.xy) > 0.0001 ? normalize(d.xy) : vec2(1.0, 0.0); v.xyz += d * position.x + vec3(-e.y, e.x, 0.0) * position.y * s; }
          else { v.xy += q * s; bias += s * 0.5; }
          gl_Position = projectionMatrix * v;
          vec4 near = projectionMatrix * vec4(v.xy, v.z + bias, 1.0);
          gl_Position.z = near.z / near.w * gl_Position.w;
          vec2 cell = vec2(mod(iKind.x, 4.0), floor(iKind.x / 4.0));
          vUv = (cell + 0.01 + (position.xy * vec2(1.0, -1.0) + 0.5) * 0.98) / 4.0; vCol = iCol; vAdd = iKind.z; vG = iPos.xz;
        }`,
      fragmentShader: `uniform sampler2D uMap; ${FOG_GLSL} varying vec2 vUv; varying vec4 vCol; varying float vAdd; varying vec2 vG;
        void main() { vec4 t = texture2D(uMap, vUv); float a = t.a * vCol.a; if (a < 0.004) discard; float f = sqrt(fogLight(vG)); gl_FragColor = vec4(t.rgb * vCol.rgb * a * f, a * (1.0 - vAdd)); }`,
      depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, transparent: !ground,
    });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = ground ? -1 : 5;
    scene.add(this.mesh);
  }
  push(cell, mode, x, y, z, size, rot, alpha, add = 0, r = 1, g = 1, b = 1, dx = 0, dy = 0, dz = 0) {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.a.setXYZW(i, x, y, z, size); this.b.setXYZW(i, dx, dy, dz, rot); this.c.setXYZW(i, r, g, b, alpha); this.d.setXYZ(i, cell, mode, add);
  }
  end() {
    this.mesh.geometry.instanceCount = this.n; this.mesh.visible = this.n > 0;
    for (const a of [this.a, this.b, this.c, this.d]) a.needsUpdate = true;
    this.n = 0;
  }
}

const tint = new Map();
function rgb(hex) { if (!tint.has(hex)) { const n = parseInt(hex.slice(1), 16); tint.set(hex, [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]); } return tint.get(hex); }

/** Draws what the effects, shots and marks look like. Lives as long as the app. */
export class FxLayer {
  constructor(scene, land) {
    this.land = land;
    const map = atlas();
    this.floor = new Sprites(scene, map, 700, true); this.air = new Sprites(scene, map, 1500, false);
    this.chunks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.6, 0.8), new THREE.MeshLambertMaterial(), 300);
    this.chunks.setColorAt(0, new THREE.Color()); this.chunks.frustumCulled = false; this.chunks.castShadow = true;
    scene.add(this.chunks);
    this.lights = [0, 1].map(() => { const l = new THREE.PointLight(0xffa040, 0, 7, 1.6); scene.add(l); return l; });
  }

  ring(x, y, r, color, alpha = 1) { const [cr, cg, cb] = rgb(color); this.floor.push(CELL.ping, FLAT, x, Math.max(this.land.at(x, y), WATER_LEVEL) + 0.05, y, r * 2, 0, alpha, 0, cr, cg, cb); }

  shot(s, x, y, z) {
    const h = this.land.at(x, y) + z + 0.32, { air } = this, c = Math.cos(s.a), n = Math.sin(s.a);
    if (s.kind === 'arc') { air.push(CELL.ball, BILLBOARD, x, h, y, 0.17, 0, 1); air.push(CELL.glow, BILLBOARD, x, h, y, 0.5, 0, 0.35, 1); return; }
    if (s.kind === 'rocket') {
      air.push(CELL.streak, STREAK, x, h, y, 0.09, 0, 1, 0, 0.9, 0.9, 0.86, c * 0.34, 0, n * 0.34);
      air.push(CELL.fire, BILLBOARD, x - c * 0.2, h, y - n * 0.2, 0.34, 0, 0.9, 1);
    } else for (const o of s.w.twin ? [-0.085, 0.085] : [0]) {
      const px = x - n * o, py = y + c * o;
      air.push(CELL.streak, STREAK, px - c * 0.15, h, py - n * 0.15, 0.1, 0, 0.7, 1, 1, 0.65, 0.25, c * 0.6, 0, n * 0.6);
      air.push(CELL.streak, STREAK, px, h, py, 0.07, 0, 1, 1, 1, 0.95, 0.75, c * 0.26, 0, n * 0.26);
    }
    air.push(CELL.glow, BILLBOARD, x, h, y, 0.75, 0, 0.5, 1);
  }

  draw(fx, view, right) {
    const { air, floor, land } = this;
    for (const d of fx.decals) if (view.has(d.x, d.y, 2)) floor.push(d.img, FLAT, d.x, land.at(d.x, d.y) + 0.03, d.y, d.size, d.rot, d.alpha * Math.max(0.25, 1 - d.t / 240));
    const m = this.m ||= new THREE.Matrix4(), e = this.e ||= new THREE.Euler(), q = this.q ||= new THREE.Quaternion(), v = this.v ||= new THREE.Vector3(), s3 = this.s3 ||= new THREE.Vector3(), col = this.col ||= new THREE.Color();
    let n = 0;
    // Far smoke first. `right` is the ground direction towards the viewer.
    fx.list.sort((a, b) => (a.x - b.x) * right.x + (a.y - b.y) * right.y);
    for (const p of fx.list) {
      if (!view.has(p.x, p.y, 3)) continue;
      const k = p.t / p.life, h = land.at(p.x, p.y) + p.z;
      switch (p.kind) {
        case 'img': air.push(p.img, BILLBOARD, p.x, h, p.y, lerp(p.s0, p.s1, Math.sqrt(k)), p.rot, p.alpha * (p.add ? 1 - k * k : (1 - k) * Math.min(1, k * 8)), p.add ? 1 : 0); break;
        case 'spark': air.push(CELL.streak, STREAK, p.x, h, p.y, 0.035, 0, 1 - k, 1, 1, 0.78, 0.38, p.vx * 0.06 + 0.001, p.vz * 0.06, p.vy * 0.06); break;
        case 'chunk': {
          if (n >= 300) break;
          const s = p.size / 48 * 1.4;
          m.compose(v.set(p.x, h + s * 0.3, p.y), q.setFromEuler(e.set(p.rot, p.rot * 0.7, 0)), s3.setScalar(s * Math.min(1, (1 - k) * 4)));
          this.chunks.setMatrixAt(n, m); this.chunks.setColorAt(n++, col.set(p.color));
          break;
        }
        case 'tracer': {
          const a = Math.min(0.7, k), b = Math.min(1, a + 0.45), x0 = lerp(p.x, p.tx, a), y0 = lerp(p.y, p.ty, a), x1 = lerp(p.x, p.tx, b), y1 = lerp(p.y, p.ty, b), h0 = land.at(x0, y0) + p.z, h1 = land.at(x1, y1) + p.z;
          air.push(CELL.streak, STREAK, (x0 + x1) / 2, (h0 + h1) / 2, (y0 + y1) / 2, 0.055, 0, 1 - k * 0.7, 1, 1, 0.9, 0.6, x1 - x0, h1 - h0, y1 - y0);
          break;
        }
        case 'ring': floor.push(CELL.ring, FLAT, p.x, land.at(p.x, p.y) + 0.06, p.y, lerp(p.s0, p.s1, Math.sqrt(k)), 0, (1 - k) * 0.6, 1, 1, 0.86, 0.62); break;
        case 'ping': this.ring(p.x, p.y, (1 - k) * 0.5 + 0.1, p.color, 1 - k); break;
      }
    }
    this.chunks.count = n; this.chunks.visible = n > 0; this.chunks.instanceMatrix.needsUpdate = this.chunks.instanceColor.needsUpdate = true;
    // The two strongest flashes light up their surroundings.
    const best = fx.lamps.filter((l) => view.has(l.x, l.y, 2)).sort((a, b) => b.power * (1 - b.t / b.life) - a.power * (1 - a.t / a.life));
    this.lights.forEach((l, i) => { const o = best[i]; l.intensity = o ? o.power * (1 - o.t / o.life) : 0; if (o) l.position.set(o.x, land.at(o.x, o.y) + 0.7, o.y); });
  }
  end() { this.floor.end(); this.air.end(); }
}

/** Smoke, fire, sparks, tracers and marks on the ground. Only for the eye, the simulation does not use it. */
export class Effects {
  constructor() { this.list = []; this.decals = []; this.lamps = []; this.shake = 0; }

  add(p) {
    if (this.list.length > 900) return;
    this.list.push({ z: 0, vx: 0, vy: 0, vz: 0, grav: 0, drag: 1, t: 0, rot: R() * TAU, spin: 0, alpha: 1, ...p });
  }
  light(x, y, power, life) { this.lamps.push({ x, y, power, life, t: 0 }); }
  decal(x, y, size, alpha = 0.75) {
    this.decals.push({ x, y, size, alpha, rot: R() * TAU, img: CELL.scorch0 + Math.floor(R() * 3), t: 0 });
    if (this.decals.length > 260) this.decals.shift();
  }

  smoke(x, y, z, size, life = 1.6, look = 'smoke', alpha = 0.6) {
    const img = look === 'smoke' ? CELL.smoke0 + Math.floor(R() * 3) : CELL[look];
    this.add({ kind: 'img', img, x, y, z, vx: 0.12 + R() * 0.2, vy: -0.05 + R() * 0.1, vz: 0.5 + R() * 0.3, life, s0: size * 0.5, s1: size * 1.7, alpha, spin: (R() - 0.5) * 0.8, drag: 0.6 });
  }
  flame(x, y, z) { this.add({ kind: 'img', img: CELL.fire, x: x + (R() - 0.5) * 0.2, y, z, vz: 0.9, life: 0.35, s0: 0.5, s1: 0.2, add: true }); }
  flash(x, y, z, size, life = 0.1) { this.add({ kind: 'img', img: CELL.fire, x, y, z, life, s0: size, s1: size * 0.7, add: true }); if (size > 0.4) this.light(x, y, size * 9, 0.12); }
  glow(x, y, z, size, life) { this.add({ kind: 'img', img: CELL.glow, x, y, z, life, s0: size, s1: size * 1.2, add: true, alpha: 0.8 }); }
  sparks(x, y, z, n, speed) {
    for (let i = 0; i < n; i++) { const a = R() * TAU, v = speed * (0.3 + R()); this.add({ kind: 'spark', x, y, z, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: 1 + R() * speed, grav: 7, life: 0.25 + R() * 0.4 }); }
  }
  debris(x, y, n, speed, color) {
    for (let i = 0; i < n; i++) { const a = R() * TAU, v = speed * (0.3 + R()); this.add({ kind: 'chunk', color, size: 1.5 + R() * 3.5, x, y, z: 0.3, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: 2 + R() * 3, grav: 9, life: 0.9 + R() * 0.8, spin: 8 - R() * 16 }); }
  }

  explosion(x, y, size, z = 0.2) {
    this.glow(x, y, z, size * 3.2, 0.28); this.light(x, y, size * 26, 0.45);
    for (let i = 0; i < 5 + size * 4; i++) {
      const a = R() * TAU, d = R() * size * 0.35;
      this.add({ kind: 'img', img: CELL.fire, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, z: z + R() * size * 0.3, vx: Math.cos(a) * size * 0.7, vy: Math.sin(a) * size * 0.7, vz: 0.5 + R() * 1.4, life: 0.25 + R() * 0.35, s0: size * (0.4 + R() * 0.4), s1: size * 0.95, add: true, alpha: 0.8 });
    }
    for (let i = 0; i < 3 + size * 3; i++) this.smoke(x + (R() - 0.5) * size * 0.6, y + (R() - 0.5) * size * 0.6, z + R() * 0.4, size * (0.6 + R() * 0.5), 0.9 + R() * 1.2);
    this.sparks(x, y, z, 5 + size * 7, 2 + size * 1.6);
    if (size > 0.9) { this.add({ kind: 'ring', x, y, z: 0, life: 0.4, s0: size * 0.5, s1: size * 2.6 }); this.decal(x, y, size * 1.7); }
  }

  bullet(x0, y0, x1, y1) {
    const jx = (R() - 0.5) * 0.35, jy = (R() - 0.5) * 0.35;
    this.add({ kind: 'tracer', x: x0, y: y0, tx: x1 + jx, ty: y1 + jy, z: 0.28, life: 0.09 });
    this.sparks(x1 + jx, y1 + jy, 0.2, 2, 1.4);
  }
  ping(x, y, color) { this.add({ kind: 'ping', x, y, color, life: 0.55 }); }

  step(dt) {
    this.shake = Math.max(0, this.shake - dt * 2.5);
    for (const p of this.list) {
      p.t += dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.grav) { p.vz -= p.grav * dt; if (p.z < 0) { p.z = 0; p.vz *= -0.35; p.vx *= 0.5; p.vy *= 0.5; p.spin *= 0.4; } }
      if (p.drag < 1) { const k = Math.pow(p.drag, dt); p.vx *= k; p.vy *= k; p.vz *= k; }
      p.rot += p.spin * dt;
    }
    this.list = this.list.filter((p) => p.t < p.life);
    for (const l of this.lamps) l.t += dt;
    this.lamps = this.lamps.filter((l) => l.t < l.life);
    for (const d of this.decals) d.t += dt;
  }
}
