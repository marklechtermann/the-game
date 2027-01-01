import { dist } from './util.js';
import { BUILDINGS, DIFFICULTY } from './data.js';
import { N } from './map.js';

// The computer opponent. It plays by the same rules as the player: same costs, same build queue.
// The difficulty changes its income, its building speed and the size of its attack waves.

const PLAN = ['power', 'refinery', 'barracks', 'factory', 'turret', 'power', 'turret', 'refinery', 'radar', 'power', 'turret', 'turret', 'factory', 'power', 'turret', 'turret', 'barracks'];

export class AI {
  constructor(world, pid, level) {
    this.w = world;
    this.pid = pid;
    this.cfg = DIFFICULTY[level];
    this.me = world.players[pid];
    this.me.income = this.cfg.income;
    this.me.buildRate = this.cfg.build;
    this.wave = 0;
    this.nextAttack = this.cfg.firstAttack;
    this.think = 0;
    this.attackers = new Set();
    this.defendAt = -99;
    this.noSpot = 0;
  }

  step(dt) {
    this.think -= dt;
    if (this.think > 0) return;
    this.think = 0.8;
    this.build();
    this.train();
    this.repair();
    this.fight();
  }

  home() {
    const w = this.w;
    return w.buildings.find((b) => b.owner === this.pid && b.key === 'yard') || w.buildings.find((b) => b.owner === this.pid);
  }

  build() {
    const w = this.w, q = this.me.queue.building;
    if (q.length) {
      if (q[0].ready) this.placeReady(q[0].key);
      return;
    }
    if (!w.has(this.pid, 'yard')) return;
    const have = {};
    for (const b of w.buildings) if (b.owner === this.pid) have[b.key] = (have[b.key] || 0) + 1;
    const need = {};
    for (const key of PLAN) {
      need[key] = (need[key] || 0) + 1;
      if ((have[key] || 0) >= need[key]) continue;
      if (this.me.made - this.me.used < 12 && key !== 'power' && have.power) { w.enqueue(this.pid, 'power'); return; }
      if (w.available(this.pid, key)) { w.enqueue(this.pid, key); return; }
    }
    if (this.me.used > this.me.made) w.enqueue(this.pid, 'power');
  }

  placeReady(key) {
    const w = this.w, home = this.home(), d = BUILDINGS[key];
    if (!home) return;
    const enemy = w.map.starts[1 - this.pid];
    const a = Math.atan2(enemy.y - home.cy, enemy.x - home.cx);
    let best = null, score = 1e9;
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const cx = x + d.w / 2, cy = y + d.h / 2, far = dist(cx, cy, home.cx, home.cy);
        if (far > 13 || !w.canPlace(this.pid, key, x, y) || !this.hasRoom(x, y, d)) continue;
        let s = far + w.random() * 1.5;
        if (key === 'turret') {
          const tx = home.cx + Math.cos(a) * 9, ty = home.cy + Math.sin(a) * 9;
          s = dist(cx, cy, tx, ty);
          for (const b of w.buildings) if (b.owner === this.pid && b.key === 'turret') s += Math.max(0, 5 - dist(cx, cy, b.cx, b.cy)) * 2;
        } else if (key === 'refinery') {
          let ore = 99;
          for (let i = 0; i < N * N; i++) if (w.map.ore[i] > 50) ore = Math.min(ore, dist(cx, cy, i % N, (i / N) | 0));
          s = far * 0.4 + ore * 1.6;
        }
        if (s < score) { score = s; best = [x, y]; }
      }
    }
    if (best) w.place(this.pid, best[0], best[1]);
    else if (++this.noSpot > 20) { this.noSpot = 0; w.cancel(this.pid, key); }
  }

  /** Keeps a lane of one tile around every building, so that nothing gets walled in. */
  hasRoom(x, y, d) {
    const w = this.w;
    for (let j = y - 1; j <= y + d.h + (d.h > 1 ? 1 : 0); j++) {
      for (let i = x - 1; i <= x + d.w; i++) if (i < 0 || j < 0 || i >= N || j >= N || w.bgrid[j * N + i]) return false;
    }
    return true;
  }

  army() { return this.w.units.filter((u) => u.owner === this.pid && u.d.weapon); }

  train() {
    const w = this.w, pid = this.pid, me = this.me, army = this.army();
    const harvesters = w.units.filter((u) => u.owner === pid && u.key === 'harvester').length;
    const refineries = w.count(pid, 'refinery');
    if (!me.queue.vehicle.length && w.has(pid, 'factory')) {
      if (refineries && harvesters < refineries * 2) w.enqueue(pid, 'harvester');
      else if (army.length < this.cfg.cap && me.credits > 500) {
        const roll = w.random(), radar = w.has(pid, 'radar');
        w.enqueue(pid, radar && roll < 0.22 ? 'heavy' : radar && roll < 0.4 ? 'arty' : roll < 0.52 ? 'buggy' : 'tank');
      }
    }
    if (me.queue.infantry.length < 2 && army.length < this.cfg.cap && me.credits > (w.has(pid, 'factory') ? 700 : 300)) {
      w.enqueue(pid, w.random() < 0.6 ? 'rifle' : 'rocket');
    }
  }

  repair() {
    for (const b of this.w.buildings) if (b.owner === this.pid && b.hp < b.max * 0.7 && this.me.credits > 400) b.repairing = true;
  }

  /** Called by the game when a building or harvester of the computer is under fire. */
  alarm(x, y) {
    const w = this.w;
    if (w.time - this.defendAt < 4) return;
    this.defendAt = w.time;
    const near = this.army().filter((u) => !this.attackers.has(u.id) && dist(u.x, u.y, x, y) < 26 && u.order.type === 'idle' && !u.target);
    w.orderMove(near, x, y, 'attackmove');
  }

  pickTarget() {
    const w = this.w, home = this.home() || w.map.starts[this.pid];
    const hx = home.cx ?? home.x, hy = home.cy ?? home.y;
    const list = w.buildings.filter((b) => b.owner !== this.pid);
    if (!list.length) return null;
    const weight = { refinery: -8, power: -5, factory: -3, turret: 6 };
    list.sort((a, b) => dist(a.cx, a.cy, hx, hy) + (weight[a.key] || 0) - dist(b.cx, b.cy, hx, hy) - (weight[b.key] || 0));
    return list[Math.floor(w.random() * Math.min(3, list.length))];
  }

  fight() {
    const w = this.w;
    for (const id of this.attackers) if (!w.get(id)) this.attackers.delete(id);
    // Attackers that have nothing left to do look for the next building.
    const idle = [...this.attackers].map((id) => w.get(id)).filter((u) => u.order.type === 'idle' && !u.target);
    if (idle.length) {
      const t = this.pickTarget();
      if (t) w.orderMove(idle, t.cx, t.cy, 'attackmove');
    }
    if (w.time < this.nextAttack) return;
    const ready = this.army().filter((u) => !this.attackers.has(u.id));
    const size = this.cfg.wave + this.wave * this.cfg.grow;
    if (ready.length < Math.min(size, this.cfg.cap * 0.7)) return;
    const t = this.pickTarget();
    if (!t) return;
    // A few units stay at home.
    const go = ready.slice(0, Math.max(3, Math.min(size, Math.ceil(ready.length * 0.85))));
    for (const u of go) this.attackers.add(u.id);
    w.orderMove(go, t.cx, t.cy, 'attackmove');
    this.wave++;
    this.nextAttack = w.time + this.cfg.interval;
    w.emit('wave', { pid: this.pid, n: go.length });
  }
}
