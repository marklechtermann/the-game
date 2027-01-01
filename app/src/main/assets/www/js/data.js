// All game balance lives here. Distances are in tiles, times in seconds, angles in radians.

export const TEAMS = [
  { name: 'Spieler', main: '#3b76b6', hull: '#5b7389', dark: '#24507f', light: '#8fc0f2', dot: '#58b0ff' },
  { name: 'Computer', main: '#b4392d', hull: '#85544b', dark: '#74211a', light: '#ee8a78', dot: '#ff5240' },
];

export const WEAPONS = {
  rifle: { range: 4, cooldown: 0.55, dmg: 9, kind: 'bullet', sound: 'rifle', vs: { none: 1, light: 0.5, heavy: 0.2, building: 0.2 } },
  mg: { range: 4.6, cooldown: 0.18, dmg: 6, kind: 'bullet', sound: 'mg', vs: { none: 1, light: 0.7, heavy: 0.22, building: 0.2 } },
  rocket: { range: 5.6, cooldown: 2.3, dmg: 46, kind: 'rocket', speed: 8.5, splash: 0.4, sound: 'rocket', vs: { none: 0.3, light: 1, heavy: 1, building: 0.9 } },
  cannon: { range: 5, cooldown: 1.7, dmg: 42, kind: 'shell', speed: 15, splash: 0.35, sound: 'cannon', vs: { none: 0.5, light: 1, heavy: 1, building: 0.8 } },
  twin: { range: 5.5, cooldown: 1.9, dmg: 88, kind: 'shell', speed: 15, splash: 0.5, twin: true, sound: 'cannon', vs: { none: 0.6, light: 1, heavy: 1, building: 0.9 } },
  howitzer: { range: 9.5, min: 2.5, cooldown: 4, dmg: 85, kind: 'arc', speed: 7, splash: 1.5, sound: 'howitzer', vs: { none: 1.1, light: 0.8, heavy: 0.55, building: 1.35 } },
  turret: { range: 6.6, cooldown: 1.4, dmg: 48, kind: 'shell', speed: 16, splash: 0.35, sound: 'cannon', vs: { none: 0.7, light: 1, heavy: 1, building: 0.6 } },
};

export const UNITS = {
  rifle: { name: 'Schütze', cat: 'infantry', cost: 100, time: 3.5, hp: 55, armor: 'none', speed: 1.5, turn: 14, sight: 5.5, r: 0.17, weapon: 'rifle', desc: 'Billig. Gut gegen Infanterie.' },
  rocket: { name: 'Raketentrupp', cat: 'infantry', cost: 250, time: 6, hp: 50, armor: 'none', speed: 1.25, turn: 14, sight: 6, r: 0.17, weapon: 'rocket', desc: 'Stark gegen Panzer und Gebäude.' },
  buggy: { name: 'Späher', cat: 'vehicle', cost: 400, time: 7, hp: 150, armor: 'light', speed: 3.3, turn: 5, sight: 8, r: 0.34, weapon: 'mg', turret: 7, desc: 'Schnell, deckt viel Karte auf.' },
  tank: { name: 'Kampfpanzer', cat: 'vehicle', cost: 750, time: 12, hp: 340, armor: 'heavy', speed: 2, turn: 3, sight: 6.5, r: 0.42, weapon: 'cannon', turret: 3.2, crush: true, desc: 'Das Rückgrat der Armee.' },
  arty: { name: 'Artillerie', cat: 'vehicle', cost: 900, time: 14, hp: 130, armor: 'light', speed: 1.5, turn: 2.4, sight: 6.5, r: 0.42, weapon: 'howitzer', needs: 'radar', desc: 'Große Reichweite, schwach im Nahkampf.' },
  heavy: { name: 'Kolosspanzer', cat: 'vehicle', cost: 1500, time: 20, hp: 820, armor: 'heavy', speed: 1.25, turn: 2, sight: 6.5, r: 0.5, weapon: 'twin', turret: 2.2, crush: true, needs: 'radar', desc: 'Zwei Kanonen, dicke Panzerung.' },
  harvester: { name: 'Sammler', cat: 'vehicle', cost: 1000, time: 14, hp: 600, armor: 'heavy', speed: 1.7, turn: 2.6, sight: 4.5, r: 0.46, crush: true, desc: 'Bringt Kristalle zur Raffinerie.' },
};

export const BUILDINGS = {
  yard: { name: 'Bauhof', w: 3, h: 3, cost: 3000, time: 30, hp: 1700, power: 0, sight: 7 },
  power: { name: 'Kraftwerk', w: 2, h: 2, cost: 300, time: 7, hp: 550, power: 100, sight: 4, desc: 'Liefert 100 Energie.' },
  refinery: { name: 'Raffinerie', w: 3, h: 2, cost: 1500, time: 14, hp: 950, power: -30, sight: 5, needs: 'power', desc: 'Kristalle werden zu Geld. Mit Sammler.' },
  barracks: { name: 'Kaserne', w: 2, h: 2, cost: 400, time: 8, hp: 650, power: -15, sight: 5, needs: 'power', desc: 'Bildet Infanterie aus.' },
  factory: { name: 'Waffenfabrik', w: 3, h: 3, cost: 1500, time: 15, hp: 1100, power: -35, sight: 5, needs: 'refinery', desc: 'Baut Fahrzeuge.' },
  radar: { name: 'Radar', w: 2, h: 2, cost: 1000, time: 12, hp: 600, power: -40, sight: 11, needs: 'factory', desc: 'Für Artillerie und Kolosspanzer.' },
  turret: { name: 'Geschützturm', w: 1, h: 1, cost: 500, time: 8, hp: 520, power: -12, sight: 7.5, needs: 'barracks', weapon: 'turret', turret: 3, desc: 'Verteidigt die Basis.' },
};

export const BUILD_LIST = {
  building: ['power', 'refinery', 'barracks', 'factory', 'turret', 'radar'],
  infantry: ['rifle', 'rocket'],
  vehicle: ['tank', 'harvester', 'buggy', 'arty', 'heavy'],
};
export const PRODUCER = { building: 'yard', infantry: 'barracks', vehicle: 'factory' };
export const LOAD_MAX = 500;

export const DIFFICULTY = {
  easy: { name: 'Leicht', income: 0.7, build: 0.65, firstAttack: 330, interval: 190, wave: 4, grow: 1, cap: 16 },
  normal: { name: 'Normal', income: 1, build: 0.9, firstAttack: 230, interval: 140, wave: 6, grow: 2, cap: 26 },
  hard: { name: 'Schwer', income: 1.6, build: 1.25, firstAttack: 160, interval: 100, wave: 8, grow: 3, cap: 38 },
};
