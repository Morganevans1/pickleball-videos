# pixelfx (vendored)

These files are copied from [pixelfx](https://github.com/patch-gg/pixelfx) (commit 5294518, MIT License; see LICENSE here) so the game can stay one self-contained HTML file:

- `core/`: the whole core, unchanged.
- `fx/explosions/small-explosion.js`, `fx/impacts/blunt-hit.js`, `fx/impacts/hit-spark.js`, `fx/pickups/collect-burst.js` and the `_lib.js` files they use: unchanged.
- `fx/fire/roof-fire.js`: Elderford's own, pixelfx's `fire/campfire.js` with the logs, coals, sparks and room light taken out.

`index.js` lists what the game uses; `src/game/fx.ts` bakes them into sprite frames while the game runs.
