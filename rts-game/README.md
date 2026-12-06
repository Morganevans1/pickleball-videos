# RTS demo (working title)

A one-level, original medieval-fantasy real-time strategy demo that runs in the browser.

## Decisions so far

- **Setting:** original medieval fantasy (own names, units and art; not a recreation of any existing game).
- **Computer opponent:** a built-in rule-based AI plays every tick; a Claude "commander" sits on top and sets its strategy every so often (what to build, when to attack, where to scout).
- **Difficulty:** four levels (proposed names: Squire, Knight, Warlord, Conqueror).
- **Units for the demo:** Worker, Swordsman, Archer, Rider, Catapult.

## Art pipeline

Units are not hand-drawn. Each is a small 3D model made of simple shapes (spheres, boxes, cylinders, capsules) hung on a skeleton, and each animation is a set of joint angles over time. When the game loads, a small software renderer draws every animation from sixteen real facings (one every 22.5°) and turns the result into pixel art: five shades per material, dark edges where parts overlap, a coloured outline and a baked ground shadow. Each frame is trimmed to its content and packed into a sheet of palette codes, so team colours are a palette swap.

- `src/art/` – maths, palette, skeleton/pose system, renderer, baker, unit and tree models, grass texture
- `src/preview/` – the unit art preview page

## Commands

```sh
npm install
npm run build      # writes dist/preview.html (single self-contained file)
npm run typecheck
```

The game itself is not written yet.
