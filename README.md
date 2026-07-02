# Clash Lite — a Clash of Clans clone

A browser-based Clash of Clans clone written in vanilla JavaScript and Canvas 2D. No dependencies, no build step, no external assets — all art is drawn procedurally.

## Run it

Serve the folder statically and open it in a browser:

```sh
python3 -m http.server 8080
# then open http://localhost:8080
```

## How to play

- **Village**: drag to pan, scroll to zoom, click a building to select it (Upgrade / Move / Info), click full mines and collectors to gather gold and elixir.
- **Shop**: buy buildings and click an empty spot to place them. Two builders limit concurrent constructions; timers run in seconds.
- **Army**: queue troops in the Barracks panel — Barbarian, Archer, Goblin, Giant, Wall Breaker. Army Camps set your capacity.
- **Attack!**: a procedurally generated enemy village scaled to your Town Hall level. Click outside the red no-deploy zone to drop troops. Troops fight on their own (goblins raid resources, giants tank defenses, wall breakers blow up walls) while cannons, archer towers and mortars fight back. Earn stars at 50% destruction, Town Hall destroyed, and 100% — loot and trophies are yours to keep.
- Progress autosaves to `localStorage`, including offline resource production and timers.

## Code layout

| File | Role |
|---|---|
| `js/config.js` | All game data: buildings, troops, levels, balance |
| `js/state.js` | Canonical game state, save/load |
| `js/iso.js`, `js/sprites.js`, `js/render.js` | Isometric camera, procedural art, scene rendering |
| `js/buildings.js`, `js/economy.js`, `js/army.js` | Placement, construction, resources, training |
| `js/battle.js`, `js/combat.js` | Enemy village generation, battle lifecycle, troop/defense AI |
| `js/ui.js`, `css/style.css` | HUD, panels, overlays |
| `js/main.js` | Game loop, input, boot, autosave |

`ARCHITECTURE.md` documents the module contracts in detail.
