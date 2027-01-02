import * as THREE from './vendor/three.module.min.js';
import { PX, clamp, dist } from './util.js';
import { BUILDINGS, TEAMS, UNITS } from './data.js';
import { GameMap, N, paintTerrain } from './map.js';
import { drawIcons, loadModels } from './models.js';
import { World } from './sim.js';
import { AI } from './ai.js';
import { Effects } from './fx.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { initAudio, pauseAudio, play, say, sound, syncMusic, titleMusic } from './audio.js';

const SEED = 7, STEP = 1 / 30;
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

class Game {
  constructor(renderer, terrain, icons) {
    this.sel = new Set(); this.selB = 0; this.ghost = null; this.box = null; this.marching = false;
    this.playing = false; this.noFog = true; this.acc = 0; this.ais = [];
    this.level = store.get('level', 'normal');
    sound.on = store.get('sound', '1') === '1';
    this.renderer = renderer; renderer.showFps = store.get('fps', '0') === '1';
    this.input = new Input(renderer.canvas, this);
    this.ui = new UI(this, icons, terrain);
    window.addEventListener('resize', () => this.renderer.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.suspend(); else pauseAudio(false); });
    document.addEventListener('pointerdown', initAudio, { capture: true });
    this.toTitle();
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  /* ---------- Game states ---------- */

  fresh() {
    this.world = new World(new GameMap(SEED));
    this.fx = new Effects();
    this.deselect(); this.ghost = null; this.box = null; this.acc = 0; this.ended = false;
  }

  /** Behind the title two computer armies fight for the ford. */
  toTitle() {
    this.fresh();
    this.playing = false; this.paused = false; this.noFog = true; this.demo = 0;
    const w = this.world;
    for (const pid of [0, 1]) w.setupBase(pid);
    this.ais = [];
    this.ui.show(false);
    this.renderer.resize();
    Object.assign(this.renderer.cam, { x: 29, y: 32, zoom: 1.25, yaw: 0, tilt: -0.1 });
    this.ui.title();
    titleMusic(true);
  }
  demoStep(dt) {
    const w = this.world;
    this.demo -= dt;
    if (this.demo <= 0 && w.units.length < 60) {
      this.demo = 7;
      for (const pid of [0, 1]) {
        const s = pid ? -1 : 1, list = ['tank', 'tank', 'rifle', 'rifle', 'rifle', 'rocket', 'rocket', w.random() < 0.5 ? 'heavy' : 'buggy', 'arty'];
        const group = list.map((k, i) => { const p = w.nearestFree(32 - s * (9 + (i % 3)), 32 + s * (4 + Math.floor(i / 3))); return w.addUnit(pid, k, p.x, p.y); });
        for (const u of group) u.a = u.ta = u.pa = u.pta = pid ? 2.6 : -0.5;
        w.orderMove(group, 32 + s * 6, 32 - s * 4, 'attackmove');
      }
    }
    for (const u of w.units) if (u.order.type === 'idle' && !u.target && w.random() < 0.01) w.orderMove([u], 32, 32, 'attackmove');
    const c = this.renderer.cam, t = this.renderer.time * 0.07;
    c.x = 29 + Math.cos(t) * 2; c.y = 32 + Math.sin(t * 1.3) * 1.5; c.yaw = Math.sin(t * 0.8) * 0.35; this.renderer.clampCam();
  }

  start() {
    this.fresh();
    titleMusic(false);
    const w = this.world;
    for (const pid of [0, 1]) w.setupBase(pid);
    this.ais = [new AI(w, 1, this.level)];
    w.updateFog();
    this.noFog = false; this.playing = true; this.paused = false;
    this.renderer.fogNow.fill(1);
    this.ui.overlay('');
    this.ui.show(true);
    this.renderer.resize();
    Object.assign(this.renderer.cam, { zoom: clamp(this.renderer.ch / (9 * PX), 0.6, 1.5), yaw: 0, tilt: 0 });
    this.goHome();
    say('Willkommen zurück, Commander.');
  }
  setLevel(k) { this.level = k; store.set('level', k); }
  toggleFps() { const r = this.renderer; r.showFps = !r.showFps; store.set('fps', r.showFps ? '1' : '0'); }
  toggleSound() { sound.on = !sound.on; store.set('sound', sound.on ? '1' : '0'); syncMusic(); }
  pause() { if (!this.playing || this.ended) return; this.paused = true; this.ui.pauseMenu(); }
  resume() { this.paused = false; this.ui.overlay(''); }
  suspend() { this.pause(); pauseAudio(true); }
  /** Back button of the phone. Returns false when the app may close. */
  back() {
    if (this.ghost) { this.ghost = null; return true; }
    if (!this.playing) return false;
    if (this.paused) this.resume(); else if (this.ended) this.toTitle(); else this.pause();
    return true;
  }
  goHome() {
    const b = this.world.buildings.find((o) => o.owner === 0 && o.key === 'yard') || this.world.buildings.find((o) => o.owner === 0);
    if (b) { Object.assign(this.renderer.cam, { x: b.cx + 1, y: b.cy, yaw: 0, tilt: 0 }); this.renderer.clampCam(); }
  }

  /* ---------- Selection and orders ---------- */

  deselect() { this.sel.clear(); this.selB = 0; this.marching = false; }
  selected() { return [...this.sel].map((id) => this.world.get(id)).filter(Boolean); }
  choose(units) {
    this.deselect();
    for (const u of units) this.sel.add(u.id);
    if (units.length) play('select');
  }
  selectArmy() {
    const army = this.world.units.filter((u) => u.owner === 0 && u.d.weapon);
    this.choose(army);
    if (!army.length) { play('deny'); this.ui.toast('Keine Kampfeinheiten'); }
  }
  selectBox(b) {
    const r = this.renderer, x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    let list = this.world.units.filter((u) => {
      if (u.owner !== 0) return false;
      const s = r.toScreen(u.x, u.y, 0.15), m = u.r * PX * r.cam.zoom * 0.7;
      return s.x > x0 - m && s.x < x1 + m && s.y > y0 - m && s.y < y1 + m;
    });
    if (list.some((u) => u.d.weapon)) list = list.filter((u) => u.d.weapon);
    if (list.length) this.choose(list);
  }

  tap(sx, sy) {
    const w = this.world, r = this.renderer, p = r.toWorld(sx, sy);
    if (this.ghost) { this.moveGhost(sx, sy); return; }
    const twice = this.lastTap && performance.now() - this.lastTap.t < 340 && Math.hypot(sx - this.lastTap.x, sy - this.lastTap.y) < 28;
    this.lastTap = { x: sx, y: sy, t: performance.now() };
    let hit = null, bd = 1e9;
    for (const u of w.units) {
      if (u.owner === 0 ? this.marching : !w.seenBy(0, u)) continue;
      const s = r.toScreen(u.x, u.y, 0.18), d = dist(sx, sy, s.x, s.y);
      if (d < Math.max((u.r + 0.12) * PX * r.cam.zoom, 20) && d < bd) { bd = d; hit = u; }
    }
    const wall = r.pickBuilding(sx, sy, w), b = wall && (wall.owner === 0 || wall.seen) ? wall : null;
    const units = this.selected(), fighters = units.filter((u) => u.d.weapon);

    if (hit && hit.owner === 0) {
      if (twice) {
        const v = this.renderer.view;
        this.choose(w.units.filter((u) => u.owner === 0 && u.key === hit.key && v.has(u.x, u.y, 0)));
      } else this.choose([hit]);
      return;
    }
    const foe = hit || (b && b.owner === 1 && b.seen ? b : null);
    if (foe) {
      if (fighters.length) {
        w.orderAttack(fighters, foe);
        play('order'); this.marching = false;
        this.fx.ping(foe.unit ? foe.x : foe.cx, foe.unit ? foe.y : foe.cy, '#ff5240');
      } else if (!foe.unit) { this.deselect(); this.selB = foe.id; play('select'); }
      return;
    }
    if (b && b.owner === 0 && !this.marching) {
      const harvesters = units.filter((u) => u.key === 'harvester');
      if (b.key === 'refinery' && harvesters.length) { w.orderReturn(harvesters); play('order'); return; }
      this.deselect(); this.selB = b.id; play('select');
      return;
    }
    if (units.length) {
      const harvesters = units.filter((u) => u.key === 'harvester'), i = clamp(p.y | 0, 0, N - 1) * N + clamp(p.x | 0, 0, N - 1);
      if (harvesters.length && w.map.ore[i] > 0 && w.explored[i]) { w.orderHarvest(harvesters, p.x, p.y); if (fighters.length) w.orderMove(fighters, p.x, p.y); } else w.orderMove(units, p.x, p.y, this.marching ? 'attackmove' : 'move');
      this.fx.ping(p.x, p.y, this.marching ? '#ff9a3a' : '#b9ff8a');
      this.marching = false;
      play('order');
      return;
    }
    const sb = this.selB && w.get(this.selB);
    if (sb && sb.owner === 0 && (sb.key === 'barracks' || sb.key === 'factory') && w.freeTile(p.x, p.y)) { sb.rally = { x: p.x, y: p.y }; play('order'); return; }
    this.deselect();
  }

  /* ---------- Placing buildings ---------- */

  startPlacing(key) {
    const w = this.world, c = this.renderer.cam, d = BUILDINGS[key];
    this.deselect();
    let best = null, bd = 1e9;
    for (let y = 1; y < N; y++) for (let x = 1; x < N; x++) {
      const k = dist(x + d.w / 2, y + d.h / 2, c.x, c.y);
      if (k < bd && w.canPlace(0, key, x, y) && this.roomy(x, y, d)) { bd = k; best = { key, x, y }; }
    }
    this.ghost = best || { key, x: Math.round(c.x), y: Math.round(c.y) };
    if (best && bd > 7) { c.x = best.x; c.y = best.y; this.renderer.clampCam(); }
  }
  roomy(x, y, d) {
    for (let j = y - 1; j <= y + d.h; j++) for (let i = x - 1; i <= x + d.w; i++) if (i >= 0 && j >= 0 && i < N && j < N && this.world.bgrid[j * N + i]) return false;
    return true;
  }
  overGhost(sx, sy) {
    const p = this.renderer.toWorld(sx, sy), g = this.ghost, d = BUILDINGS[g.key];
    return p.x > g.x - 0.7 && p.y > g.y - 0.7 && p.x < g.x + d.w + 0.7 && p.y < g.y + d.h + 0.7;
  }
  moveGhost(sx, sy) {
    const p = this.renderer.toWorld(sx, sy), d = BUILDINGS[this.ghost.key];
    this.ghost.x = clamp(Math.round(p.x - d.w / 2), 1, N - 1 - d.w);
    this.ghost.y = clamp(Math.round(p.y - d.h / 2), 1, N - 1 - d.h);
    this.ui.placebar();
  }
  confirmPlace() {
    const g = this.ghost;
    if (this.world.place(0, g.x, g.y)) this.ghost = null;
    else { play('deny'); this.ui.toast('Hier geht es nicht'); }
  }

  /* ---------- What the simulation reports ---------- */

  hear(name, x, y, vol = 1) {
    const r = this.renderer, c = r.cam, s = r.toScreen(x, y), dx = s.x / r.cw - 0.5, dy = s.y / r.ch - 0.5;
    const far = Math.max(Math.abs(dx), Math.abs(dy)), quiet = this.playing ? 1 : 0.35;
    if (this.playing && !this.world.visible[(y | 0) * N + (x | 0)]) return;
    play(name, vol * quiet * clamp(1.25 - far, 0, 1) * clamp(0.6 + c.zoom * 0.5, 0.5, 1.1), clamp(dx, -0.8, 0.8));
  }
  sees(x, y) { return this.noFog || !!this.world.visible[clamp(y | 0, 0, N - 1) * N + clamp(x | 0, 0, N - 1)]; }

  onEvent(e) {
    const { fx, ui, world: w } = this, mine = e.pid === 0 && this.playing;
    switch (e.type) {
      case 'fire': {
        const k = e.w.kind;
        if (k === 'bullet') { if (this.sees(e.x, e.y) || this.sees(e.tx, e.ty)) { fx.flash(e.x, e.y, 0.28, 0.35, 0.06); fx.bullet(e.x, e.y, e.tx, e.ty); } } else if (this.sees(e.x, e.y)) {
          fx.flash(e.x, e.y, 0.32, k === 'rocket' ? 0.5 : 0.85); fx.smoke(e.x, e.y, 0.3, k === 'arc' ? 0.8 : 0.45, 0.8, 'white', 0.4);
          if (k === 'arc') fx.smoke(e.x, e.y, 0.1, 1, 1, 'dust', 0.35);
        }
        this.hear(e.w.sound, e.x, e.y, k === 'bullet' ? 0.7 : 0.8);
        break;
      }
      case 'impact':
        if (this.sees(e.x, e.y)) fx.explosion(e.x, e.y, e.w.kind === 'arc' ? 1.25 : e.big ? 0.75 : 0.5);
        this.hear(e.big ? 'boom' : 'hit', e.x, e.y, e.big ? 0.8 : 0.6);
        break;
      case 'dead': {
        const { u } = e;
        if (this.sees(u.x, u.y)) {
          if (u.d.cat === 'infantry') { fx.smoke(u.x, u.y, 0.1, 0.5, 0.7, 'dust', 0.5); fx.debris(u.x, u.y, 3, 1, TEAMS[u.owner].dark); fx.decal(u.x, u.y, 0.45, 0.4); } else {
            const s = u.key === 'heavy' || u.key === 'harvester' ? 1.9 : 1.4;
            fx.explosion(u.x, u.y, s, 0.3); fx.debris(u.x, u.y, 12, 2.4, TEAMS[u.owner].hull); fx.debris(u.x, u.y, 8, 2, '#2a2b28');
            if (this.renderer.view && this.renderer.view.has(u.x, u.y, 0)) fx.shake = Math.max(fx.shake, 0.5);
          }
        }
        this.hear(u.d.cat === 'infantry' ? 'die' : 'boom', u.x, u.y, u.d.cat === 'infantry' ? 0.6 : 1);
        if (u.owner === 0 && u.key === 'harvester' && this.playing) { ui.toast('Sammler verloren', 'bad'); say('Sammler verloren.'); }
        break;
      }
      case 'squash': this.hear('squash', e.u.x, e.u.y); break;
      case 'razed': {
        const { b } = e;
        if (this.sees(b.cx, b.cy) || b.owner === 0) {
          for (let i = 0; i < b.w * b.h; i++) setTimeout(() => fx.explosion(b.x + Math.random() * b.w, b.y + Math.random() * b.h, 1.3 + Math.random() * 0.8, 0.3), i * 70);
          fx.debris(b.cx, b.cy, 14 + b.w * b.h * 3, 3.4, '#8f8c80'); fx.debris(b.cx, b.cy, 10, 3, TEAMS[b.owner].main);
          for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) fx.decal(b.x + i + 0.5, b.y + j + 0.5, 1.9, 0.85);
          if (this.renderer.view && this.renderer.view.has(b.cx, b.cy, 1)) fx.shake = 1.3;
        }
        this.hear('collapse', b.cx, b.cy);
        if (!this.playing) break;
        ui.toast(`${b.d.name} ${b.owner ? 'des Gegners ' : ''}zerstört`, b.owner ? 'good' : 'bad');
        say(b.owner ? 'Gegnerisches Gebäude zerstört.' : `${b.d.name} verloren.`);
        break;
      }
      case 'placed':
        for (let i = 0; i < 10; i++) if (this.sees(e.b.cx, e.b.cy)) fx.smoke(e.b.x + Math.random() * e.b.w, e.b.y + e.b.h - Math.random() * 0.4, 0, 1, 1.1, 'dust', 0.5);
        this.hear('place', e.b.cx, e.b.cy);
        break;
      case 'sold': if (e.b.owner === 0) { play('place'); fx.explosion(e.b.cx, e.b.cy, 0.8); } break;
      case 'mine': if (this.sees(e.x, e.y)) { fx.smoke(e.x + Math.cos(e.a) * 0.6, e.y + Math.sin(e.a) * 0.6, 0.05, 0.4, 0.7, 'dust', 0.45); fx.sparks(e.x + Math.cos(e.a) * 0.6, e.y + Math.sin(e.a) * 0.6, 0.1, 2, 1); } break;
      case 'ready': if (mine) { play('ready'); say('Bau abgeschlossen.'); ui.toast(`${BUILDINGS[e.key].name} fertig`, 'good'); } break;
      case 'unit': if (mine) { play('ready', 0.6); ui.toast(`${UNITS[e.key].name} bereit`); } break;
      case 'funds': if (mine) { play('deny'); ui.toast('Nicht genug Geld', 'bad'); say('Nicht genug Geld.'); } break;
      case 'spotted': if (this.playing && e.b.owner === 1 && !this.spotted) { this.spotted = true; ui.toast('Gegnerische Basis entdeckt'); say('Gegnerische Basis entdeckt.'); ui.ping(e.b.cx, e.b.cy); } break;
      case 'basehit': case 'harvhit': {
        for (const ai of this.ais) if (ai.pid === e.pid) ai.alarm(e.by.cx ?? e.by.x ?? e.x, e.by.cy ?? e.by.y ?? e.y);
        if (mine && w.time - (this.warned ?? -99) > 14) {
          this.warned = w.time;
          const base = e.type === 'basehit';
          play('alarm'); ui.ping(e.x, e.y);
          ui.toast(base ? 'Deine Basis wird angegriffen!' : 'Dein Sammler wird angegriffen!', 'bad');
          say(base ? 'Warnung. Unsere Basis wird angegriffen.' : 'Sammler unter Beschuss.');
        }
        break;
      }
      case 'end':
        if (!this.playing) break;
        this.ended = true;
        play(e.winner === 0 ? 'win' : 'lose'); say(e.winner === 0 ? 'Mission erfüllt.' : 'Mission gescheitert.');
        setTimeout(() => { if (this.ended) { this.ui.result(e.winner === 0, w); } }, 2600);
        break;
    }
  }

  /** Smoke from chimneys, damaged buildings, rockets and vehicles. */
  ambient(dt) {
    const { world: w, fx } = this, v = this.renderer.view;
    if (!v) return;
    const chance = (rate) => Math.random() < rate * dt;
    for (const b of w.buildings) {
      if (!v.has(b.cx, b.cy, 3) || !(b.owner === 0 || this.sees(b.cx, b.cy)) || w.time - b.born < 1.5) continue;
      if (b.key === 'power' && chance(2.4)) fx.smoke(b.x + 1.4, b.y + 0.64 + (Math.random() < 0.5 ? 0.82 : 0), 1.2, 0.55, 2.4, 'white', 0.38);
      if (b.key === 'refinery' && chance(3)) fx.smoke(b.x + 2.46, b.y + 0.62, 1.5, 0.4, 2.2, 'smoke', 0.45);
      if (b.key === 'factory' && w.players[b.owner].queue.vehicle.length && chance(4)) fx.smoke(b.x + 2.58, b.y + 0.42, 1.35, 0.4, 1.8, 'smoke', 0.45);
      const k = b.hp / b.max;
      if (k < 0.55) {
        const fire = (i) => [b.x + 0.5 + ((b.id * 37 + i * 53) % 100) / 100 * (b.w - 1), b.y + 0.3 + ((b.id * 71 + i * 29) % 100) / 100 * (b.h - 0.6)];
        for (let i = 0; i < (k < 0.28 ? 3 : 1); i++) {
          const [x, y] = fire(i);
          if (chance(14)) fx.flame(x, y, 0.6);
          if (chance(5)) fx.smoke(x, y, 0.7, 0.7, 2);
        }
      }
    }
    for (const u of w.units) {
      if (!v.has(u.x, u.y) || !(u.owner === 0 || this.sees(u.x, u.y)) || u.d.cat === 'infantry') continue;
      if (u.v > 0.5 && chance(3)) fx.smoke(u.x - Math.cos(u.a) * 0.45, u.y - Math.sin(u.a) * 0.45, 0, 0.4, 0.8, 'dust', 0.3);
      if (u.hp < u.max * 0.4 && chance(6)) fx.smoke(u.x, u.y, 0.35, 0.45, 1.3);
    }
    for (const s of w.shots) if (s.kind === 'rocket' && this.sees(s.x, s.y)) fx.smoke(s.x, s.y, 0.32, 0.2, 0.7, 'white', 0.55);
  }

  loop(t) {
    requestAnimationFrame((n) => this.loop(n));
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    if (!this.paused) {
      this.acc += dt;
      for (let i = 0; this.acc >= STEP && i < 4; i++) {
        this.acc -= STEP;
        if (this.playing) { if (!this.ended) for (const ai of this.ais) ai.step(STEP); } else this.demoStep(STEP);
        this.world.step(STEP);
        if (this.world.events.length) { const ev = this.world.events; this.world.events = []; for (const e of ev) this.onEvent(e); }
      }
      if (this.acc > STEP) this.acc = 0;
      this.ambient(dt);
      this.fx.step(dt);
    }
    if (this.playing) this.input.step(dt);
    for (const id of this.sel) if (!this.world.get(id)) this.sel.delete(id);
    if (this.selB && !this.world.get(this.selB)) this.selB = 0;
    this.renderer.frame(this.world, this.fx, clamp(this.acc / STEP, 0, 1), dt, this);
    if (this.playing && !this.paused) this.ui.step(dt);
  }
}

async function boot() {
  const overlay = document.getElementById('overlay');
  overlay.className = 'show';
  overlay.innerHTML = '<div class="loading"><h1>The Game</h1><div><i></i></div></div>';
  const bar = overlay.querySelector('i'), progress = (p) => { bar.style.width = `${Math.round(p * 100)}%`; };
  const canvas = document.getElementById('view');
  let gl;
  try { gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); } catch {
    overlay.textContent = 'Dieses Gerät kann keine 3D-Grafik anzeigen (WebGL 2 fehlt).';
    return;
  }
  const map = new GameMap(SEED);
  const terrain = await paintTerrain(map, 64, (p) => progress(p * 0.65));
  const models = await loadModels((p) => progress(0.65 + p * 0.25));
  const icons = drawIcons(gl, models);
  progress(0.95);
  await new Promise((r) => setTimeout(r));
  window.game = new Game(new Renderer(canvas, document.getElementById('over'), gl, models, terrain, map), terrain, icons);
}
boot();
