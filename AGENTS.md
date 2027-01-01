# AGENTS.md

The Game is a real-time strategy game for Android: JavaScript and Canvas in `app/src/main/assets/www`,
shown by one Kotlin activity in a WebView. See README.md for the file overview, build and release.

- Documents, comments and commit messages are in English. The game's UI is in German.
- No libraries, no bundler, no image or sound files. Graphics come from `sprites.js`, sounds from `audio.js`.
- `sim.js`, `path.js`, `ai.js`, `map.js` (except `paintTerrain`) and `data.js` use no browser APIs, so a
  whole game can run in Node. The simulation reports what happened through `world.events`.
- Distances in the simulation are tiles; `PX` (48) converts them to world pixels for drawing.
- A new file type in `www` needs its MIME type in `MainActivity.kt`.
- Never commit keystores or passwords.
