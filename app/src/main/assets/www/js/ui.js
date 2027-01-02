import { BUILDINGS, BUILD_LIST, DIFFICULTY, LOAD_MAX, PRODUCER, TEAMS, UNITS } from './data.js';
import { N } from './map.js';
import { play, sound } from './audio.js';

const $ = (id) => document.getElementById(id);
const def = (key) => UNITS[key] || BUILDINGS[key];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

const HELP = [
  ['Ziehen', 'Karte verschieben. Mit zwei Fingern zoomen und drehen. „Basis“ stellt die Ansicht gerade.'],
  ['Antippen', 'Einheit auswählen. Dann Boden antippen zum Fahren, Gegner antippen zum Angreifen.'],
  ['Doppelt tippen', 'Alle Einheiten dieses Typs im Bild auswählen.'],
  ['Halten und ziehen', 'Rahmen um mehrere Einheiten ziehen.'],
  ['Bauen', 'Rechts antippen und warten. Bei „Fertig“ noch einmal antippen und platzieren.'],
  ['Geld', 'Sammler holen Kristalle automatisch zur Raffinerie.'],
  ['Ziel', 'Zerstöre alle Gebäude des Gegners.'],
];

export class UI {
  constructor(game, icons, terrain) {
    this.game = game; this.icons = icons; this.terrain = terrain;
    this.tab = 'building'; this.items = {}; this.pings = []; this.selKey = '';
    this.t = 0; this.shown = 0;
    this.mini = $('mini'); this.mg = this.mini.getContext('2d');
    this.fog = document.createElement('canvas'); this.fog.width = this.fog.height = N;
    this.fogImg = this.fog.getContext('2d').createImageData(N, N);

    for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => { play('click'); this.openTab(b.dataset.tab); };
    $('b-menu').onclick = () => { play('click'); game.pause(); };
    $('b-army').onclick = () => game.selectArmy();
    $('b-box').onclick = () => { play('click'); game.input.setBoxOnce(!game.input.boxOnce); };
    $('b-base').onclick = () => { play('click'); game.goHome(); };
    $('p-ok').onclick = () => game.confirmPlace();
    $('p-no').onclick = () => { play('click'); game.ghost = null; };
    const jump = (e) => {
      if (!e.buttons && e.type === 'pointermove') return;
      const r = this.mini.getBoundingClientRect(), c = game.renderer.cam, m = this.miniBox(r.width, r.height);
      c.x = (e.clientX - r.left - m.x) / m.s * N; c.y = (e.clientY - r.top - m.y) / m.s * N;
      game.renderer.clampCam();
    };
    this.mini.addEventListener('pointerdown', jump);
    this.mini.addEventListener('pointermove', jump);
  }

  copyIcon(key) { const s = this.icons[key], c = el('canvas'); c.width = s.width; c.height = s.height; c.getContext('2d').drawImage(s, 0, 0); return c; }

  show(on) { $('hud').hidden = $('side').hidden = !on; if (on) this.openTab('building'); $('toasts').textContent = ''; this.pings = []; this.shown = 0; }

  openTab(tab) {
    this.tab = tab;
    for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
    const grid = $('grid');
    grid.textContent = ''; grid.scrollTop = 0; this.items = {};
    for (const key of BUILD_LIST[tab]) {
      const d = def(key), it = el('button', 'item'), x = el('span', 'x', '✕');
      const n = el('span', 'n'), pct = el('span', 'pct'), sweep = el('span', 'sweep');
      it.append(this.copyIcon(key), sweep, el('span', 'name', d.name), el('span', 'cost', d.cost), pct, n, x);
      it.onclick = () => this.pick(key);
      x.onclick = (e) => { e.stopPropagation(); play('click'); this.game.world.cancel(0, key); if (this.game.ghost && this.game.ghost.key === key) this.game.ghost = null; this.update(); };
      it.oncontextmenu = (e) => { e.preventDefault(); this.toast(`${d.name}: ${d.desc}`); };
      grid.append(it);
      this.items[key] = { it, n, pct, sweep };
    }
    this.update();
  }

  missing(key) {
    const w = this.game.world, d = def(key), u = UNITS[key], producer = PRODUCER[u ? u.cat : 'building'];
    return !w.has(0, producer) ? producer : d.needs && !w.has(0, d.needs) ? d.needs : '';
  }

  pick(key) {
    const w = this.game.world, u = UNITS[key], q = w.players[0].queue[u ? u.cat : 'building'];
    const miss = this.missing(key);
    if (miss) { play('deny'); this.toast(`${def(key).name} braucht: ${BUILDINGS[miss].name}`); return; }
    if (!u && q[0] && q[0].ready && q[0].key === key) { play('click'); this.game.startPlacing(key); return; }
    if (w.enqueue(0, key)) { play('click'); if (!u) this.toast(`${def(key).name}: ${def(key).desc}`); } else { play('deny'); if (!u) this.toast(q[0].ready ? `Erst platzieren: ${def(q[0].key).name}` : `Im Bau: ${def(q[0].key).name}`); }
    this.update();
  }

  toast(text, cls = '') {
    const box = $('toasts'), e = el('div', cls, text);
    for (const o of [...box.children]) if (o.textContent === text) o.remove();
    box.append(e);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => e.remove(), 3200);
  }

  step(dt) {
    this.t += dt;
    const p = this.game.world.players[0];
    this.shown += (p.credits - this.shown) * Math.min(1, dt * 9);
    if (Math.abs(this.shown - p.credits) < 1) this.shown = p.credits;
    const txt = Math.round(this.shown).toLocaleString('de-DE');
    if (txt !== this.moneyText) $('credits').textContent = this.moneyText = txt;
    if (this.t < 0.12) return;
    this.t = 0;
    this.update();
    this.minimap();
  }

  update() {
    const w = this.game.world, p = w.players[0];
    for (const [key, r] of Object.entries(this.items)) {
      const u = UNITS[key], q = p.queue[u ? u.cat : 'building'];
      const mine = q.filter((i) => i.key === key), head = q[0] && q[0].key === key ? q[0] : null, c = r.it.classList;
      c.toggle('locked', !!this.missing(key));
      c.toggle('busy', !!head && !head.ready);
      c.toggle('ready', !!head && head.ready);
      c.toggle('queued', mine.length > 0);
      c.toggle('poor', p.credits < def(key).cost);
      if (head) { r.sweep.style.setProperty('--p', `${head.done * 100}%`); r.pct.textContent = head.ready ? 'Fertig' : `${Math.floor(head.done * 100)}%`; } else r.pct.textContent = '';
      r.n.textContent = u && mine.length ? mine.length : '';
    }
    const ready = !!(p.queue.building[0] && p.queue.building[0].ready);
    document.querySelector('[data-tab=building]').classList.toggle('ready', ready && !this.game.ghost);
    const max = Math.max(100, p.made, p.used) * 1.1;
    $('powerfill').style.height = `${p.made / max * 100}%`;
    $('powerneed').style.bottom = `${p.used / max * 100}%`;
    $('powertext').textContent = `${p.used}/${p.made}`;
    $('power').classList.toggle('low', p.used > p.made);
    this.placebar();
    this.selection();
    const h = this.hint();
    if (h !== this.hintText) $('hint').textContent = this.hintText = h;
  }

  placebar() {
    const g = this.game.ghost, bar = $('placebar');
    bar.hidden = !g;
    if (!g) return;
    $('placename').textContent = BUILDINGS[g.key].name;
    $('p-ok').hidden = this.game.input.mouse;
    $('p-ok').disabled = !this.game.world.canPlace(0, g.key, g.x, g.y);
  }

  selection() {
    const g = this.game, w = g.world, box = $('selection');
    const units = [...g.sel].map((id) => w.get(id)).filter(Boolean), b = g.selB && w.get(g.selB);
    if (g.ghost || (!units.length && !b)) { box.hidden = true; this.selKey = ''; return; }
    const count = {};
    for (const u of units) count[u.key] = (count[u.key] || 0) + 1;
    const key = b ? `b${b.id}${b.repairing}${b.primary}` : JSON.stringify(count) + g.marching;
    if (key !== this.selKey) {
      this.selKey = key;
      box.textContent = ''; box.hidden = false;
      const who = el('div', 'who');
      for (const k of b ? [b.key] : Object.keys(count)) { const c = el('div', 'card'); c.append(this.copyIcon(k)); if (count[k] > 1) c.append(el('b', '', count[k])); who.append(c); }
      box.append(who);
      const button = (text, fn, on) => { const e = el('button', on ? 'on' : '', text); e.onclick = fn; box.append(e); };
      if (b || units.length === 1) { const i = el('div', 'info'); i.append(el('span', '', (b || units[0]).d.name), el('small')); box.append(i); }
      if (b && b.owner === 0) {
        button(b.repairing ? 'Repariert …' : 'Reparieren', () => { play('click'); b.repairing = !b.repairing && b.hp < b.max; }, false);
        if (b.key !== 'yard') button('Verkaufen', () => { w.sell(b); g.deselect(); });
      } else if (units.length) {
        if (units.some((u) => u.d.weapon)) button('Angriffsmarsch', () => { play('click'); g.marching = !g.marching; }, g.marching);
        button('Stopp', () => { play('order'); w.orderStop(units); });
      }
      button('✕', () => { play('click'); g.deselect(); });
    }
    const s = box.querySelector('small');
    if (s) {
      const o = b || units[0];
      s.textContent = `${Math.ceil(o.hp)} / ${o.max}${o.key === 'harvester' ? ` · Ladung ${Math.round(o.load / LOAD_MAX * 100)}%` : ''}`;
    }
  }

  /** The next useful step, so that a first game needs no manual. */
  hint() {
    const g = this.game, w = g.world, q = w.players[0].queue;
    if (g.ghost && g.input.mouse) return 'Linksklick baut das Gebäude, Rechtsklick verschiebt es auf später.';
    if (g.ghost) return 'Gebäude mit dem Finger verschieben, dann „Bauen“.';
    if (q.building[0] && q.building[0].ready) return `${def(q.building[0].key).name} ist fertig. Rechts antippen und platzieren.`;
    if (g.marching) return 'Ziel antippen: Die Gruppe greift unterwegs alles an.';
    if (w.lowPower(0)) return 'Zu wenig Energie. Baue ein Kraftwerk.';
    if (q.building.length) return '';
    for (const k of ['power', 'refinery', 'barracks', 'factory']) if (!w.has(0, k)) return `Nächster Schritt: ${BUILDINGS[k].name} bauen.`;
    if (w.units.filter((u) => u.owner === 0 && u.key === 'harvester').length < 2) return 'Ein zweiter Sammler (unter „Panzer“) bringt doppelt so viel Geld.';
    if (w.time < 400 && w.count(0, 'turret') < 1) return 'Ein Geschützturm schützt die Basis vor dem ersten Angriff.';
    if (!w.buildings.some((b) => b.owner === 1 && b.seen)) return 'Der Gegner sitzt oben rechts. Baue Panzer und suche seine Basis.';
    return '';
  }

  ping(x, y, color = '#ff5240') { this.pings.push({ x, y, color, t: performance.now() }); }

  miniBox(w, h) { const s = Math.min(w, h); return { x: (w - s) / 2, y: (h - s) / 2, s }; }
  minimap() {
    const r = this.mini.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), W = Math.round(r.width * d), H = Math.round(r.height * d);
    if (!W) return;
    if (this.mini.width !== W || this.mini.height !== H) { this.mini.width = W; this.mini.height = H; }
    const g = this.mg, w = this.game.world, m = this.miniBox(W, H), k = m.s / N;
    g.fillStyle = '#050604'; g.fillRect(0, 0, W, H);
    g.save(); g.translate(m.x, m.y); g.beginPath(); g.rect(0, 0, m.s, m.s); g.clip();
    g.drawImage(this.terrain.thumb, 0, 0, m.s, m.s);
    const fd = this.fogImg.data;
    for (let i = 0; i < N * N; i++) {
      const ore = w.map.ore[i] > 0 && w.explored[i];
      fd[i * 4] = ore ? 255 : 0; fd[i * 4 + 1] = ore ? 181 : 0; fd[i * 4 + 2] = ore ? 46 : 0;
      fd[i * 4 + 3] = ore ? 230 : w.visible[i] ? 0 : w.explored[i] ? 90 : 255;
    }
    this.fog.getContext('2d').putImageData(this.fogImg, 0, 0);
    g.imageSmoothingEnabled = false; g.drawImage(this.fog, 0, 0, m.s, m.s); g.imageSmoothingEnabled = true;
    for (const b of w.buildings) if (b.owner === 0 || b.seen) { g.fillStyle = TEAMS[b.owner].dot; g.fillRect(b.x * k, b.y * k, b.w * k, b.h * k); }
    for (const u of w.units) if (u.owner === 0 || w.seenBy(0, u)) { g.fillStyle = u.owner ? '#ff7a66' : '#a8dcff'; const s = Math.max(2, k * 1.1); g.fillRect(u.x * k - s / 2, u.y * k - s / 2, s, s); }
    const now = performance.now();
    this.pings = this.pings.filter((p) => now - p.t < 2400);
    for (const p of this.pings) { const a = ((now - p.t) % 800) / 800; g.strokeStyle = p.color; g.globalAlpha = 1 - a; g.lineWidth = 2; g.beginPath(); g.arc(p.x * k, p.y * k, 3 + a * 16 * d, 0, 7); g.stroke(); g.globalAlpha = 1; }
    g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath();
    for (const p of this.game.renderer.viewQuad()) g.lineTo(p.x * k, p.y * k);
    g.closePath(); g.stroke();
    g.restore();
  }

  /* ---------- Full-screen pages ---------- */

  overlay(cls, ...nodes) { const o = $('overlay'); o.className = cls ? `show ${cls}` : ''; o.textContent = ''; o.append(...nodes); }
  button(cls, text, fn) { const b = el('button', cls, text); b.onclick = () => { play('click'); fn(); }; return b; }

  soundButton() {
    const label = () => (sound.on ? 'Ton: an' : 'Ton: aus'), b = this.button('plain', label(), () => { this.game.toggleSound(); b.textContent = label(); });
    return b;
  }

  title() {
    const g = this.game, box = el('div', 'titlebox'), h = el('h1', '', 'The');
    h.append(el('span', '', 'Game'));
    const levels = el('div', 'levels');
    for (const [k, d] of Object.entries(DIFFICULTY)) {
      const b = this.button(g.level === k ? 'on' : '', d.name, () => { g.setLevel(k); for (const o of levels.children) o.classList.toggle('on', o === b); });
      levels.append(b);
    }
    const more = el('div', 'levels');
    more.append(this.button('plain', 'Steuerung', () => this.help(() => this.title())), this.soundButton());
    box.append(h, el('p', '', 'Baue deine Basis, sammle Kristalle und zerstöre den Gegner auf der anderen Seite des Flusses.'), levels,
      this.button('big', 'Spiel starten', () => g.start()), more);
    this.overlay('title', box);
  }
  help(back) {
    const box = el('div', 'box wide'), ul = el('ul');
    for (const [a, b] of HELP) { const li = el('li'); li.append(el('b', '', a), el('span', '', b)); ul.append(li); }
    box.append(el('h2', '', 'Steuerung'), ul, this.button('big', 'Zurück', back));
    this.overlay('dim', box);
  }
  pauseMenu() {
    const g = this.game, box = el('div', 'box');
    const label = () => (g.renderer.showFps ? 'Bildrate: an' : 'Bildrate: aus'), fps = this.button('plain', label(), () => { g.toggleFps(); fps.textContent = label(); });
    box.append(el('h2', '', 'Pause'), this.button('big', 'Weiterspielen', () => g.resume()), this.button('plain', 'Steuerung', () => this.help(() => this.pauseMenu())), this.soundButton(), fps, this.button('plain', 'Spiel beenden', () => g.toTitle()));
    this.overlay('dim', box);
  }
  result(won, w) {
    const g = this.game, s = w.players[0].stats, box = el('div', `box ${won ? 'won' : 'lost'}`), dl = el('dl');
    const t = Math.round(w.time);
    for (const [a, b] of [['Spielzeit', `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`], ['Gebaut', s.built], ['Gegner zerstört', s.killed], ['Gebäude zerstört', s.razed], ['Eigene Verluste', s.lost], ['Eingenommen', Math.round(s.mined).toLocaleString('de-DE')]]) dl.append(el('dt', '', a), el('dd', '', b));
    box.append(el('h2', '', won ? 'Sieg! Die gegnerische Basis ist zerstört.' : 'Niederlage. Deine Basis ist gefallen.'), dl, this.button('big', 'Noch einmal', () => g.start()), this.button('plain', 'Hauptmenü', () => g.toTitle()));
    this.overlay('dim', box);
  }
}
