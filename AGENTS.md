# AGENTS.md

The Game is a real-time strategy game for Android: JavaScript and WebGL in `app/src/main/assets/www`,
shown by one Kotlin activity in a WebView. See README.md for the file overview, build and release.

- Documents, comments and commit messages are in English. The game's UI is in German.
- The only library is Three.js 0.180.0 in `js/vendor`, unchanged. No bundler, no sound files except the title music:
  `audio.js` makes the sound effects.
- Units and buildings are 3D models. Change them in `tools/models/models.py` and run `tools/models/build.sh`;
  never edit the files in `www/models` by hand. Everything else (ground, water, trees, effects) is made by code.
- **`app/src/main/assets/www/music/title-theme.mp3` is the title music**, chosen by Mark: it belongs on the
  title screen. It is not wired up yet. That needs `"mp3" to "audio/mpeg"` in `TYPES` in `MainActivity.kt`,
  playback that stops when a game starts or the app is suspended, and respect for the sound setting.
- The simulation is flat. Hills (`makeRelief`) are only for the eye; `renderer.toWorld` and `toScreen` allow for them.
- `sim.js`, `path.js`, `ai.js`, `map.js` (except `paintTerrain`) and `data.js` use no browser APIs, so a
  whole game can run in Node. The simulation reports what happened through `world.events`.
- Distances are tiles, in the 3D scene too: map x, y is x, z there, and y is up. `PX` (48) is pixels per tile at zoom 1.
- A new file type in `www` needs its MIME type in `MainActivity.kt`.
- Never commit keystores or passwords.
