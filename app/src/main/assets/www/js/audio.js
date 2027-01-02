// All sound effects are synthesised, only the title music is a file. Announcements are spoken by the phone's text-to-speech, if it has one.

let ctx = null, out = null, noise = null;
const last = {};
export const sound = { on: true };

export function initAudio() {
  away = false; syncMusic();
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  } catch { return; }
  const comp = ctx.createDynamicsCompressor();
  out = ctx.createGain(); out.gain.value = 0.5;
  out.connect(comp); comp.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
export function pauseAudio(stop) {
  away = stop; syncMusic();
  if (ctx) { if (stop) ctx.suspend(); else ctx.resume(); }
}

/* ---------- Title music ---------- */

const MUSIC_VOLUME = 0.55;
let music = null, wanted = false, away = false, fade = 0;

/** Starts the music from the beginning, or fades it out. */
export function titleMusic(on) {
  if (on && !wanted && music) music.currentTime = 0;
  wanted = on;
  if (on && !music) loadMusic();
  syncMusic();
}
async function loadMusic() {
  music = new Audio();
  music.loop = true; music.volume = 0;
  try {
    // As a blob, because the app's own files cannot be read from the middle, which looping needs.
    const r = await fetch('music/title-theme.mp3');
    if (!r.ok) return;
    music.src = URL.createObjectURL(await r.blob());
  } catch { return; }
  syncMusic();
}
/** Brings the player in line with the screen, the sound setting and the state of the app. */
export function syncMusic() {
  if (!music || !music.src) return;
  clearInterval(fade);
  if (away || !sound.on) { music.pause(); return; }
  if (wanted && music.paused) music.play().catch(() => { /* a browser waits for the first tap */ });
  const goal = wanted ? MUSIC_VOLUME : 0;
  fade = setInterval(() => {
    const d = goal - music.volume;
    music.volume = Math.abs(d) < 0.03 ? goal : music.volume + Math.sign(d) * 0.03;
    if (music.volume !== goal) return;
    clearInterval(fade);
    if (!goal) music.pause();
  }, 40);
}

function burst(vol, dur, type, f0, f1, pan, delay = 0, q = 0.8) {
  const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise; f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); route(g, pan);
  s.start(t, Math.random()); s.stop(t + dur);
}
function tone(vol, dur, type, f0, f1, pan, delay = 0) {
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); route(g, pan); o.start(t); o.stop(t + dur);
}
function route(node, pan) {
  if (!pan) { node.connect(out); return; }
  const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); p.connect(out);
}

const SOUNDS = {
  rifle: [0.07, (v, p) => burst(0.28 * v, 0.07, 'bandpass', 2400, 900, p)],
  mg: [0.07, (v, p) => { burst(0.3 * v, 0.06, 'bandpass', 1700, 700, p); tone(0.12 * v, 0.05, 'square', 190, 80, p); }],
  cannon: [0.05, (v, p) => { burst(0.8 * v, 0.34, 'lowpass', 2200, 160, p); tone(0.7 * v, 0.24, 'sine', 150, 42, p); }],
  howitzer: [0.1, (v, p) => { burst(0.9 * v, 0.6, 'lowpass', 1500, 90, p); tone(0.9 * v, 0.42, 'sine', 110, 30, p); }],
  rocket: [0.08, (v, p) => burst(0.5 * v, 0.55, 'bandpass', 500, 2600, p, 0, 1.4)],
  hit: [0.06, (v, p) => { burst(0.55 * v, 0.28, 'lowpass', 1400, 140, p); }],
  boom: [0.08, (v, p) => { burst(1 * v, 0.9, 'lowpass', 1600, 60, p); tone(0.8 * v, 0.5, 'sine', 95, 28, p); }],
  collapse: [0.3, (v, p) => { burst(1.1 * v, 1.9, 'lowpass', 1100, 45, p); tone(0.9 * v, 0.9, 'sine', 70, 24, p); burst(0.5 * v, 0.9, 'lowpass', 900, 80, p, 0.35); }],
  squash: [0.1, (v, p) => burst(0.4 * v, 0.13, 'lowpass', 700, 200, p)],
  die: [0.12, (v, p) => tone(0.18 * v, 0.24, 'sawtooth', 300 + Math.random() * 90, 120, p)],
  place: [0.1, (v) => { tone(0.6 * v, 0.18, 'sine', 120, 50); burst(0.5 * v, 0.3, 'lowpass', 900, 120); burst(0.14 * v, 0.5, 'highpass', 3000, 5000, 0, 0.1); }],
  click: [0.03, () => tone(0.14, 0.05, 'square', 900, 600)],
  order: [0.05, () => { tone(0.12, 0.06, 'square', 520, 520); tone(0.12, 0.07, 'square', 700, 700, 0, 0.06); }],
  select: [0.05, () => tone(0.13, 0.07, 'triangle', 620, 820)],
  deny: [0.15, () => tone(0.2, 0.18, 'sawtooth', 160, 110)],
  ready: [0.2, () => { tone(0.2, 0.14, 'triangle', 660, 660); tone(0.2, 0.22, 'triangle', 990, 990, 0, 0.12); }],
  alarm: [2, () => { for (let i = 0; i < 3; i++) tone(0.2, 0.17, 'sawtooth', 620, 420, 0, i * 0.2); }],
  win: [1, () => [523, 659, 784, 1047].forEach((f, i) => tone(0.28, 0.5, 'triangle', f, f, 0, i * 0.16))],
  lose: [1, () => [392, 330, 262, 196].forEach((f, i) => tone(0.28, 0.6, 'sawtooth', f, f * 0.97, 0, i * 0.24))],
};

export function play(name, vol = 1, pan = 0) {
  if (!ctx || !sound.on || vol < 0.03 || ctx.state !== 'running') return;
  const [gap, fn] = SOUNDS[name], now = ctx.currentTime;
  if (now - (last[name] ?? -9) < gap) return;
  last[name] = now;
  fn(vol, pan);
}

export function say(text) {
  if (sound.on && window.Android && window.Android.speak) window.Android.speak(text);
}
