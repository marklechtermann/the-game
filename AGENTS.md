# AGENTS.md

The Game is a real-time strategy game for Android: JavaScript and Canvas in `app/src/main/assets/www`,
shown by one Kotlin activity in a WebView. See README.md for the file overview, build and release.

- Documents, comments and commit messages are in English. The game's UI is in German.
- No libraries, no bundler, no image or sound files except the title music. Graphics come from `sprites.js`,
  sound effects from `audio.js`.
- **`app/src/main/assets/www/music/title-theme.mp3` is the title music**, chosen by Mark: it belongs on the
  title screen. It is not wired up yet. That needs `"mp3" to "audio/mpeg"` in `TYPES` in `MainActivity.kt`,
  playback that stops when a game starts or the app is suspended, and respect for the sound setting.
- `sim.js`, `path.js`, `ai.js`, `map.js` (except `paintTerrain`) and `data.js` use no browser APIs, so a
  whole game can run in Node. The simulation reports what happened through `world.events`.
- Distances in the simulation are tiles; `PX` (48) converts them to world pixels for drawing.
- A new file type in `www` needs its MIME type in `MainActivity.kt`.
- Never commit keystores or passwords.
