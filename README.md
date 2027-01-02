# The Game

A small real-time strategy game for Android in the spirit of the classic base builders: build a base,
harvest crystals, train an army and destroy the computer opponent. One level, three difficulties.
The game runs offline and needs no permissions except vibration. Its UI is in German.

![Base](docs/base.png)
![Attack](docs/attack.png)

## Install

Download the APK from the [latest release](https://github.com/marklechtermann/the-game/releases/latest)
on the phone and open it. Android 8 or newer. Android asks once to allow installs from the browser.

## Controls

| Gesture | Effect |
| ------ | ------ |
| Drag | Move the map |
| Two fingers | Zoom, twist to turn the map. "Basis" straightens it |
| Tap a unit, then the ground or an enemy | Select, then move or attack |
| Double tap a unit | Select all units of this type on the screen |
| Hold and drag | Selection box |
| "Angriffsmarsch", then tap | Move and attack everything on the way |
| Tap an item on the right | Build. Tap "Fertig" to place a building |

With a mouse (in a browser, or connected to the phone):

| Mouse | Effect |
| ------ | ------ |
| Left click, left drag | Select or command, selection box |
| Right drag, middle drag, wheel | Move the map, turn and tilt it, zoom |
| Click "Fertig", then move over the map | The building follows the mouse. Left click builds it, right click puts it off |

Start with a power plant, then a refinery, barracks and a factory. The hint in the upper left names the
next step. You win when every enemy building except the gun turrets is gone.

## How it is built

The game is plain JavaScript in `app/src/main/assets/www`, drawn in 3D with [Three.js](https://threejs.org)
(WebGL 2), without a build step. A small Kotlin activity shows it full screen in a WebView and lends it the
phone's voice for announcements. Units and buildings are models built by script with Blender. Ground, water,
trees and effects are generated at start, and `audio.js` synthesises the sounds. On slow phones the game
lowers its resolution by itself; "Bildrate" in the pause menu shows the frame rate.
The only sound file is the title music, `music/title-theme.mp3`, made with Suno.

| File | Content |
| ------ | ------ |
| `js/data.js` | Costs, speeds, weapons, difficulty: change the balance here |
| `js/map.js` | The level, its hills and how the ground is painted |
| `js/sim.js`, `js/path.js` | Simulation and pathfinding, no browser APIs |
| `js/ai.js` | The computer opponent |
| `js/render.js` | Camera, light and one frame |
| `js/land.js` | Ground, water, rocks, trees, crystals |
| `js/models.js`, `js/shade.js` | Loading and drawing the models, fog of war |
| `js/fx.js` | Smoke, fire, shots and marks |
| `models/` | Geometry and textures, made by `tools/models` |
| `js/main.js`, `js/input.js`, `js/ui.js` | Game states, touch, sidebar and menus |

To try a change in a desktop browser:

```sh
python3 -m http.server -d app/src/main/assets/www 8000
```

To change a model, edit `tools/models/models.py` and build it with Blender 4.2 LTS and ffmpeg. `tex=0.25 spp=2`
gives a quick draft:

```sh
BLENDER=/path/to/blender tools/models/build.sh tank -- tex=0.25 spp=2
```

Build an APK with JDK 21 and the Android SDK: `./gradlew assembleDebug`.

## Releases

Every push to `main` that touches more than Markdown builds a signed APK and publishes it as a GitHub
release (`.github/workflows/release.yml`). The version is the highest `v*` tag plus one patch, or
`version.txt` when that is higher.

As in Hydra, the repository variable `LINUX_RUNNER` names the build runner, and without it the job runs on
`ubuntu-latest`. To use the self-hosted runner:

```sh
sudo ~/bin/setup-github-runner.sh the-game
gh variable set LINUX_RUNNER -R marklechtermann/the-game -b '["self-hosted","linux","t3code"]'
```

Signing uses the repository secrets `SIGNING_KEYSTORE_BASE64`, `SIGNING_KEYSTORE_PASSWORD`,
`SIGNING_KEY_ALIAS` and `SIGNING_KEY_PASSWORD`. Keep the keystore: Android only installs an update that is
signed with the same key.
