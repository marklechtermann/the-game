import { angleDiff, clamp, dist, rng, turnTowards } from './util.js';
import { BUILDINGS, LOAD_MAX, PRODUCER, UNITS, WEAPONS } from './data.js';
import { N, T } from './map.js';
import { findPath, lineClear } from './path.js';

// The simulation. It knows nothing about drawing, sound or touch: everything worth showing is
// reported through `events`, which the client empties every frame.

const LOW_FUNDS_NOTE = 12;

export class World {
  constructor(map, startCredits = 5000) {
    this.map = map;
    this.time = 0;
    this.tick = 0;
    this.nextId = 1;
    this.units = [];
    this.buildings = [];
    this.shots = [];
    this.events = [];
    this.byId = new Map();
    this.random = rng(map.seed + 99);
    this.blocked = new Uint8Array(N * N);
    this.bgrid = new Int32Array(N * N);
    this.crowd = new Float32Array(N * N);
    this.region = new Int32Array(N * N);
    this.regionDirty = true;
    this.visible = new Uint8Array(N * N);
    this.explored = new Uint8Array(N * N);
    this.pathBudget = 0;
    this.winner = -1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (map.solid(x, y)) this.blocked[y * N + x] = 1;
    this.players = [0, 1].map((id) => ({
      id, credits: startCredits, made: 0, used: 0, income: 1, buildRate: 1, lastHit: -99, lastNote: -99, lastMine: -99,
      queue: { building: [], infantry: [], vehicle: [] },
      stats: { built: 0, lost: 0, killed: 0, razed: 0, mined: 0 },
    }));
  }

  emit(type, data) { this.events.push({ type, ...data }); }

  /* ---------- Setup and lookup ---------- */

  setupBase(pid) {
    const s = this.map.starts[pid], dir = pid === 0 ? 1 : -1;
    const yard = this.addBuilding(pid, 'yard', Math.round(s.x - 1.5), Math.round(s.y - 1.5), true);
    const spots = [['tank', 3.4, -2], ['tank', 3.4, 0.2], ['rifle', 2.6, -3.4], ['rifle', 3.3, -3.6], ['rifle', 4, -3.3], ['buggy', 5, -1.2]];
    for (const [key, dx, dy] of spots) {
      const u = this.addUnit(pid, key, s.x + dx * dir, s.y + dy * dir);
      u.a = u.ta = pid === 0 ? -0.7 : 2.4;
    }
    return yard;
  }

  get(id) { return this.byId.get(id); }

  addUnit(pid, key, x, y) {
    const d = UNITS[key];
    const u = {
      id: this.nextId++, unit: true, key, d, owner: pid, x, y, px: x, py: y, a: 0, pa: 0, ta: 0, pta: 0, v: 0,
      hp: d.hp, max: d.hp, r: d.r, order: { type: 'idle' }, path: null, pi: 0, cool: 0, target: 0, scan: this.random() * 0.3,
      home: null, stuck: 0, mark: { x, y, t: 0 }, recoil: 0, load: 0, hstate: '', wait: 0, walk: 0, flash: 0, repath: 0,
    };
    this.units.push(u);
    this.byId.set(u.id, u);
    return u;
  }

  addBuilding(pid, key, x, y, instant = false) {
    const d = BUILDINGS[key];
    const b = {
      id: this.nextId++, unit: false, key, d, owner: pid, x, y, w: d.w, h: d.h, cx: x + d.w / 2, cy: y + d.h / 2,
      hp: d.hp, max: d.hp, born: instant ? -10 : this.time, a: 0, ta: pid === 0 ? -0.8 : 2.3, pta: 0, cool: 0, target: 0, scan: 0,
      recoil: 0, repairing: false, rally: null, flash: 0, seen: pid === 0, door: 0, dock: 0,
    };
    b.pta = b.ta;
    this.buildings.push(b);
    this.byId.set(b.id, b);
    for (let j = y; j < y + d.h; j++) for (let i = x; i < x + d.w; i++) { this.blocked[j * N + i] = 1; this.bgrid[j * N + i] = b.id; }
    this.regionDirty = true;
    this.updatePower();
    if (key === 'refinery' && !instant) {
      const p = this.dockOf(b);
      const h = this.addUnit(pid, 'harvester', p.x, p.y);
      h.a = h.ta = Math.PI / 2;
    }
    return b;
  }

  has(pid, key) { return this.buildings.some((b) => b.owner === pid && b.key === key); }
  count(pid, key) { let n = 0; for (const b of this.buildings) if (b.owner === pid && b.key === key) n++; return n; }

  updatePower() {
    for (const p of this.players) { p.made = 0; p.used = 0; }
    for (const b of this.buildings) {
      const p = this.players[b.owner];
      if (b.d.power > 0) p.made += b.d.power; else p.used -= b.d.power;
    }
  }
  lowPower(pid) { const p = this.players[pid]; return p.used > p.made; }

  freeTile(x, y) { return x >= 0 && y >= 0 && x < N && y < N && !this.blocked[(y | 0) * N + (x | 0)]; }

  /* ---------- Construction ---------- */

  /** Can this building stand here? Base buildings must be near another building of the player. */
  canPlace(pid, key, x, y) {
    const d = BUILDINGS[key];
    if (x < 1 || y < 1 || x + d.w > N - 1 || y + d.h > N - 1) return false;
    for (let j = y; j < y + d.h; j++) for (let i = x; i < x + d.w; i++) if (!this.tileOk(pid, i, j)) return false;
    return this.nearBase(pid, x, y, d.w, d.h);
  }
  tileOk(pid, i, j) {
    if (i < 0 || j < 0 || i >= N || j >= N) return false;
    const k = j * N + i;
    if (this.blocked[k] || this.map.type[k] !== T.GROUND || this.map.ore[k] > 0) return false;
    if (pid === 0 && !this.explored[k]) return false;
    return !this.units.some((u) => u.owner !== pid && u.x > i - 0.3 && u.x < i + 1.3 && u.y > j - 0.3 && u.y < j + 1.3);
  }
  nearBase(pid, x, y, w, h) {
    return this.buildings.some((b) => b.owner === pid
      && Math.max(b.x - (x + w), x - (b.x + b.w)) <= 3 && Math.max(b.y - (y + h), y - (b.y + b.h)) <= 3);
  }

  available(pid, key) {
    const u = UNITS[key], d = u || BUILDINGS[key];
    const cat = u ? u.cat : 'building';
    return this.has(pid, PRODUCER[cat]) && (!d.needs || this.has(pid, d.needs));
  }

  enqueue(pid, key) {
    if (!this.available(pid, key)) return false;
    const u = UNITS[key], cat = u ? u.cat : 'building';
    const q = this.players[pid].queue[cat];
    if (cat === 'building' ? q.length >= 1 : q.length >= 12) return false;
    q.push({ key, paid: 0, done: 0, ready: false });
    return true;
  }
  cancel(pid, key) {
    const u = UNITS[key], q = this.players[pid].queue[u ? u.cat : 'building'];
    for (let i = q.length - 1; i >= 0; i--) {
      if (q[i].key === key) { this.players[pid].credits += q[i].paid; q.splice(i, 1); return true; }
    }
    return false;
  }
  place(pid, x, y) {
    const q = this.players[pid].queue.building, item = q[0];
    if (!item || !item.ready || !this.canPlace(pid, item.key, x, y)) return null;
    q.shift();
    const b = this.addBuilding(pid, item.key, x, y);
    this.players[pid].stats.built++;
    this.emit('placed', { b });
    return b;
  }

  sell(b) {
    this.players[b.owner].credits += Math.round(b.d.cost * 0.5 * (b.hp / b.max));
    this.emit('sold', { b });
    this.removeBuilding(b);
  }

  removeBuilding(b) {
    b.hp = 0;
    this.byId.delete(b.id);
    this.buildings = this.buildings.filter((o) => o !== b);
    for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) { this.blocked[j * N + i] = 0; this.bgrid[j * N + i] = 0; }
    this.regionDirty = true;
    this.updatePower();
    // Production without its building is refunded.
    const p = this.players[b.owner];
    for (const cat of Object.keys(PRODUCER)) {
      if (this.has(b.owner, PRODUCER[cat])) continue;
      for (const it of p.queue[cat]) p.credits += it.paid;
      p.queue[cat] = [];
    }
  }

  produce(pid, dt) {
    const p = this.players[pid];
    const powerRate = p.used > p.made ? clamp(p.made / p.used, 0.3, 1) * 0.7 : 1;
    for (const cat of Object.keys(PRODUCER)) {
      const q = p.queue[cat], item = q[0];
      if (!item || item.ready) continue;
      const d = UNITS[item.key] || BUILDINGS[item.key];
      const sites = this.count(pid, PRODUCER[cat]);
      if (!sites) continue;
      const step = Math.min(1 - item.done, dt / d.time * powerRate * (1 + (sites - 1) * 0.5) * p.buildRate);
      const price = step * d.cost;
      if (p.credits < price) {
        if (this.time - p.lastNote > LOW_FUNDS_NOTE) { p.lastNote = this.time; this.emit('funds', { pid }); }
        continue;
      }
      p.credits -= price;
      item.paid += price;
      item.done += step;
      if (item.done < 0.9999) continue;
      if (cat === 'building') {
        item.ready = true;
        this.emit('ready', { pid, key: item.key });
      } else if (this.deliver(pid, cat, item.key)) q.shift();
    }
  }

  deliver(pid, cat, key) {
    const sites = this.buildings.filter((b) => b.owner === pid && b.key === PRODUCER[cat]);
    const b = sites.find((s) => s.primary) || sites[sites.length - 1];
    const exit = this.nearestFree(b.cx, b.y + b.h + 0.5);
    if (!exit) return false;
    const u = this.addUnit(pid, key, exit.x, exit.y);
    u.a = u.ta = u.pa = u.pta = Math.PI / 2;
    b.door = 1.6;
    this.players[pid].stats.built++;
    if (key === 'harvester') u.order = { type: 'harvest' };
    else {
      const rally = b.rally || { x: b.cx + (this.random() - 0.5) * 3, y: b.y + b.h + 2 + this.random() * 1.2 };
      this.orderMove([u], rally.x, rally.y);
    }
    this.emit('unit', { pid, key, x: u.x, y: u.y });
    return true;
  }

  /* ---------- Orders ---------- */

  nearestFree(x, y, region = 0) {
    let best = null, bd = 1e9;
    const cx = Math.floor(x), cy = Math.floor(y);
    for (let r = 0; r < 14; r++) {
      for (let j = cy - r; j <= cy + r; j++) {
        for (let i = cx - r; i <= cx + r; i++) {
          if (Math.max(Math.abs(i - cx), Math.abs(j - cy)) !== r || !this.freeTile(i, j)) continue;
          if (region && this.region[j * N + i] !== region) continue;
          const d = dist(i + 0.5, j + 0.5, x, y);
          if (d < bd) { bd = d; best = { x: i + 0.5, y: j + 0.5 }; }
        }
      }
      if (best && bd <= r) return best;
    }
    return best;
  }

  /** Sends a group to a place. Every unit gets its own spot around the target. */
  orderMove(units, x, y, type = 'move') {
    if (!units.length) return;
    const region = this.regionAt(units[0].x, units[0].y);
    const first = this.nearestFree(x, y, region);
    if (!first) return;
    const exact = this.freeTile(x, y) && this.regionAt(x, y) === region;
    const slots = [];
    const cx = Math.floor(first.x), cy = Math.floor(first.y);
    let need = 0;
    for (const u of units) need += u.d.cat === 'infantry' ? 0.25 : 1;
    for (let r = 0; r < 12 && slots.length < need + 0.01; r++) {
      for (let j = cy - r; j <= cy + r; j++) {
        for (let i = cx - r; i <= cx + r; i++) {
          if (Math.max(Math.abs(i - cx), Math.abs(j - cy)) === r && this.freeTile(i, j) && this.region[j * N + i] === region) slots.push({ x: i + 0.5, y: j + 0.5, free: 1 });
        }
      }
    }
    slots.sort((a, b) => dist(a.x, a.y, first.x, first.y) - dist(b.x, b.y, first.x, first.y));
    const sorted = [...units].sort((a, b) => b.r - a.r || dist(a.x, a.y, x, y) - dist(b.x, b.y, x, y));
    for (const u of sorted) {
      const size = u.d.cat === 'infantry' ? 0.25 : 1;
      const s = slots.find((o) => o.free >= size) || slots[slots.length - 1] || first;
      let tx = s.x, ty = s.y;
      if (size < 1) {
        const k = Math.round((1 - s.free) * 4);
        tx += (k % 2 ? 0.24 : -0.24); ty += (k > 1 ? 0.24 : -0.24);
      } else if (units.length === 1 && exact) { tx = x; ty = y; }
      s.free -= size;
      u.order = { type, x: tx, y: ty };
      u.target = 0; u.home = null; u.hstate = ''; u.stuck = 0;
      this.route(u, tx, ty, 0);
    }
  }
  orderAttack(units, target) {
    for (const u of units) {
      if (!u.d.weapon) continue;
      u.order = { type: 'attack', id: target.id };
      u.target = target.id; u.home = null; u.path = null; u.repath = 0;
    }
  }
  orderHarvest(units, x, y) {
    for (const u of units) {
      if (u.key !== 'harvester') continue;
      u.order = { type: 'harvest' }; u.hstate = ''; u.path = null;
      u.field = x === undefined ? null : { x, y };
    }
  }
  orderReturn(units) {
    for (const u of units) if (u.key === 'harvester') { u.order = { type: 'harvest' }; u.hstate = 'return'; u.path = null; }
  }
  orderStop(units) {
    for (const u of units) { u.order = { type: 'idle' }; u.path = null; u.target = 0; u.home = null; u.hstate = ''; }
  }

  /* ---------- Movement ---------- */

  regionAt(x, y) {
    if (this.regionDirty) this.labelRegions();
    const r = this.region[(y | 0) * N + (x | 0)];
    if (r) return r;
    const f = this.nearestFree(x, y);
    return f ? this.region[(f.y | 0) * N + (f.x | 0)] : 0;
  }
  labelRegions() {
    this.regionDirty = false;
    this.region.fill(0);
    let label = 0;
    const stack = [];
    for (let s = 0; s < N * N; s++) {
      if (this.blocked[s] || this.region[s]) continue;
      this.region[s] = ++label;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop(), x = i % N;
        for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, i - N, i + N]) {
          if (j >= 0 && j < N * N && !this.blocked[j] && !this.region[j]) { this.region[j] = label; stack.push(j); }
        }
      }
    }
  }

  route(u, tx, ty, goalR) {
    u.goal = { x: tx, y: ty, r: goalR };
    u.mark = { x: u.x, y: u.y, t: this.time };
    if (goalR < 0.7 && lineClear(this.blocked, u.x, u.y, tx, ty, Math.min(0.45, u.r))) { u.path = [[tx, ty]]; u.pi = 0; u.pending = false; return; }
    u.pending = true; // searched in step(), a few per tick
  }
  search(u) {
    u.pending = false;
    const g = u.goal;
    const from = this.freeTile(u.x, u.y) ? u : this.nearestFree(u.x, u.y);
    u.path = from && findPath(this.blocked, this.crowd, from.x, from.y, g.x, g.y, g.r, Math.min(0.45, u.r));
    u.pi = 0;
  }

  /** Follows the path. Returns true when there is nothing left to follow. */
  drive(u, dt) {
    const d = u.d;
    if (u.pending) return false;
    if (!u.path || u.pi >= u.path.length) { u.v = 0; return true; }
    const p = u.path[u.pi], last = u.pi === u.path.length - 1;
    const dx = p[0] - u.x, dy = p[1] - u.y, len = Math.hypot(dx, dy);
    if (len < (last ? 0.1 : 0.32)) {
      u.pi++;
      if (last) { u.path = null; u.v = 0; return true; }
      return false;
    }
    const want = Math.atan2(dy, dx);
    u.a = turnTowards(u.a, want, d.turn * dt);
    const off = Math.abs(angleDiff(u.a, want));
    const goal = d.speed * (off < 0.4 ? 1 : off < 1 ? 0.35 : 0);
    u.v += clamp(goal - u.v, -8 * dt, 4 * dt);
    const dir = off < 0.5 ? want : u.a, step = Math.min(u.v * dt, len);
    u.x += Math.cos(dir) * step;
    u.y += Math.sin(dir) * step;
    u.walk += step;
    // No progress for a while: look for a way around, and in the end accept the place.
    if (this.time - u.mark.t > 0.7) {
      const moved = dist(u.x, u.y, u.mark.x, u.mark.y);
      u.mark = { x: u.x, y: u.y, t: this.time };
      if (moved < d.speed * 0.2) {
        u.stuck++;
        const end = u.path[u.path.length - 1], left = dist(u.x, u.y, end[0], end[1]);
        if (u.stuck > 1 && left < 1.6 || u.stuck > 9) { u.stuck = 0; u.path = null; u.v = 0; return true; }
        if (u.stuck % 2 === 0) this.route(u, u.goal.x, u.goal.y, u.goal.r);
      } else if (u.stuck) u.stuck--;
    }
    return false;
  }

  separate() {
    const cells = this.cells || (this.cells = new Map());
    cells.clear();
    for (const u of this.units) {
      const k = (u.y | 0) * N + (u.x | 0);
      const c = cells.get(k);
      if (c) c.push(u); else cells.set(k, [u]);
    }
    const dead = [];
    for (const a of this.units) {
      const ax = a.x | 0, ay = a.y | 0;
      for (let j = ay - 1; j <= ay + 1; j++) {
        for (let i = ax - 1; i <= ax + 1; i++) {
          const c = cells.get(j * N + i);
          if (!c) continue;
          for (const b of c) {
            if (b.id <= a.id) continue;
            let dx = b.x - a.x, dy = b.y - a.y;
            let d = Math.hypot(dx, dy);
            const min = a.r + b.r;
            if (d >= min) continue;
            if (a.owner !== b.owner) {
              const [big, small] = a.d.crush ? [a, b] : [b, a];
              if (big.d.crush && small.d.cat === 'infantry') {
                if (big.v > 0.4 && d < big.r + 0.05) dead.push([small, big]);
                continue;
              }
            }
            if (d < 0.001) { dx = 0.01 * (a.id % 2 ? 1 : -1); dy = 0.01; d = 0.014; }
            const push = (min - d) * 0.5, nx = dx / d, ny = dy / d;
            const am = a.v > 0.05, bm = b.v > 0.05;
            let wa = am === bm ? 0.5 : am ? 0.25 : 0.75;
            if (a.hstate === 'unload') wa = 0; else if (b.hstate === 'unload') wa = 1;
            if (a.d.cat !== b.d.cat) wa = a.d.cat === 'infantry' ? 0.9 : 0.1;
            a.x -= nx * push * wa; a.y -= ny * push * wa;
            b.x += nx * push * (1 - wa); b.y += ny * push * (1 - wa);
            // Keep to the right when two units meet head on.
            if (am) { a.x += -ny * push * 0.35; a.y += nx * push * 0.35; }
            if (bm) { b.x += ny * push * 0.35; b.y -= nx * push * 0.35; }
          }
        }
      }
    }
    for (const [victim, by] of dead) if (victim.hp > 0) { this.emit('squash', { u: victim }); this.hurt(victim, 999, by); }
    for (const u of this.units) this.keepOffWalls(u);
  }

  keepOffWalls(u) {
    u.x = clamp(u.x, 0.3, N - 0.3); u.y = clamp(u.y, 0.3, N - 0.3);
    if (this.freeTile(u.x, u.y)) {
      const r = Math.min(u.r, 0.4), cx = u.x | 0, cy = u.y | 0;
      if (!this.freeTile(cx - 1, cy) && u.x - cx < r) u.x = cx + r;
      if (!this.freeTile(cx + 1, cy) && cx + 1 - u.x < r) u.x = cx + 1 - r;
      if (!this.freeTile(cx, cy - 1) && u.y - cy < r) u.y = cy + r;
      if (!this.freeTile(cx, cy + 1) && cy + 1 - u.y < r) u.y = cy + 1 - r;
      return;
    }
    const f = this.nearestFree(u.x, u.y);
    if (!f) return;
    const d = dist(f.x, f.y, u.x, u.y), s = Math.min(1, 0.12 / d);
    u.x += (f.x - u.x) * s; u.y += (f.y - u.y) * s;
  }

  /* ---------- Combat ---------- */

  /** Distance from a point to the edge of a target. */
  gap(x, y, t) {
    if (t.unit) return Math.max(0, dist(x, y, t.x, t.y) - t.r * 0.5);
    return Math.hypot(Math.max(t.x - x, 0, x - t.x - t.w), Math.max(t.y - y, 0, y - t.y - t.h));
  }
  center(t) { return t.unit ? t : { x: t.cx, y: t.cy }; }
  seenBy(pid, t) {
    if (pid !== 0) return true;
    if (t.unit) return !!this.visible[(t.y | 0) * N + (t.x | 0)];
    for (let j = t.y; j < t.y + t.h; j++) for (let i = t.x; i < t.x + t.w; i++) if (this.visible[j * N + i]) return true;
    return false;
  }

  findTarget(me, x, y, range, wantBuildings) {
    const w = WEAPONS[me.d.weapon];
    let best = null, score = -1e9;
    for (const t of this.units) {
      if (t.owner === me.owner || t.hp <= 0) continue;
      const g = this.gap(x, y, t);
      if (g > range || (w.min && g < w.min) || !this.seenBy(me.owner, t)) continue;
      const s = w.vs[t.d.armor] * 3 - g + (t.d.weapon ? 2 : 0) + (1 - t.hp / t.max);
      if (s > score) { score = s; best = t; }
    }
    for (const t of this.buildings) {
      if (t.owner === me.owner || (!t.d.weapon && !wantBuildings)) continue;
      const g = this.gap(x, y, t);
      if (g > range || (w.min && g < w.min) || !this.seenBy(me.owner, t)) continue;
      const s = w.vs.building * 3 - g + (t.d.weapon ? 2 : -6);
      if (s > score) { score = s; best = t; }
    }
    return best;
  }

  /** Aims at the target and fires when possible. */
  aimAndFire(me, t, dt) {
    const w = WEAPONS[me.d.weapon], x = me.unit ? me.x : me.cx, y = me.unit ? me.y : me.cy, c = this.center(t);
    const want = Math.atan2(c.y - y, c.x - x);
    if (me.d.turret) me.ta = turnTowards(me.ta, want, me.d.turret * dt);
    else if (me.v < 0.05) { me.a = turnTowards(me.a, want, me.d.turn * dt); me.ta = me.a; }
    const facing = me.d.turret ? me.ta : me.a;
    const g = this.gap(x, y, t);
    if (me.cool > 0 || g > w.range || (w.min && g < w.min) || Math.abs(angleDiff(facing, want)) > 0.18) return;
    if (!me.d.turret && me.v > 0.05) return;
    me.cool = w.cooldown * (0.92 + this.random() * 0.16);
    me.recoil = 1;
    this.fire(me, w, t, x, y, facing);
  }

  fire(me, w, t, x, y, a) {
    const c = this.center(t);
    const reach = me.unit ? (me.d.cat === 'infantry' ? 0.28 : me.key === 'buggy' ? 0.35 : 0.75) : 0.8;
    const from = { x: x + Math.cos(a) * reach, y: y + Math.sin(a) * reach };
    this.emit('fire', { me, w, x: from.x, y: from.y, a, tx: c.x, ty: c.y });
    if (w.kind === 'bullet') {
      this.hurt(t, w.dmg * w.vs[t.unit ? t.d.armor : 'building'], me);
      return;
    }
    const shot = { ...from, px: from.x, py: from.y, sx: from.x, sy: from.y, z: 0, pz: 0, a, w, owner: me.owner, by: me.id, tid: t.id, tx: c.x, ty: c.y, t: 0, kind: w.kind };
    if (!t.unit) { shot.tx = clamp(x, t.x + 0.4, t.x + t.w - 0.4) * 0.5 + c.x * 0.5; shot.ty = clamp(y, t.y + 0.4, t.y + t.h - 0.4) * 0.5 + c.y * 0.5; }
    if (w.kind === 'arc') {
      const lead = t.unit && t.v > 0.3 ? 0.9 : 0.35;
      shot.tx += (this.random() - 0.5) * 2 * lead; shot.ty += (this.random() - 0.5) * 2 * lead;
      shot.dur = Math.max(0.7, dist(from.x, from.y, shot.tx, shot.ty) / w.speed);
    }
    this.shots.push(shot);
  }

  stepShots(dt) {
    for (const s of this.shots) {
      s.px = s.x; s.py = s.y; s.pz = s.z; s.t += dt;
      if (s.kind === 'arc') {
        const k = Math.min(1, s.t / s.dur);
        s.x = s.sx + (s.tx - s.sx) * k; s.y = s.sy + (s.ty - s.sy) * k;
        s.z = 4 * k * (1 - k) * Math.min(3.2, s.dur * 2);
        if (k >= 1) this.impact(s);
        continue;
      }
      const t = this.get(s.tid);
      if (t && t.unit) { s.tx = t.x; s.ty = t.y; }
      const d = dist(s.x, s.y, s.tx, s.ty), step = s.w.speed * dt;
      s.a = Math.atan2(s.ty - s.y, s.tx - s.x);
      if (d <= step) { s.x = s.tx; s.y = s.ty; this.impact(s); continue; }
      s.x += Math.cos(s.a) * step; s.y += Math.sin(s.a) * step;
    }
    this.shots = this.shots.filter((s) => !s.gone);
  }

  impact(s) {
    s.gone = true;
    const by = this.get(s.by) || { owner: s.owner, id: 0 }, w = s.w;
    this.emit('impact', { x: s.x, y: s.y, w, big: w.splash > 1 || w.twin });
    const direct = s.kind === 'arc' ? null : this.get(s.tid);
    if (direct) this.hurt(direct, w.dmg * w.vs[direct.unit ? direct.d.armor : 'building'], by);
    const splash = (t, d) => this.hurt(t, w.dmg * w.vs[t.unit ? t.d.armor : 'building'] * (s.kind === 'arc' ? 1 : 0.4) * (1 - d / w.splash * 0.6), by);
    for (const t of [...this.units]) {
      if (t === direct || t.owner === s.owner) continue;
      const d = this.gap(s.x, s.y, t);
      if (d < w.splash) splash(t, d);
    }
    if (s.kind === 'arc') for (const t of [...this.buildings]) {
      if (t.owner === s.owner) continue;
      const d = this.gap(s.x, s.y, t);
      if (d < w.splash) splash(t, d);
    }
  }

  hurt(t, dmg, by) {
    if (t.hp <= 0) return;
    t.hp -= dmg;
    t.flash = 1;
    t.hitAt = this.time;
    const p = this.players[t.owner];
    if (t.owner !== by.owner) {
      t.hitBy = by.id;
      const c = this.center(t);
      if (!t.unit) { p.lastHit = this.time; this.emit('basehit', { pid: t.owner, x: c.x, y: c.y, by }); }
      else if (t.key === 'harvester') this.emit('harvhit', { pid: t.owner, x: c.x, y: c.y, by });
      // Idle units shoot back, even at attackers they did not notice.
      if (t.unit && t.d.weapon && t.order.type === 'idle' && !t.target && by.id && this.get(by.id)) {
        t.target = by.id; t.home = t.home || { x: t.x, y: t.y };
      }
    }
    if (t.hp > 0) return;
    const killer = this.players[by.owner];
    p.stats.lost++;
    if (t.unit) {
      if (by.owner !== t.owner) killer.stats.killed++;
      this.byId.delete(t.id);
      this.units = this.units.filter((u) => u !== t);
      this.emit('dead', { u: t });
    } else {
      if (by.owner !== t.owner) killer.stats.razed++;
      this.emit('razed', { b: t });
      this.removeBuilding(t);
    }
  }

  /* ---------- Unit behaviour ---------- */

  stepUnit(u, dt) {
    u.cool -= dt; u.scan -= dt; u.repath -= dt;
    u.recoil = Math.max(0, u.recoil - dt * 5);
    u.flash = Math.max(0, u.flash - dt * 7);
    if (u.key === 'harvester') { this.stepHarvester(u, dt); return; }
    const w = WEAPONS[u.d.weapon], o = u.order;
    let t = u.target ? this.get(u.target) : null;
    if (t && !this.seenBy(u.owner, t) && t.unit) t = null;
    if (!t) u.target = 0;

    if (o.type === 'attack') {
      if (!t) { u.order = { type: 'idle' }; u.path = null; u.home = null; return; }
      this.chase(u, t, w, dt);
      return;
    }
    if (o.type === 'move') {
      const done = this.drive(u, dt);
      if (done) { u.order = { type: 'idle' }; u.home = null; }
      if (u.d.turret) {
        // Turrets shoot while driving, but never make the unit leave its way.
        if (u.scan <= 0) { u.scan = 0.35; const n = this.findTarget(u, u.x, u.y, w.range, false); u.target = n ? n.id : 0; t = n; }
        if (t && this.gap(u.x, u.y, t) <= w.range) this.aimAndFire(u, t, dt);
        else u.ta = turnTowards(u.ta, u.a, u.d.turret * dt);
      } else u.ta = u.a;
      return;
    }
    // Idle and attack-move look for enemies on their own.
    const march = o.type === 'attackmove';
    if (u.scan <= 0) {
      u.scan = 0.3 + this.random() * 0.1;
      const far = march ? Math.max(u.d.sight, w.range) : Math.max(w.range, u.d.sight - 0.5);
      const old = t && this.gap(u.x, u.y, t) <= w.range && (t.unit || t.d.weapon);
      if (!old) {
        const n = this.findTarget(u, u.x, u.y, far, march || !u.home);
        if (n) {
          if (!march && !u.home) u.home = { x: u.x, y: u.y };
          if (u.target !== n.id) { u.target = n.id; u.path = null; u.repath = 0; }
          t = n;
        }
      }
    }
    if (t) {
      const strayed = u.home && dist(u.x, u.y, u.home.x, u.home.y) > 5;
      if (!strayed) { this.chase(u, t, w, dt); return; }
      u.target = 0;
    }
    if (march) {
      if (!u.path && !u.pending) this.route(u, o.x, o.y, 0);
      if (this.drive(u, dt) && !u.pending) { u.order = { type: 'idle' }; u.home = null; }
    } else if (u.home && dist(u.x, u.y, u.home.x, u.home.y) > 0.8) {
      if (!u.path && !u.pending) this.route(u, u.home.x, u.home.y, 0);
      if (this.drive(u, dt)) u.home = null;
    } else { u.home = null; if (u.path) this.drive(u, dt); else u.v = 0; }
    if (u.d.turret) u.ta = turnTowards(u.ta, u.a, u.d.turret * 0.5 * dt); else u.ta = u.a;
  }

  chase(u, t, w, dt) {
    const g = this.gap(u.x, u.y, t);
    if (w.min && g < w.min) { // Artillery backs off from close targets.
      if (!u.path && u.repath <= 0) {
        u.repath = 1;
        const c = this.center(t), a = Math.atan2(u.y - c.y, u.x - c.x), f = this.nearestFree(u.x + Math.cos(a) * 3, u.y + Math.sin(a) * 3, this.regionAt(u.x, u.y));
        if (f) this.route(u, f.x, f.y, 0);
      }
      this.drive(u, dt);
      u.ta = u.a;
      return;
    }
    if (g <= w.range * (u.path ? 0.9 : 1)) { u.path = null; u.pending = false; u.v = 0; }
    else {
      const c = this.center(t);
      if (u.repath <= 0 && (!u.path || dist(c.x, c.y, u.goal.x, u.goal.y) > 1)) {
        u.repath = 0.6 + this.random() * 0.3;
        this.route(u, c.x, c.y, w.range * 0.85 + (t.unit ? 0 : Math.min(t.w, t.h) / 2));
      }
      this.drive(u, dt);
    }
    this.aimAndFire(u, t, dt);
  }

  dockOf(b) { return { x: b.x + 1.5, y: b.y + b.h + 0.5 }; }

  findOre(u) {
    const from = u.field || u;
    const ref = this.nearestRefinery(u);
    const region = this.regionAt(u.x, u.y);
    let best = null, bd = 1e9;
    for (let i = 0; i < N * N; i++) {
      if (this.map.ore[i] < 20 || this.region[i] !== region) continue;
      if (u.owner === 0 && !this.explored[i]) continue;
      const x = (i % N) + 0.5, y = ((i / N) | 0) + 0.5;
      let d = dist(x, y, from.x, from.y);
      if (ref && !u.field) d += dist(x, y, ref.cx, ref.cy) * 0.6;
      if (this.units.some((o) => o !== u && o.key === 'harvester' && o.spot === i && o.hstate !== 'return' && o.hstate !== 'unload')) d += 3;
      if (d < bd) { bd = d; best = { x, y, i }; }
    }
    return best;
  }
  nearestRefinery(u) {
    let best = null, bd = 1e9;
    for (const b of this.buildings) {
      if (b.owner !== u.owner || b.key !== 'refinery') continue;
      const d = dist(u.x, u.y, b.cx, b.cy) + (b.dock && b.dock !== u.id ? 5 : 0);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  stepHarvester(u, dt) {
    const p = this.players[u.owner];
    u.ta = u.a;
    if (u.order.type !== 'harvest') {
      if (u.order.type === 'move' && this.drive(u, dt)) { u.order = { type: 'idle' }; u.idleAt = this.time; }
      // A harvester that was just built, or stands on crystals, starts to work by itself.
      if (u.order.type === 'idle' && (u.idleAt === undefined || this.map.ore[(u.y | 0) * N + (u.x | 0)] > 20)) u.order = { type: 'harvest' };
      return;
    }
    if (u.wait > 0) { u.wait -= dt; return; }
    switch (u.hstate) {
      case '': {
        if (u.load >= LOAD_MAX) { u.hstate = 'return'; break; }
        const o = this.findOre(u);
        if (!o) { if (u.load > 0) u.hstate = 'return'; else u.wait = 2; break; }
        u.spot = o.i; u.hstate = 'go';
        this.route(u, o.x, o.y, 0);
        break;
      }
      case 'go':
        if (this.drive(u, dt) && !u.pending) {
          const i = (u.y | 0) * N + (u.x | 0);
          if (this.map.ore[i] > 0) u.hstate = 'load';
          else { u.hstate = ''; u.field = null; u.wait = 0.3; }
        } else if (this.map.ore[u.spot] < 5) { u.hstate = ''; u.path = null; }
        break;
      case 'load': {
        const i = (u.y | 0) * N + (u.x | 0);
        const take = Math.min(62 * dt, this.map.ore[i], LOAD_MAX - u.load);
        this.map.ore[i] -= take; u.load += take;
        if (this.map.ore[i] < 1) this.map.ore[i] = 0;
        if (this.random() < 0.12) this.emit('mine', { x: u.x, y: u.y, a: u.a });
        if (u.load >= LOAD_MAX - 0.5) { u.load = LOAD_MAX; u.field = { x: u.x, y: u.y }; u.hstate = 'return'; } else if (this.map.ore[i] <= 0) { u.field = { x: u.x, y: u.y }; u.hstate = ''; }
        break;
      }
      case 'return': {
        const b = this.nearestRefinery(u);
        if (!b) { u.wait = 1.5; break; }
        u.ref = b.id;
        const dock = this.dockOf(b);
        u.hstate = 'dock';
        this.route(u, dock.x, dock.y, b.dock && b.dock !== u.id ? 2.2 : 0);
        break;
      }
      case 'dock': {
        const b = this.get(u.ref);
        if (!b) { u.hstate = 'return'; break; }
        const dock = this.dockOf(b), d = dist(u.x, u.y, dock.x, dock.y);
        if (b.dock && !(this.get(b.dock) || {}).hstate) b.dock = 0;
        if (d < 2.6 && (!b.dock || b.dock === u.id)) {
          if (b.dock !== u.id) { b.dock = u.id; this.route(u, dock.x, dock.y, 0); }
        }
        if (this.drive(u, dt) && !u.pending) {
          if (d < 0.9 && b.dock === u.id) u.hstate = 'unload';
          else { u.wait = 0.5; u.hstate = 'return'; if (b.dock === u.id) b.dock = 0; }
        }
        break;
      }
      case 'unload': {
        const b = this.get(u.ref);
        if (!b) { u.hstate = 'return'; break; }
        const dock = this.dockOf(b);
        u.x += (dock.x - u.x) * Math.min(1, dt * 4); u.y += (dock.y - u.y) * Math.min(1, dt * 4);
        u.a = turnTowards(u.a, -Math.PI / 2, 2.6 * dt);
        const take = Math.min(160 * dt, u.load), money = take * p.income;
        u.load -= take; p.credits += money; p.stats.mined += money; p.lastMine = this.time;
        if (u.load <= 0.01) { u.load = 0; b.dock = 0; u.hstate = ''; }
        break;
      }
    }
  }

  stepBuilding(b, dt) {
    b.flash = Math.max(0, b.flash - dt * 7);
    b.recoil = Math.max(0, b.recoil - dt * 5);
    b.door = Math.max(0, b.door - dt);
    b.pta = b.ta;
    if (b.repairing) {
      const p = this.players[b.owner], heal = Math.min(45 * dt, b.max - b.hp), price = heal / b.max * b.d.cost * 0.3;
      if (p.credits >= price) { p.credits -= price; b.hp += heal; }
      if (b.hp >= b.max - 0.01) { b.hp = b.max; b.repairing = false; }
    }
    if (!b.d.weapon || this.time - b.born < 1.2) return;
    b.cool -= dt; b.scan -= dt;
    if (this.lowPower(b.owner)) b.cool = Math.max(b.cool, 0.4 * (this.random() < 0.5 ? 1 : 0)); // Slower without power.
    let t = b.target ? this.get(b.target) : null;
    if (t && this.gap(b.cx, b.cy, t) > WEAPONS[b.d.weapon].range) t = null;
    if (!t && b.scan <= 0) { b.scan = 0.3; t = this.findTarget(b, b.cx, b.cy, WEAPONS[b.d.weapon].range, false); }
    b.target = t ? t.id : 0;
    if (t) this.aimAndFire(b, t, dt);
  }

  updateFog() {
    this.visible.fill(0);
    const reveal = (x, y, r) => {
      const r2 = r * r;
      for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(N - 1, y + r); j++) {
        for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(N - 1, x + r); i++) {
          if ((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 <= r2) { const k = j * N + i; this.visible[k] = 1; this.explored[k] = 1; }
        }
      }
    };
    for (const u of this.units) if (u.owner === 0) reveal(u.x, u.y, u.d.sight);
    for (const b of this.buildings) if (b.owner === 0) reveal(b.cx, b.cy, b.d.sight + b.w / 2);
    for (const b of this.buildings) if (!b.seen && this.seenBy(0, b)) { b.seen = true; this.emit('spotted', { b }); }
  }

  step(dt) {
    this.time += dt;
    this.tick++;
    if (this.regionDirty) this.labelRegions();
    if (this.tick % 15 === 1) {
      this.crowd.fill(0);
      for (const u of this.units) if (u.v < 0.05) this.crowd[(u.y | 0) * N + (u.x | 0)] += u.d.cat === 'infantry' ? 0.6 : 2.5;
    }
    let budget = 10;
    for (const u of this.units) {
      u.px = u.x; u.py = u.y; u.pa = u.a; u.pta = u.ta;
      if (u.pending && budget > 0) { budget--; this.search(u); }
    }
    for (const u of [...this.units]) if (u.hp > 0) this.stepUnit(u, dt);
    this.separate();
    for (const b of [...this.buildings]) if (b.hp > 0) this.stepBuilding(b, dt);
    this.stepShots(dt);
    this.produce(0, dt);
    this.produce(1, dt);
    if (this.tick % 6 === 1) this.updateFog();
    if (this.tick % 60 === 0) { // Crystals grow back slowly where some are left.
      const { ore, oreMax } = this.map;
      for (let i = 0; i < N * N; i++) if (ore[i] > 0 && ore[i] < oreMax[i]) ore[i] = Math.min(oreMax[i], ore[i] + 1.2);
    }
    if (this.winner < 0 && this.tick % 15 === 0) {
      for (const pid of [0, 1]) {
        if (!this.buildings.some((b) => b.owner === pid && b.key !== 'turret')) { this.winner = 1 - pid; this.emit('end', { winner: this.winner }); break; }
      }
    }
  }
}
