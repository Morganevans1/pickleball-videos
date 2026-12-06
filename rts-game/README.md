# Elderford

A one-level, original medieval-fantasy real-time strategy game that runs in the browser. You hold the south-west of a river valley. The Red Barony holds the north-east. Between you are two fords and, on a sandbar in the river, the richest gold mine in the land. Raze every building of the Red Barony while keeping at least one of your own standing.

The whole game is one self-contained HTML file. It has no engine, no image files and no audio files. The units, buildings and terrain are modelled and rendered into pixel art when the page loads, and the sound and music are synthesised as they play. Explosions, fire and hit sparks come from [pixelfx](https://github.com/patch-gg/pixelfx) (MIT), simulated and baked into sprite frames in the first seconds after the page loads.

## Playing

```sh
npm install
npm run build        # writes dist/game.html and dist/preview.html
```

Open `dist/game.html` in a browser. The title screen runs a computer-vs-computer battle behind the menu. Pick a foe and press **To battle**.

### Controls

On an iPad or other touchscreen:

| Gesture | Does |
| --- | --- |
| Tap | Select a unit or building. Double-tap a unit to select every one of that kind on screen. |
| Tap, with units selected | The obvious order: the ground to move, an enemy to attack, a mine or trees to gather, your unfinished building to help build it. |
| Press, hold, drag | Draw a selection box. Or tap **Box** in the side bar, then drag. |
| Drag · pinch | Scroll the map · zoom. Tap or drag the minimap to look elsewhere. |
| Buttons, bottom right | Orders, building and training. Press and hold one to see its cost and what it does. |
| Build | Select a worker, tap Build, choose a building, drag the plan into place, then tap the plan. |
| Side bar | **Army** selects every soldier (tap twice to look at them). Hold **1**, **2** or **3** to keep the selection as a group, and tap it to select them. **Alert** looks at the latest trouble. |

With a mouse, or a trackpad, and a keyboard:

| Input | Does |
| --- | --- |
| Left click / drag | Select a unit or building; drag a box for a group. Shift adds or removes. Double-click or Ctrl-click selects all of that kind on screen. |
| Right click | The obvious order: move, attack, gather gold or lumber, return goods, repair. With a building selected it sets the rally point. On a trackpad, click with two fingers or Option-click. |
| Shift + order | Queue the order after the current one. |
| A, M, P, H, S | Attack-move, move, patrol, hold ground, stop. |
| B, then a letter | With workers selected, open the build menu and choose a building, then click where it goes. |
| Letters on a building | Train or research, using the key shown on each button. |
| Ctrl or Option + 1–9, then 1–9 | Make a control group, then select it. Press the number twice to look at it. |
| . (full stop) | Select the next idle worker. |
| Space | Tap it to jump to the latest alert. Hold it and drag to move the map. |
| Two-finger scroll · pinch | On a trackpad, scroll the map · zoom. A mouse wheel, Option + scroll, and + / − zoom. |
| Arrows, screen edges, middle drag | Scroll. Click or drag on the minimap. |
| Esc / ` / F10 | Cancel, or open the pause menu (sound, music, game speed, restart). The iPad's Magic Keyboard has no Esc key: use ` (left of 1). |

On an iPad with a Magic Keyboard, both sets work at once. Fingers use the touch controls; moving the trackpad pointer switches to the mouse controls (the side bar hides and hover tips appear); the keyboard works with either. Hold Shift while tapping with a finger to add a unit to the selection, queue an order, or add a box to the selection.
| Enter | Open the cheat box. |

### What's in it

- **Units:** Worker, Swordsman, Archer, Rider and Catapult. Arrows and catapult stones are real projectiles; stones do splash damage.
- **Buildings:** Town Hall, Farm, Barracks, Lumber Mill, Forge, Stable and Watch Tower.
- **Upgrades:** Barbed Arrows (at the mill), Tempered Blades and Chain Armour (at the forge).
- **Economy:** gold, lumber and food. Mines run dry, trees fall and leave stumps, and the food cap is 60.
- **The map:** 64×64 tiles with a river, two shallow fords that slow units down, and a rich middle mine.
- **Interface:** fog of war with remembered buildings, a minimap, control groups, a command card with tooltips, alerts and a pause menu. After the battle there is an end screen with a tally of the match.

### Cheats

Press Enter and type one of these:

| Cheat | Effect |
| --- | --- |
| `midas` | +5000 gold and lumber |
| `farsight` | toggle the fog of war |
| `haste` | toggle 4× game speed |
| `conquest` | win now |
| `surrender` | lose now |

## The computer opponent

### Built-in AI

The built-in AI (`src/game/ai.ts`) plays every unit, every tick. It runs an economy, builds farms before it gets supply-blocked and follows a build plan. It saves up for its next building, trains a unit mix, researches upgrades and scouts. It attacks in growing waves, defends its base and retreats from fights it is losing. It also expands to the middle mine: on schedule at the higher levels, and when its home mine runs low at every level.

The four difficulty levels change how quickly it thinks, how many actions it gets per minute, how big its economy grows, when it first attacks and how hard it hits. They also change how much it micro-manages, whether it scouts and expands, and how many towers it builds. Only Conqueror gathers faster than you, and its description says so.

| Level | Character |
| --- | --- |
| Squire | Slow, attacks late with small groups. For learning the controls. |
| Knight | A fair fight: scouts, builds a sound economy, attacks in waves. |
| Warlord | Quick, focuses fire, expands early, pulls back the wounded. |
| Conqueror | Reacts instantly, micro-manages every fight, gathers 25% faster. |

`npm run ladder` plays headless computer-vs-computer matches to check that each level beats the one below. The last run went 8–0 for the stronger side at every step.

### Claude commander (optional)

When the page runs as a Claude artifact, the title screen offers to let Claude command the Red Barony. Claude never controls units directly. About once a minute, and sooner after a big moment such as losing a building, Claude is shown only what the enemy side has seen. It replies with a strategy in JSON: posture, what to build, the army mix, research, a target, a worker count, whether to attack or retreat now, and an optional taunt. The built-in AI carries that strategy out. The game never waits on Claude:

- Calls use the quick model.
- There are at most 15 calls per battle and at least 25 seconds between them.
- Every field of the reply is checked before it is used.
- If Claude isn't available, the badge says so and the built-in AI plays on alone.
- The player can stop the commander at any time.

After a battle, **Ask Claude for a debrief** streams a short after-action report written from the battle's chronicle.

Outside an artifact, the toggle and the debrief button stay hidden.

## How it is built

TypeScript and the Canvas 2D API, bundled by esbuild and inlined into one HTML file (`scripts/build.mjs`).

- `src/art/`: the art pipeline. Units, buildings, trees and the gold mine are small 3D models made of simple shapes, some hung on skeletons. Each animation is a set of joint angles over time. At load, a software ray-caster draws every frame from 16 facings into five-shade, palette-coded pixel art. That art has dark edges, outlines and baked shadows, and team colours are a palette swap. Buildings are stretched in depth to sit on the tile grid under the 42° camera.
- `src/game/data.ts`: units, buildings, upgrades, the economy and the difficulty levels.
- `src/game/map.ts`, `path.ts`: the map, with its river, fords, forests and mines, plus A* pathfinding with unit avoidance.
- `src/game/world.ts`: the simulation at a fixed 20 ticks a second. It covers orders, gathering, building, training, combat, projectiles, vision and victory.
- `src/game/ai.ts`: the built-in AI. `commander.ts`: the Claude layer and the debrief prompt.
- `src/game/view.ts`, `ground.ts`: drawing. The terrain is painted once. Sprites are depth-sorted and drawn with shadows, particles, health bars and smooth fog.
- `src/game/fx.ts`, `src/vendor/pixelfx/`: effects from pixelfx (MIT License, by Patch and Hugo Duprez; see the LICENSE there). A collapsing building explodes into fire and a smoke column, catapult stones thump into dust, blows and arrows throw sparks, research finishes in a gold burst, and badly damaged buildings burn on their roofs. pixelfx paints each effect pixel by pixel, so `fx.ts` plays each one through once, in 4 ms slices of spare time after the page loads, crops every frame and packs it into an atlas. Until an effect is ready, the view's own particles stand in.
- `src/game/ui.ts`, `icons.ts`, `game.html`: input, the command card, the info panel, the minimap and the screens. `touch.ts`: touch gestures; with a mouse, nothing changes. The trackpad and keyboard handling (two-finger click, scroll, Safari's pinch events, Space, Shift with taps) is in `ui.ts`.
- `src/game/audio.ts`: synthesised sound effects and generative music, built with Web Audio.
- `src/preview/`: the unit art preview page (`dist/preview.html`).

```sh
npm run typecheck
npm run ladder                          # every neighbouring pair of levels
npm run ladder -- knight warlord 6      # one pair, six seeds
```
