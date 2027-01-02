import * as THREE from './vendor/three.module.min.js';
import { N, T, WATER_LEVEL, makeRelief } from './map.js';
import { TAU, clamp, makeNoise, rng } from './util.js';
import { dress, shared } from './shade.js';

// The landscape: ground, water, rocks, trees and crystals. Everything here is generated.

const PER = 16; // tiles per chunk

const canvas = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };

/** Noise that repeats: red is the height, and the same as a normal map. */
function noiseMaps() {
  const S = 256, r = rng(77), h = new Float32Array(S * S);
  for (const [cell, amp] of [[32, 0.5], [16, 0.28], [8, 0.16], [4, 0.1]]) {
    const n = S / cell, g = Float32Array.from({ length: n * n }, () => r());
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (x / cell) | 0, j = (y / cell) | 0, f = (v) => v * v * (3 - 2 * v), u = f(x / cell - i), v = f(y / cell - j), i1 = (i + 1) % n, j1 = (j + 1) % n;
      h[y * S + x] += amp * ((g[j * n + i] * (1 - u) + g[j * n + i1] * u) * (1 - v) + (g[j1 * n + i] * (1 - u) + g[j1 * n + i1] * u) * v);
    }
  }
  const grey = new Uint8Array(S * S * 4), nor = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, dx = h[y * S + (x + 1) % S] - h[y * S + (x + S - 1) % S], dy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x], l = Math.hypot(dx * 5, dy * 5, 1);
    grey.set([h[i] * 255, h[i] * 255, h[i] * 255, 255], i * 4);
    nor.set([(-dx * 5 / l * 0.5 + 0.5) * 255, (-dy * 5 / l * 0.5 + 0.5) * 255, (0.5 / l + 0.5) * 255, 255], i * 4);
  }
  return [grey, nor].map((d) => {
    const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  });
}

export class Land {
  constructor(scene, map, terrain) {
    this.relief = makeRelief(map); this.at = this.relief.at; this.map = map;
    const [grey, nor] = noiseMaps();
    shared.uNoise.value = grey;
    this.ground(scene, terrain, nor);
    this.water(scene, nor);
    this.rocks(scene);
    this.trees(scene);
    this.crystals(scene);
  }

  /** The direction that is up at this place. */
  up(x, y, out) {
    const e = 0.35;
    return out.set(this.at(x - e, y) - this.at(x + e, y), 2 * e, this.at(x, y - e) - this.at(x, y + e)).normalize();
  }

  ground(scene, terrain, nor) {
    const { h, W, step } = this.relief, n = PER / step;
    const index = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + n + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
    for (const c of terrain.chunks) {
      const pos = [], normal = [], uv = [], ox = c.x / step, oy = c.y / step;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const x = ox + i, y = oy + j, k = y * W + x;
        pos.push(x * step, h[k], y * step); uv.push(i / n, j / n);
        const dx = h[y * W + Math.min(W - 1, x + 1)] - h[y * W + Math.max(0, x - 1)], dy = h[Math.min(W - 1, y + 1) * W + x] - h[Math.max(0, y - 1) * W + x], l = Math.hypot(dx, 2 * step, dy);
        normal.push(-dx / l, 2 * step / l, -dy / l);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(index);
      const t = new THREE.CanvasTexture(c.canvas); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      const bump = nor.clone(); bump.repeat.set(7, 7); bump.needsUpdate = true;
      const m = new THREE.Mesh(g, dress(new THREE.MeshLambertMaterial({ map: t, normalMap: bump, normalScale: new THREE.Vector2(0.55, -0.55) }), {
        key: 'ground', parts: { map_fragment: '@\ndiffuseColor.rgb *= 0.78 + 0.42 * texture2D(uNoise, vW.xz * 0.43).r;' },
      }));
      m.receiveShadow = true; m.renderOrder = -3;
      scene.add(m);
    }
    const rim = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), dress(new THREE.MeshLambertMaterial({ color: 0x2b3120 })));
    rim.rotation.x = -Math.PI / 2; rim.position.set(N / 2, -1, N / 2); rim.renderOrder = -4;
    scene.add(rim);
  }

  water(scene, nor) {
    const { type } = this.map, pos = [], depth = [], index = [], wet = (x, y) => { const t = type[clamp(y, 0, N - 1) * N + clamp(x, 0, N - 1)]; return t === T.WATER || t === T.FORD; };
    const R = 3;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let near = false;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) near ||= wet(x + i, y + j);
      if (!near) continue;
      const o = pos.length / 3;
      for (let j = 0; j <= R; j++) for (let i = 0; i <= R; i++) { const px = x + i / R, py = y + j / R; pos.push(px, WATER_LEVEL, py); depth.push(WATER_LEVEL - this.at(px, py)); }
      for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) { const a = o + j * (R + 1) + i, b = a + R + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('depth', new THREE.Float32BufferAttribute(depth, 1));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(index);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1d5560, roughness: 0.16, metalness: 0.1, transparent: true, depthWrite: false });
    shared.uWave = { value: nor };
    const m = new THREE.Mesh(g, dress(mat, {
      key: 'water', vHead: 'attribute float depth; varying float vDepth;', vBody: 'vDepth = depth;',
      fHead: 'varying float vDepth; uniform sampler2D uWave; vec2 wave() { return texture2D(uWave, vW.xz * 0.16 + uTime * vec2(0.014, 0.02)).xy + texture2D(uWave, vW.xz * 0.27 - uTime * vec2(0.022, 0.009)).xy - 1.0; }',
      parts: {
        normal_fragment_maps: 'vec2 wv = wave(); normal = normalize((viewMatrix * vec4(wv.x * 0.9, 1.0, wv.y * 0.9, 0.0)).xyz);',
        color_fragment: `float foam = smoothstep(0.055, 0.0, vDepth - 0.03 * sin(uTime * 1.3 + vW.x * 2.0 + vW.z * 1.6)) * smoothstep(0.35, 0.62, texture2D(uNoise, vW.xz * 0.8 + uTime * 0.02).r);
          diffuseColor.rgb = mix(mix(vec3(0.10, 0.30, 0.28), vec3(0.012, 0.075, 0.11), smoothstep(0.05, 0.6, vDepth)), vec3(0.75, 0.8, 0.78), foam);
          diffuseColor.a = smoothstep(-0.01, 0.03, vDepth) * max(foam * 0.8, mix(0.42, 0.9, smoothstep(0.03, 0.5, vDepth)));`,
        emissivemap_fragment: 'vec3 sky = vec3(0.30, 0.42, 0.5); totalEmissiveRadiance += sky * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0) * 0.9;',
      },
    }));
    m.receiveShadow = true; m.renderOrder = 1;
    scene.add(m);
  }

  /** Static copies, grouped by chunk so that only the visible ones are drawn. */
  scatter(scene, list, geos, mat) {
    const groups = new Map(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (const o of list) { const k = `${(o.x / PER) | 0},${(o.y / PER) | 0},${o.g}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); }
    for (const g of groups.values()) {
      const mesh = new THREE.InstancedMesh(geos[g[0].g], mat, g.length);
      g.forEach((o, i) => {
        m.compose(new THREE.Vector3(o.x, o.z, o.y), q.setFromEuler(e.set(o.tx || 0, o.a, o.tz || 0)), new THREE.Vector3(o.s, o.sy || o.s, o.s));
        mesh.setMatrixAt(i, m); mesh.setColorAt(i, o.c);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      scene.add(mesh);
    }
  }

  rocks(scene) {
    const r = rng(501), noise = makeNoise(9), geos = [];
    for (let k = 0; k < 5; k++) { // A boulder is a ball cut by random planes.
      const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position, v = new THREE.Vector3(), col = [];
      const cuts = Array.from({ length: 15 }, () => { const a = r() * TAU, z = r() * 1.7 - 0.7, w = Math.sqrt(Math.max(0, 1 - z * z)); return [new THREE.Vector3(Math.cos(a) * w, z, Math.sin(a) * w).normalize(), 0.58 + r() * 0.3]; });
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).normalize();
        let d = 1;
        for (const [n, c] of cuts) { const t = n.dot(v); if (t > 0.05) d = Math.min(d, c / t); }
        d *= 1 + noise(v.x * 3 + k * 9 + v.y * 2, v.z * 3) * 0.05;
        p.setXYZ(i, v.x * d, v.y * d, v.z * d);
        const l = 0.62 + 0.38 * clamp(v.y * d + 0.55, 0, 1); col.push(l, l, l);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
      geos.push(g);
    }
    const list = [], { type } = this.map;
    const put = (x, y, s, sink) => list.push({ x, y, z: this.at(x, y) + sink * s, s, sy: s * (0.8 + r() * 0.5), a: r() * TAU, tx: r() * 0.4 - 0.2, tz: r() * 0.4 - 0.2, g: Math.floor(r() * 5), c: new THREE.Color().setHSL(0.09 + r() * 0.02, 0.12 + r() * 0.06, 0.4 + r() * 0.12) });
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (type[y * N + x] !== T.ROCK) { if (type[y * N + x] === T.GROUND && r() < 0.035) put(x + r(), y + r(), 0.05 + r() * 0.07, 0.1); continue; }
      let open = 0;
      for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = x + i, b = y + j; if (a >= 0 && b >= 0 && a < N && b < N && type[b * N + a] !== T.ROCK) open++; }
      put(x + 0.5 + (r() - 0.5) * 0.3, y + 0.5 + (r() - 0.5) * 0.3, open ? 0.5 + r() * 0.16 : 0.72 + r() * 0.3, 0.12 + r() * 0.2);
      for (let k = 0; k < (open ? 2 : 1); k++) put(x + 0.15 + r() * 0.7, y + 0.15 + r() * 0.7, 0.2 + r() * 0.2, 0.15);
    }
    this.scatter(scene, list, geos, dress(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), {
      key: 'rock', parts: { color_fragment: `@
        vec3 rk = vW * 0.75; float rn = texture2D(uNoise, rk.xz + rk.y * 0.3).r, rs = texture2D(uNoise, vec2(rk.x + rk.z, rk.y * 2.4) * 0.5).r;
        diffuseColor.rgb *= 0.45 + 0.55 * rn + 0.5 * rs;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.1, 0.035), smoothstep(0.52, 0.72, rn) * 0.55);` },
    }));
  }

  trees(scene) {
    const r = rng(811), S = 256, [c, g] = canvas(S * 2, S);
    // Left a bunch of leaves, right a fir branch. The corner at the lower left is solid for the trunk.
    const leaf = (x, y, a, l, w, v) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = `rgb(${v * 0.92},${v},${v * 0.72})`; g.beginPath(); g.moveTo(-l, 0); g.quadraticCurveTo(0, -w, l, 0); g.quadraticCurveTo(0, w, -l, 0); g.fill(); g.restore(); };
    for (let i = 0; i < 420; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 104 * (0.8 + 0.2 * Math.sin(a * 5)); leaf(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, r() * TAU, 11 + r() * 8, 7 + r() * 4, 120 + i / 420 * 110 + r() * 25); }
    for (let i = 0; i < 560; i++) { const y = r(), w = (1 - y * 0.82) * 112, x = (r() * 2 - 1) * w; leaf(S * 1.5 + x, 20 + (1 - y) * 200 + Math.abs(x) * 0.18, Math.PI / 2 - x / 112 * 0.9 + (r() - 0.5) * 0.4, 15 + r() * 8, 4, 105 + r() * 120); }
    g.fillStyle = '#fff'; g.fillRect(0, S - 14, 14, 14);
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    const make = (fill) => {
      const d = { p: [], n: [], u: [], c: [], i: [] };
      const quad = (o, a, b, nor, u0, u1, v0, v1, sh) => { const k = d.p.length / 3; for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { d.p.push(o.x + a.x * s + b.x * t, o.y + a.y * s + b.y * t, o.z + a.z * s + b.z * t); const q = nor(d.p.slice(-3)); d.n.push(q.x, q.y, q.z); d.u.push(s < 0 ? u0 : u1, t < 0 ? v0 : v1); const l = sh(d.p.at(-2)); d.c.push(...l); } d.i.push(k, k + 1, k + 2, k, k + 2, k + 3); };
      const trunk = (h, r0) => { for (let i = 0; i < 5; i++) { const a = i / 5 * TAU, n = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)); quad(new THREE.Vector3(n.x * r0 * 0.8, h / 2, n.z * r0 * 0.8), new THREE.Vector3(-n.z * r0 * 0.7, 0, n.x * r0 * 0.7), new THREE.Vector3(0, h / 2, 0), () => n, 0.005, 0.02, 0.01, 0.03, () => [0.2, 0.13, 0.08]); } };
      fill(quad, trunk);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(d.p, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(d.n, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(d.u, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(d.c, 3)); geo.setIndex(d.i);
      return geo;
    };
    const geos = [];
    for (let k = 0; k < 3; k++) geos.push(make((quad, trunk) => { // broadleaf
      trunk(0.8, 0.06);
      const blobs = [[0, 1.02, 0, 0.36], ...Array.from({ length: 4 }, (_, i) => { const a = i / 4 * TAU + r(); return [Math.cos(a) * 0.27, 0.72 + r() * 0.25, Math.sin(a) * 0.27, 0.25 + r() * 0.07]; })];
      const mid = new THREE.Vector3(0, 0.72, 0);
      for (const [x, y, z, s] of blobs) for (let i = 0; i < 13; i++) {
        const t = r() * 2 - 0.8, a = r() * TAU, w = Math.sqrt(Math.max(0, 1 - Math.min(1, t) ** 2)), o = new THREE.Vector3(Math.cos(a) * w, Math.min(1, t), Math.sin(a) * w);
        const u = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).cross(o).normalize(), v = o.clone().cross(u).normalize(), size = s * 0.72;
        v.addScaledVector(o, (r() - 0.5) * 0.9).normalize();
        quad(new THREE.Vector3(x, y, z).addScaledVector(o, s * 0.72), u.multiplyScalar(size), v.multiplyScalar(size), (p) => new THREE.Vector3(...p).sub(mid).normalize(), 0.01, 0.49, 0.02, 0.98, (h) => { const l = 0.42 + 0.58 * clamp((h - 0.45) / 0.85, 0, 1); return [l, l, l]; });
      }
    }));
    for (let k = 0; k < 2; k++) geos.push(make((quad, trunk) => { // fir
      trunk(1.5, 0.05);
      const L = 8;
      for (let j = 0; j < L; j++) {
        const t = j / (L - 1), y = 0.3 + t * 1.25, len = (0.52 * (1 - t) + 0.09) * (0.92 + r() * 0.16), n = Math.round(8 - t * 3);
        for (let i = 0; i < n; i++) {
          const a = (i + j * 0.5 + r() * 0.3) / n * TAU, o = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), drop = 0.55 - t * 0.1;
          const b = new THREE.Vector3(o.x, -drop, o.z).multiplyScalar(-len / 2);
          quad(new THREE.Vector3(o.x * len / 2, y - drop * len / 2 + 0.06, o.z * len / 2), new THREE.Vector3(-o.z, 0, o.x).multiplyScalar(len * 0.46), b, () => new THREE.Vector3(o.x, 0.75, o.z).normalize(), 0.51, 0.99, 0.06, 0.95, (h) => { const l = 0.45 + 0.55 * t + (h - y) * 0.2; return [l, l, l]; });
        }
      }
    }));
    const list = this.map.trees.map((t) => {
      const fir = t.v < 2, c = new THREE.Color();
      if (fir) c.setHSL(0.34 + r() * 0.05, 0.38, 0.2 + r() * 0.06); else c.setHSL(0.2 + r() * 0.09, 0.5, 0.27 + r() * 0.1);
      return { x: t.x, y: t.y, z: this.at(t.x, t.y) - 0.03, s: t.s * 1.05, a: r() * TAU, g: fir ? 3 + (t.v & 1) : t.v - 2, c };
    });
    this.scatter(scene, list, geos, dress(new THREE.MeshLambertMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, vertexColors: true }), {
      key: 'tree', vBody: 'transformed.xz += sin(uTime * 1.1 + vec2(instanceMatrix[3].x, instanceMatrix[3].z) + transformed.y * 2.0) * transformed.y * transformed.y * 0.012;',
      parts: { normal_fragment_begin: '@\nnormal = normalize(vNormal);' },
    }));
  }

  crystals(scene) {
    const r = rng(33), mat = dress(new THREE.MeshStandardMaterial({ color: 0xff9a1c, emissive: 0xff7a08, emissiveIntensity: 0.28, roughness: 0.22, metalness: 0.15, flatShading: true }), {
      key: 'crystal', parts: { emissivemap_fragment: 'totalEmissiveRadiance *= 0.5 + 1.6 * smoothstep(0.0, 0.5, fract(vW.y)) ;' },
    });
    const spots = Array.from({ length: 8 }, (_, i) => ({ a: i * 2.4 + r(), d: i ? 0.14 + r() * 0.26 : 0, h: i ? 0.2 + r() * 0.22 : 0.52, w: i ? 0.055 + r() * 0.03 : 0.1 }));
    this.gems = [3, 4, 6, 8].map((n, level) => {
      const pos = [];
      for (const s of spots.slice(0, n)) {
        const k = 0.62 + level * 0.14, x = Math.cos(s.a) * s.d, z = Math.sin(s.a) * s.d, lean = new THREE.Vector3(x * 0.9, 1, z * 0.9).normalize();
        const g = new THREE.CylinderGeometry(s.w, s.w * 0.72, s.h * k, 6).toNonIndexed(), tip = new THREE.ConeGeometry(s.w, s.w * 1.9, 6).toNonIndexed();
        g.translate(0, s.h * k / 2 - 0.06, 0); tip.translate(0, s.h * k - 0.06 + s.w * 0.95, 0);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), lean);
        for (const o of [g, tip]) { o.applyQuaternion(q); o.translate(x, 0, z); pos.push(...o.attributes.position.array); }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
      const m = new THREE.InstancedMesh(geo, mat, 400);
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m);
      return m;
    });
  }

  /** Crystals shrink while they are harvested. */
  updateCrystals(map, view) {
    const m = this.m4 ||= new THREE.Matrix4(), n = [0, 0, 0, 0];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, ore = map.ore[i];
      if (ore <= 0 || !view.has(x + 0.5, y + 0.5, 1)) continue;
      const l = clamp(Math.floor(ore / 150), 0, 3), v = map.variant[i];
      if (n[l] >= 400) continue;
      m.makeRotationY(v * 1.7 + x * 2.3 + y).setPosition(x + 0.5 + (v - 1.5) * 0.07, this.at(x + 0.5, y + 0.5), y + 0.5);
      this.gems[l].setMatrixAt(n[l]++, m);
    }
    this.gems.forEach((g, l) => { g.count = n[l]; g.visible = n[l] > 0; g.instanceMatrix.needsUpdate = true; });
  }
}
