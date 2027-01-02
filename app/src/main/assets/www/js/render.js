import * as THREE from './vendor/three.module.min.js';
import { PX, TAU, angleDiff, clamp, lerp, smoothstep } from './util.js';
import { BUILDINGS, LOAD_MAX, TEAMS, WEAPONS } from './data.js';
import { N } from './map.js';
import { fogData, shared } from './shade.js';
import { Crowd } from './models.js';
import { Land } from './land.js';
import { FxLayer } from './fx.js';

const FOV = 32, TAN = Math.tan(FOV * Math.PI / 360);
const MIN_ZOOM = 0.42, MAX_ZOOM = 2.8;
const HEIGHT = { yard: 0.85, power: 1.1, refinery: 0.85, barracks: 0.55, factory: 0.95, radar: 0.8, turret: 0.5 };
const LINKS = 1 / (0.29 * 0.13); // track links per tile, see tools/models

/** Draws the world in 3D, and the bars and marks on top of it on a flat canvas. */
export class Renderer {
  constructor(canvas, over, gl, models, terrain, map) {
    this.canvas = canvas; this.over = over; this.g = over.getContext('2d'); this.gl = gl;
    this.cam = { x: N / 2, y: N / 2, zoom: 0.75, yaw: 0, tilt: 0 };
    this.eye = { x: 0, y: 0 }; // smoothed shake
    this.fogNow = new Float32Array(N * N).fill(1);
    this.time = 0; this.fps = 60; this.slow = 0; this.level = 0; this.showFps = false;
    this.fixed = new URLSearchParams(location.search).has('fixed'); // keeps the quality, for screenshots

    gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.12;
    gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFShadowMap;
    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x020302);
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 160);
    this.sun = new THREE.DirectionalLight(0xffecd0, 3.5);
    this.sunDir = new THREE.Vector3(-0.62, 1, 0.42).normalize();
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.025; this.sun.shadow.radius = 2;
    scene.add(this.sun, this.sun.target, new THREE.HemisphereLight(0xbfd6f2, 0x6b6142, 1.55));

    this.land = new Land(scene, map, terrain);
    this.crowds = {}; this.models = models; this.ghosts = {};
    for (const [key, { parts, mat }] of Object.entries(models)) {
      const cap = BUILDINGS[key] ? 80 : 160;
      this.crowds[key] = Object.entries(parts).map(([id, p]) => ({ id: +id, pivot: p.pivot, crowd: new Crowd(p.geo, mat, cap, scene) }));
    }
    this.fx = new FxLayer(scene, this.land);
    this.tmp = { m: new THREE.Matrix4(), m2: new THREE.Matrix4(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), v: new THREE.Vector3(), up: new THREE.Vector3(), Y: new THREE.Vector3(0, 1, 0), one: new THREE.Vector3(1, 1, 1), p: new THREE.Vector3(), ray: new THREE.Vector3() };
    this.view = { has: (x, y, m = 1) => this.onScreen(x, y, m) };
    this.resize();
  }

  /* ---------- Camera ---------- */

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.cw = r.width || 1; this.ch = r.height || 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2) * [1, 0.85, 0.7, 0.55][this.level];
    this.gl.setPixelRatio(this.dpr); this.gl.setSize(this.cw, this.ch, false);
    this.odpr = Math.min(window.devicePixelRatio || 1, 2);
    this.over.width = Math.round(this.cw * this.odpr); this.over.height = Math.round(this.ch * this.odpr);
    this.clampCam();
  }
  minZoom() { return MIN_ZOOM; }
  maxZoom() { return MAX_ZOOM; }
  /** Steep from far away, flatter close to the ground. Radians between the view and the horizon. */
  pitch() { const z = this.cam.zoom; return clamp(1.06 - smoothstep(0.5, 2.8, z) * 0.44 + this.cam.tilt, 0.42, 1.35); }
  clampCam() {
    const c = this.cam;
    c.zoom = clamp(c.zoom, MIN_ZOOM, MAX_ZOOM); c.tilt = clamp(c.tilt, -0.4, 0.4);
    const m = clamp(3.5 / c.zoom, 2, 7);
    c.x = clamp(c.x, m, N - m); c.y = clamp(c.y, m, N - m);
    this.place();
  }
  place() {
    const c = this.cam, d = this.ch / (2 * TAN * PX * c.zoom), p = this.pitch(), k = this.camera, h = this.land ? this.land.at(c.x, c.y) * 0.6 : 0;
    this.toward = { x: Math.sin(c.yaw), y: Math.cos(c.yaw) }; // over the ground to the viewer
    k.position.set(c.x + this.toward.x * Math.cos(p) * d + this.eye.x, h + Math.sin(p) * d + this.eye.y, c.y + this.toward.y * Math.cos(p) * d);
    k.up.set(0, 1, 0); k.lookAt(c.x + this.eye.x, h + this.eye.y, c.y);
    k.aspect = this.cw / this.ch; k.near = Math.max(0.5, d - 24); k.far = d + 70;
    k.updateProjectionMatrix(); k.updateMatrixWorld();
  }
  /** Moves the map by a distance on the screen. */
  pan(dx, dy) {
    const c = this.cam, k = PX * c.zoom, a = dx / k, b = dy / (k * Math.sin(this.pitch())), s = Math.sin(c.yaw), n = Math.cos(c.yaw);
    c.x -= a * n + b * s; c.y -= -a * s + b * n;
    this.clampCam();
  }
  zoomAt(x, y, f) {
    const c = this.cam, a = this.toWorld(x, y);
    c.zoom = clamp(c.zoom * f, MIN_ZOOM, MAX_ZOOM); this.place();
    const b = this.toWorld(x, y);
    c.x += a.x - b.x; c.y += a.y - b.y; this.clampCam();
  }
  turnAt(x, y, angle) {
    const a = this.toWorld(x, y);
    this.cam.yaw += angle; this.place();
    const b = this.toWorld(x, y);
    this.cam.x += a.x - b.x; this.cam.y += a.y - b.y; this.clampCam();
  }

  toScreen(x, y, z = 0) {
    const v = this.tmp.p.set(x, this.land.at(x, y) + z, y).project(this.camera);
    return { x: (v.x + 1) / 2 * this.cw, y: (1 - v.y) / 2 * this.ch };
  }
  onScreen(x, y, m) {
    const s = this.toScreen(x, y), k = m * PX * this.cam.zoom * 1.3;
    return s.x > -k && s.x < this.cw + k && s.y > -k && s.y < this.ch + k;
  }
  ray(sx, sy) { return this.tmp.ray.set(sx / this.cw * 2 - 1, 1 - sy / this.ch * 2, 0.5).unproject(this.camera).sub(this.camera.position).normalize(); }
  /** The place on the ground under a point of the screen. */
  toWorld(sx, sy) {
    const d = this.ray(sx, sy), o = this.camera.position, dy = Math.min(d.y, -0.05);
    let h = 0, x = 0, y = 0;
    for (let i = 0; i < 4; i++) { const t = (h - o.y) / dy; x = o.x + d.x * t; y = o.z + d.z * t; h = this.land.at(x, y); }
    return { x, y };
  }
  /** The building under a point of the screen, its walls included. */
  pickBuilding(sx, sy, world) {
    const d = this.ray(sx, sy), o = this.camera.position;
    let best = null, near = 1e9;
    for (const b of world.buildings) {
      const base = this.base(b);
      let t0 = 0, t1 = 1e9;
      for (const [p, v, lo, hi] of [[o.x, d.x, b.x, b.x + b.w], [o.z, d.z, b.y, b.y + b.h], [o.y, d.y, base - 0.2, base + HEIGHT[b.key]]]) {
        const a = (lo - p) / (v || 1e-9), c = (hi - p) / (v || 1e-9);
        t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
      }
      if (t0 < t1 && t0 < near) { near = t0; best = b; }
    }
    return best;
  }
  /** The part of the map on the screen, as corners for the small map. */
  viewQuad() { return [[0, 0], [this.cw, 0], [this.cw, this.ch], [0, this.ch]].map(([x, y]) => this.toWorld(x, y)); }

  /** Height of a building's floor: on a slope it stands on the highest corner. */
  base(b) {
    let h = -9;
    for (let j = 0; j <= b.h; j++) for (let i = 0; i <= b.w; i++) h = Math.max(h, this.land.at(b.x + i, b.y + j));
    return h - 0.05;
  }

  /* ---------- One frame ---------- */

  frame(world, fx, alpha, dt, ui) {
    this.time += dt; shared.uTime.value = this.time % 1000;
    this.watchSpeed();
    const k = fx.shake > 0 ? fx.shake * 0.07 : 0;
    this.eye.x = (Math.random() - 0.5) * k; this.eye.y = (Math.random() - 0.5) * k;
    this.place();
    const fogged = !ui.noFog, view = this.view;
    const shown = this.shown = (t) => !fogged || t.owner === 0 || world.seenBy(0, t) || (!t.unit && t.seen);
    this.fog(world, dt, fogged);
    this.light();

    for (const b of world.buildings) if (view.has(b.cx, b.cy, 4) && shown(b)) this.building(b, world);
    for (const u of world.units) if (view.has(u.x, u.y, 2) && shown(u)) this.unit(u, alpha);
    if (ui.ghost) this.ghost(ui.ghost);
    for (const list of Object.values(this.crowds)) for (const c of list) c.crowd.end();
    for (const list of Object.values(this.ghosts)) for (const c of list) c.crowd.end();
    this.land.updateCrystals(world.map, view);

    for (const id of ui.sel) { const u = world.get(id); if (u) this.fx.ring(lerp(u.px, u.x, alpha), lerp(u.py, u.y, alpha), u.d.cat === 'infantry' ? 0.24 : u.r + 0.17, '#b9ff8a', 0.95); }
    for (const s of world.shots) if (!fogged || world.visible[clamp(s.y | 0, 0, N - 1) * N + clamp(s.x | 0, 0, N - 1)]) this.fx.shot(s, lerp(s.px, s.x, alpha), lerp(s.py, s.y, alpha), lerp(s.pz, s.z, alpha));
    this.fx.draw(fx, view, this.toward);
    this.fx.end();
    this.gl.render(this.scene, this.camera);
    this.marks(world, alpha, ui);
  }

  /** Lowers the resolution when the phone is too slow. */
  watchSpeed() {
    const now = performance.now(), ms = now - (this.stamp || now);
    this.stamp = now;
    if (ms <= 0 || ms > 400) return;
    this.fps += (1000 / ms - this.fps) * 0.05;
    this.slow = ms > 25 ? this.slow + 1 : Math.max(0, this.slow - 1.5);
    if (this.slow > 70 && this.level < 3 && !this.fixed) {
      this.slow = 0; this.level++;
      if (this.level === 2) { this.sun.shadow.mapSize.set(1024, 1024); if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; } }
      this.resize();
    }
  }

  /** The shadow map covers just what is on the screen. */
  light() {
    const { sun, sunDir } = this, q = this.viewQuad();
    let cx = 0, cy = 0, r = 0;
    for (const p of q) { cx += p.x / 4; cy += p.y / 4; }
    for (const p of q) r = Math.max(r, Math.hypot(p.x - cx, p.y - cy));
    r = Math.ceil(clamp(r + 0.5, 5, 30));
    const grid = 2 * r / sun.shadow.mapSize.x * 8; // whole steps keep the edges of the shadows still
    cx = Math.round(cx / grid) * grid; cy = Math.round(cy / grid) * grid;
    sun.target.position.set(cx, 0, cy); sun.target.updateMatrixWorld();
    sun.position.copy(sunDir).multiplyScalar(45).add(sun.target.position);
    const s = sun.shadow.camera;
    if (s.right !== r) { s.left = s.bottom = -r; s.right = s.top = r; s.near = 5; s.far = 90; s.updateProjectionMatrix(); }
  }

  fog(world, dt, fogged) {
    const now = this.fogNow, { visible, explored } = world, k = Math.min(1, dt * 7);
    for (let i = 0; i < N * N; i++) now[i] += ((!fogged || visible[i] ? 0 : explored[i] ? 0.36 : 1) - now[i]) * k;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, l = x ? i - 1 : i, r = x < N - 1 ? i + 1 : i, u = y ? i - N : i, o = y < N - 1 ? i + N : i;
      fogData[i] = (now[i] * 0.4 + (now[l] + now[r] + now[u] + now[o]) * 0.15) * 255;
    }
    shared.uFog.value.needsUpdate = true;
  }

  /** Adds all parts of a model. `aim` turns the turret against the world, `back` is the recoil. */
  put(crowds, team, pos, turn, aim, back, data, load = 0) {
    const { m, m2, q2, v, one, Y } = this.tmp;
    for (const { id, pivot, crowd } of crowds) {
      if (id === 2 && load <= 0.03) continue;
      m.compose(pos, turn, one);
      if (id) {
        v.set(...pivot);
        if (id === 1) { q2.setFromAxisAngle(Y, aim); v.x -= back * Math.cos(aim); v.z += back * Math.sin(aim); } else q2.identity();
        m.multiply(m2.compose(v, q2, one));
        if (id === 2) m.multiply(m2.makeScale(1, 0.25 + 0.75 * load, 1));
      }
      crowd.add(m, team, ...data);
    }
  }

  unit(u, alpha) {
    const { q, q2, up, Y } = this.tmp, x = lerp(u.px, u.x, alpha), y = lerp(u.py, u.y, alpha), a = u.pa + angleDiff(u.pa, u.a) * alpha, man = u.d.cat === 'infantry';
    const kick = u.recoil > 0 ? u.recoil : 0, pos = this.pos ||= new THREE.Vector3();
    pos.set(x, this.land.at(x, y), y);
    q.setFromAxisAngle(Y, -a);
    const hurt = clamp(1 - u.hp / u.max - 0.25, 0, 0.75);
    if (man) {
      const moving = u.v > 0.05;
      if (moving) pos.y += Math.abs(Math.sin(u.walk * 9)) * 0.012;
      this.put(this.crowds[u.key], u.owner, pos, q, 0, 0, [u.walk * 9 + u.id, moving ? 0.55 : 0, 0, u.flash * 0.1]);
      return;
    }
    // Vehicles lie on the slope, and the shot pushes them back.
    this.land.up(x, y, up);
    q.premultiply(q2.setFromUnitVectors(Y, up));
    if (kick) q.multiply(q2.setFromAxisAngle(this.Z ||= new THREE.Vector3(0, 0, 1), kick * (u.key === 'arty' ? 0.07 : 0.022)));
    if (u.key === 'arty') { pos.x -= Math.cos(a) * kick * 0.06; pos.z -= Math.sin(a) * kick * 0.06; }
    if (u.hstate === 'load') pos.y += Math.sin(this.time * 40 + u.id) * 0.008;
    const ta = u.pta + angleDiff(u.pta, u.ta) * alpha;
    this.put(this.crowds[u.key], u.owner, pos, q, a - ta, kick * 0.055, [(u.walk * LINKS) % 1, 0, hurt, u.flash * 0.07], u.load / LOAD_MAX);
  }

  building(b, world) {
    const { q, Y } = this.tmp, pos = this.pos ||= new THREE.Vector3(), age = world.time - b.born, rise = smoothstep(0, 1.3, age);
    pos.set(b.cx, this.base(b) - (1 - rise) * (HEIGHT[b.key] + 0.5), b.cy);
    const aim = b.key === 'radar' ? (world.lowPower(b.owner) ? 0.8 : this.time * 0.8) : -b.ta;
    this.put(this.crowds[b.key], b.owner, pos, q.setFromAxisAngle(Y, 0), aim, b.recoil * 0.05, [0, 0, clamp(1 - b.hp / b.max - 0.25, 0, 0.75), b.flash > 0.6 ? 0.05 : 0]);
  }

  ghost(gh) {
    const d = BUILDINGS[gh.key], { q, Y } = this.tmp, pos = this.pos ||= new THREE.Vector3(), { parts, ghostMat } = this.models[gh.key];
    const c = this.ghosts[gh.key] ||= Object.entries(parts).map(([id, p]) => ({ id: +id, pivot: p.pivot, crowd: new Crowd(p.geo, ghostMat, 1, this.scene) }));
    pos.set(gh.x + d.w / 2, this.base({ ...gh, w: d.w, h: d.h }), gh.y + d.h / 2);
    this.put(c, 0, pos, q.setFromAxisAngle(Y, 0), 0.8, 0, [0, 0, 0, 0]);
  }

  /* ---------- Flat marks on top ---------- */

  marks(world, alpha, ui) {
    const g = this.g, k = this.cam.zoom, { view, shown } = this;
    g.setTransform(this.odpr, 0, 0, this.odpr, 0, 0); g.clearRect(0, 0, this.cw, this.ch);
    const s = clamp(k, 0.6, 1.5);
    for (const u of world.units) {
      const sel = ui.sel.has(u.id);
      if (!(sel || (u.hitAt && world.time - u.hitAt < 2.5)) || !view.has(u.x, u.y) || !shown(u)) continue;
      const man = u.d.cat === 'infantry', p = this.toScreen(lerp(u.px, u.x, alpha), lerp(u.py, u.y, alpha), man ? 0.55 : 0.62);
      this.bar(p.x, p.y, (man ? 18 : 36) * s, u.hp / u.max, sel && u.key === 'harvester' ? u.load / LOAD_MAX : -1);
    }
    for (const b of world.buildings) {
      if (!view.has(b.cx, b.cy, 3) || !shown(b)) continue;
      const sel = ui.selB === b.id;
      if (sel) this.brackets(b);
      if (sel || (b.hitAt && world.time - b.hitAt < 2.5) || b.repairing) { const p = this.toScreen(b.cx, b.cy, HEIGHT[b.key] + 0.4); this.bar(p.x, p.y, b.w * PX * 0.7 * k, b.hp / b.max, -1); }
      if (sel && b.rally) this.rally(b);
    }
    if (ui.ghost) this.ghostTiles(ui.ghost, world);
    if (ui.box) this.box(ui.box);
    if (this.showFps) {
      g.font = '600 13px sans-serif'; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(this.cw / 2 - 62, 6, 124, 22);
      g.fillStyle = this.fps > 45 ? '#9be36a' : this.fps > 28 ? '#ffb52e' : '#ff5a43'; g.textAlign = 'center'; g.fillText(`${Math.round(this.fps)} Bilder/s · Stufe ${this.level + 1}`, this.cw / 2, 21); g.textAlign = 'left';
    }
  }
  path(points) { const g = this.g; g.beginPath(); points.forEach(([x, y, z], i) => { const p = this.toScreen(x, y, z); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }); }
  brackets(b) {
    const g = this.g, l = 0.3;
    for (const [lw, col] of [[5, 'rgba(0,0,0,.45)'], [2.5, b.owner ? '#ff8f7a' : '#b9ff8a']]) {
      g.lineWidth = lw; g.strokeStyle = col;
      for (const [x, y, sx, sy] of [[b.x, b.y, 1, 1], [b.x + b.w, b.y, -1, 1], [b.x, b.y + b.h, 1, -1], [b.x + b.w, b.y + b.h, -1, -1]]) { this.path([[x + sx * l, y, 0.06], [x, y, 0.06], [x, y + sy * l, 0.06]]); g.stroke(); }
    }
  }
  bar(x, y, w, k, load) {
    const g = this.g;
    g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x - w / 2 - 1, y - 1, w + 2, 6);
    g.fillStyle = k > 0.6 ? '#7ddb52' : k > 0.3 ? '#f1c232' : '#ef4a35'; g.fillRect(x - w / 2, y, w * clamp(k, 0, 1), 4);
    if (load >= 0) { g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x - w / 2 - 1, y + 5, w + 2, 4); g.fillStyle = '#ffb52e'; g.fillRect(x - w / 2, y + 5, w * load, 3); }
  }
  rally(b) {
    const g = this.g, { x, y } = b.rally, p = this.toScreen(x, y), t = this.toScreen(x, y, 0.5), h = p.y - t.y;
    g.setLineDash([7, 7]); g.lineWidth = 2; g.strokeStyle = 'rgba(185,255,138,.7)'; this.path([[b.cx, b.y + b.h, 0.05], [x, y, 0.05]]); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#ddd'; g.fillRect(p.x - 1, t.y, 2, h); g.fillStyle = TEAMS[0].dot; g.beginPath(); g.moveTo(p.x + 1, t.y); g.lineTo(p.x + 1 + h * 0.6, t.y + h * 0.2); g.lineTo(p.x + 1, t.y + h * 0.45); g.fill();
  }
  ghostTiles(gh, world) {
    const g = this.g, d = BUILDINGS[gh.key], near = world.nearBase(0, gh.x, gh.y, d.w, d.h), e = 0.03;
    g.globalAlpha = 0.36;
    for (let j = gh.y; j < gh.y + d.h; j++) for (let i = gh.x; i < gh.x + d.w; i++) {
      g.fillStyle = near && world.tileOk(0, i, j) ? '#6dff5a' : '#ff3a24';
      this.path([[i + e, j + e], [i + 1 - e, j + e], [i + 1 - e, j + 1 - e], [i + e, j + 1 - e]]); g.fill();
    }
    g.globalAlpha = 1;
    if (!d.weapon) return;
    const r = WEAPONS[d.weapon].range;
    g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 2; g.setLineDash([10, 8]);
    this.path(Array.from({ length: 65 }, (_, i) => [gh.x + 0.5 + Math.cos(i / 64 * TAU) * r, gh.y + 0.5 + Math.sin(i / 64 * TAU) * r, 0.05])); g.stroke(); g.setLineDash([]);
  }
  box(b) {
    const g = this.g, x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1), w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
    g.fillStyle = 'rgba(185,255,138,.13)'; g.fillRect(x, y, w, h); g.strokeStyle = '#b9ff8a'; g.lineWidth = 1.5; g.strokeRect(x, y, w, h);
    if (w < 10 && h < 10) { g.beginPath(); g.arc(b.x1, b.y1, 30, 0, TAU); g.stroke(); }
  }
}
