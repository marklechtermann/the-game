import { PX } from './sprites.js';
import { TAU, lerp } from './util.js';

const R = Math.random;

/** Smoke, fire, sparks, tracers and marks on the ground. Only for the eye, the simulation does not use it. */
export class Effects {
  constructor(sprites) { this.S = sprites; this.list = []; this.decals = []; this.shake = 0; }

  add(p) {
    if (this.list.length > 900) return;
    this.list.push({ z: 0, vx: 0, vy: 0, vz: 0, grav: 0, drag: 1, t: 0, rot: R() * TAU, spin: 0, alpha: 1, ...p });
  }
  decal(x, y, size, alpha = 0.75) {
    this.decals.push({ x, y, size, alpha, rot: R() * TAU, img: this.S.scorch[Math.floor(R() * 3)], t: 0 });
    if (this.decals.length > 260) this.decals.shift();
  }

  smoke(x, y, z, size, life = 1.6, img = this.S.smoke[Math.floor(R() * 3)], alpha = 0.6) {
    this.add({ kind: 'img', img, x, y, z, vx: 0.12 + R() * 0.2, vy: -0.05 + R() * 0.1, vz: 0.5 + R() * 0.3, life, s0: size * 0.5, s1: size * 1.7, alpha, spin: (R() - 0.5) * 0.8, drag: 0.6 });
  }
  flash(x, y, z, size, life = 0.1) { this.add({ kind: 'img', img: this.S.fire, x, y, z, life, s0: size, s1: size * 0.7, add: true }); }
  glow(x, y, z, size, life) { this.add({ kind: 'img', img: this.S.glow, x, y, z, life, s0: size, s1: size * 1.2, add: true, alpha: 0.8 }); }
  sparks(x, y, z, n, speed) {
    for (let i = 0; i < n; i++) { const a = R() * TAU, v = speed * (0.3 + R()); this.add({ kind: 'spark', x, y, z, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: 1 + R() * speed, grav: 7, life: 0.25 + R() * 0.4 }); }
  }
  debris(x, y, n, speed, color) {
    for (let i = 0; i < n; i++) { const a = R() * TAU, v = speed * (0.3 + R()); this.add({ kind: 'chunk', color, size: 1.5 + R() * 3.5, x, y, z: 0.3, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: 2 + R() * 3, grav: 9, life: 0.7 + R() * 0.6, spin: 8 - R() * 16 }); }
  }

  explosion(x, y, size, z = 0.2) {
    this.glow(x, y, z, size * 3.2, 0.28);
    for (let i = 0; i < 5 + size * 3; i++) {
      const a = R() * TAU, d = R() * size * 0.35;
      this.add({ kind: 'img', img: this.S.fire, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, z: z + R() * size * 0.3, vx: Math.cos(a) * size * 0.7, vy: Math.sin(a) * size * 0.7, vz: 0.5 + R(), life: 0.25 + R() * 0.35, s0: size * (0.4 + R() * 0.4), s1: size * 0.95, add: true });
    }
    for (let i = 0; i < 3 + size * 3; i++) this.smoke(x + (R() - 0.5) * size * 0.6, y + (R() - 0.5) * size * 0.6, z + R() * 0.3, size * (0.6 + R() * 0.5), 0.9 + R() * 1.2);
    this.sparks(x, y, z, 5 + size * 7, 2 + size * 1.6);
    if (size > 0.9) { this.add({ kind: 'ring', x, y, z: 0, life: 0.4, s0: size * 0.5, s1: size * 2.6 }); this.decal(x, y, size * 1.7); }
  }

  bullet(x0, y0, x1, y1) {
    const jx = (R() - 0.5) * 0.35, jy = (R() - 0.5) * 0.35;
    this.add({ kind: 'tracer', x: x0, y: y0, tx: x1 + jx, ty: y1 + jy, z: 0.25, life: 0.09 });
    this.sparks(x1 + jx, y1 + jy, 0.2, 2, 1.4);
  }
  ping(x, y, color) { this.add({ kind: 'ping', x, y, color, life: 0.55 }); }

  step(dt) {
    this.shake = Math.max(0, this.shake - dt * 2.5);
    for (const p of this.list) {
      p.t += dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.grav) { p.vz -= p.grav * dt; if (p.z < 0) { p.z = 0; p.vz *= -0.35; p.vx *= 0.5; p.vy *= 0.5; } }
      if (p.drag < 1) { const k = Math.pow(p.drag, dt); p.vx *= k; p.vy *= k; p.vz *= k; }
      p.rot += p.spin * dt;
    }
    this.list = this.list.filter((p) => p.t < p.life);
    for (const d of this.decals) d.t += dt;
  }

  drawDecals(g, view) {
    for (const d of this.decals) {
      if (!view.has(d.x, d.y, 2)) continue;
      g.globalAlpha = d.alpha * Math.max(0.25, 1 - d.t / 240);
      const s = d.size * PX;
      g.save(); g.translate(d.x * PX, d.y * PX); g.rotate(d.rot); g.drawImage(d.img, -s / 2, -s / 2, s, s); g.restore();
    }
    g.globalAlpha = 1;
  }

  draw(g, view) {
    for (const p of this.list) {
      if (!view.has(p.x, p.y, 3)) continue;
      const k = p.t / p.life, x = p.x * PX, y = (p.y - p.z) * PX;
      switch (p.kind) {
        case 'img': {
          const s = lerp(p.s0, p.s1, Math.sqrt(k)) * PX;
          g.globalAlpha = p.alpha * (p.add ? 1 - k * k : (1 - k) * Math.min(1, k * 8));
          g.globalCompositeOperation = p.add ? 'lighter' : 'source-over';
          if (p.add) g.drawImage(p.img, x - s / 2, y - s / 2, s, s);
          else { g.save(); g.translate(x, y); g.rotate(p.rot); g.drawImage(p.img, -s / 2, -s / 2, s, s); g.restore(); }
          break;
        }
        case 'spark':
          g.globalCompositeOperation = 'lighter'; g.globalAlpha = 1 - k;
          g.strokeStyle = '#ffc860'; g.lineWidth = 1.5;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x - p.vx * 2.2, y - (p.vy - p.vz) * 2.2); g.stroke();
          break;
        case 'chunk':
          g.globalCompositeOperation = 'source-over'; g.globalAlpha = Math.min(1, (1 - k) * 3);
          g.save(); g.translate(x, y); g.rotate(p.rot); g.fillStyle = p.color; g.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.7); g.restore();
          break;
        case 'tracer': {
          g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.9 * (1 - k);
          const a = Math.min(0.7, k), b = Math.min(1, a + 0.45);
          g.strokeStyle = '#ffe9a0'; g.lineWidth = 1.6;
          g.beginPath(); g.moveTo(lerp(p.x, p.tx, a) * PX, (lerp(p.y, p.ty, a) - p.z) * PX); g.lineTo(lerp(p.x, p.tx, b) * PX, (lerp(p.y, p.ty, b) - p.z) * PX); g.stroke();
          break;
        }
        case 'ring': {
          g.globalCompositeOperation = 'lighter'; g.globalAlpha = (1 - k) * 0.5;
          g.strokeStyle = '#ffdca0'; g.lineWidth = 4 * (1 - k) + 0.5;
          g.beginPath(); g.ellipse(x, y, lerp(p.s0, p.s1, Math.sqrt(k)) * PX / 2, lerp(p.s0, p.s1, Math.sqrt(k)) * PX / 2.3, 0, 0, TAU); g.stroke();
          break;
        }
        case 'ping': {
          g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1 - k;
          g.strokeStyle = p.color; g.lineWidth = 3;
          g.beginPath(); g.arc(x, y, (1 - k) * 24 + 4, 0, TAU); g.stroke();
          break;
        }
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
}
