import * as THREE from './vendor/three.module.min.js';
import { BUILDINGS, UNITS } from './data.js';
import { dress } from './shade.js';

// The units and buildings. tools/models builds them with Blender: NAME.mesh holds the geometry by part,
// NAME_c.webp the colour with the team mask in alpha, NAME_n.webp the normals with the glow in alpha.

const TEAM_COLOR = [new THREE.Color(0.02, 0.15, 0.62), new THREE.Color(0.62, 0.03, 0.015)];
const KEYS = [...Object.keys(UNITS), ...Object.keys(BUILDINGS)];

const V_HEAD = `attribute vec2 ex; attribute vec3 iTeam; attribute vec4 iData;
  varying vec2 vEx; varying vec3 vTeam; varying vec4 vData;`;
// Legs swing around the hip: kind 2 is the left leg, 3 the right one.
const V_BODY = `vEx = ex; vTeam = iTeam; vData = iData;
  if (ex.x > 1.5) {
    float an = sin(iData.x + (ex.x > 2.5 ? 3.14159 : 0.0)) * iData.y, c = cos(an), s = sin(an);
    vec2 q = transformed.xy - vec2(0.0, ex.y);
    transformed.xy = vec2(q.x * c - q.y * s, q.x * s + q.y * c + ex.y);
  }`;
const F_HEAD = 'varying vec2 vEx; varying vec3 vTeam; varying vec4 vData;';
const PARTS = {
  map_fragment: `vec4 tx = texture2D(map, vMapUv);
    vec3 cc = tx.rgb * mix(vec3(1.0), vTeam * 2.0, clamp((tx.a - 0.3) / 0.7, 0.0, 1.0));
    if (vEx.x > 0.5 && vEx.x < 1.5) { float l = fract(vEx.y + vData.x); cc *= 0.4 + 1.3 * smoothstep(0.0, 0.12, l) * smoothstep(0.8, 0.68, l); }
    cc *= 1.0 - vData.z * (0.45 + 0.4 * texture2D(uNoise, vW.xz * 0.9 + vW.y).r);
    diffuseColor.rgb *= cc;`,
  emissivemap_fragment: `float glow = clamp((texture2D(normalMap, vNormalMapUv).a - 0.3) / 0.7, 0.0, 1.0);
    totalEmissiveRadiance += cc * glow * 1.3 + vec3(0.5, 0.4, 0.3) * vData.w;`,
};

function material(map, normalMap, ghost) {
  const m = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.58, metalness: 0.08, normalScale: new THREE.Vector2(1, -1) });
  if (ghost) { m.transparent = true; m.opacity = 0.62; }
  return dress(m, { key: 'model', vHead: V_HEAD, vBody: V_BODY, fHead: F_HEAD, parts: PARTS });
}

/** Many copies of one part of a model in a single draw call. Filled again every frame. */
export class Crowd {
  constructor(geo, mat, cap, scene) {
    this.cap = cap;
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(geo.attributes)) g.setAttribute(k, a);
    g.setIndex(geo.index);
    this.team = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.data = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    g.setAttribute('iTeam', this.team); g.setAttribute('iData', this.data);
    this.mesh = new THREE.InstancedMesh(g, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !mat.transparent; this.mesh.receiveShadow = true;
    this.n = 0;
    scene.add(this.mesh);
  }
  add(matrix, team, roll = 0, swing = 0, damage = 0, flash = 0) {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.mesh.setMatrixAt(i, matrix);
    TEAM_COLOR[team].toArray(this.team.array, i * 3);
    this.data.setXYZW(i, roll, swing, damage, flash);
  }
  end() {
    this.mesh.count = this.n; this.mesh.visible = this.n > 0;
    if (this.n) this.mesh.instanceMatrix.needsUpdate = this.team.needsUpdate = this.data.needsUpdate = true;
    this.n = 0;
  }
}

function parse(buf) {
  const d = new DataView(buf), parts = {};
  let o = 4;
  for (let k = d.getUint32(0, true); k > 0; k--) {
    const id = d.getUint32(o, true), nv = d.getUint32(o + 4, true), ni = d.getUint32(o + 8, true);
    const pivot = [12, 16, 20].map((i) => d.getFloat32(o + i, true));
    o += 24;
    const g = new THREE.BufferGeometry(), raw = buf.slice(o, o + nv * 28);
    const f = new THREE.InterleavedBuffer(new Float32Array(raw), 7), b = new THREE.InterleavedBuffer(new Int8Array(raw), 28), s = new THREE.InterleavedBuffer(new Uint16Array(raw), 14);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(f, 3, 0));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(b, 3, 12, true));
    g.setAttribute('uv', new THREE.InterleavedBufferAttribute(s, 2, 8, true));
    g.setAttribute('ex', new THREE.InterleavedBufferAttribute(f, 2, 5));
    o += nv * 28;
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf.slice(o, o + ni * 4)), 1));
    o += ni * 4;
    g.computeBoundingBox();
    parts[id] = { geo: g, pivot, height: g.boundingBox.max.y };
  }
  return parts;
}

async function picture(name, color) {
  const t = await new THREE.TextureLoader().loadAsync(`models/${name}.webp`);
  t.flipY = false; t.anisotropy = 4;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export async function loadModels(progress) {
  const out = {};
  let done = 0;
  await Promise.all(KEYS.map(async (key) => {
    const [res, map, normal] = await Promise.all([fetch(`models/${key}.mesh`), picture(`${key}_c`, true), picture(`${key}_n`, false)]);
    if (!res.ok) throw new Error(`Model ${key} is missing`);
    out[key] = { parts: parse(await res.arrayBuffer()), mat: material(map, normal), ghostMat: material(map, normal, true) };
    progress(++done / KEYS.length);
  }));
  return out;
}

/** Pictures of all units and buildings for the sidebar, drawn with the real models. */
export function drawIcons(gl, models) {
  const W = 264, H = 192, icons = {};
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(24, W / H, 0.1, 50);
  scene.background = new THREE.Color(0x3c4436);
  const sun = new THREE.DirectionalLight(0xfff0d8, 3.6); sun.position.set(0.6, 1.2, 1);
  scene.add(sun, new THREE.HemisphereLight(0xc4d8ee, 0x6a6048, 2));
  gl.setPixelRatio(1); gl.setSize(W, H, false);
  const m = new THREE.Matrix4(), turn = new THREE.Matrix4(), box = new THREE.Box3(), mid = new THREE.Vector3();
  for (const key of KEYS) {
    const { parts, mat } = models[key], u = UNITS[key], crowds = [];
    const spots = u && u.cat === 'infantry' ? [[-0.24, -0.1], [0.24, -0.1], [0, 0.16]] : [[0, 0]], a = u ? -0.62 : 0.5;
    box.makeEmpty();
    for (const { geo, pivot } of Object.values(parts)) {
      const c = new Crowd(geo, mat, 3, scene);
      for (const [x, z] of spots) {
        m.makeTranslation(x, 0, z).multiply(turn.makeRotationY(a)).multiply(turn.makeTranslation(...pivot));
        c.add(m, 0);
        box.union(geo.boundingBox.clone().applyMatrix4(m));
      }
      c.end(); crowds.push(c);
    }
    if (!u) box.min.y = 0;
    box.getCenter(mid);
    const size = box.getSize(new THREE.Vector3()), d = Math.max(size.x / (W / H), size.y * 0.8 + size.z * 0.55) * (u ? 2.15 : 2.0) + 0.5;
    cam.position.set(mid.x, mid.y + d * 0.58, mid.z + d * 0.82); cam.lookAt(mid.x, mid.y - size.y * 0.06, mid.z);
    gl.render(scene, cam);
    const c = icons[key] = document.createElement('canvas');
    c.width = W; c.height = H; c.getContext('2d').drawImage(gl.domElement, 0, 0);
    for (const o of crowds) { scene.remove(o.mesh); o.mesh.geometry.dispose(); o.mesh.dispose(); }
  }
  return icons;
}
