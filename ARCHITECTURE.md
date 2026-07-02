# Clash Lite — ARCHITECTURE.md (BINDING CONTRACT, v1)

This document is the contract between 5 engineers working in parallel with no communication.
If your code deviates from a name, signature, shape, or behavior written here, integration fails.
When this doc gives you freedom ("engineer's choice"), anything reasonable is fine — but every
name and shape written in `code font` is LAW.

Deliverables already written by the architect (do NOT rewrite them): `ARCHITECTURE.md`,
`index.html`, `js/config.js`, `js/state.js`.

---

## 0. Ground rules (all engineers)

1. Vanilla JS + Canvas 2D + DOM only. No libraries, no network, no images/audio/fonts, no build step.
2. **No ES modules.** No `import`/`export` anywhere. Each file defines its global(s) with
   `var Name = (function () { ... return api; })();` (or a plain object literal for pure data).
3. **No top-level side effects.** Files only define globals. No DOM access, no timers, no calls into
   other modules at load time. All wiring happens inside `init()` functions that `js/main.js` calls
   (exception: `js/main.js` itself registers a `DOMContentLoaded` listener at top level).
4. Cross-module calls happen only at runtime, so script order only matters for definitions.
   Still, when calling another module from a hot path that might run before full boot, guard
   defensively: `if (typeof Render !== 'undefined' && Render.addParticleBurst) ...`.
5. Guard all DOM lookups: `var el = document.getElementById('hud-top'); if (!el) return;`.
6. Never throw on bad input. Mutating APIs return a **Result object** (section 8.1) instead.
7. After writing each JS file run `node --check <file>` and fix syntax errors.
8. Write ONLY the files you own. Everything you need from other modules is specified here.
9. All time durations in game state are **milliseconds** (`...Ms` suffix). All rates in config are
   per-second (`...PerSec`, `...Sec`) — convert at use site. Positions are **float grid units**.
10. Resource amounts are stored as floats; **display them floored** (`Math.floor`).

## 1. Files, globals, and script load order

`index.html` loads scripts in EXACTLY this order (already written):

| # | file | global(s) defined | owner |
|---|------|-------------------|-------|
| 1 | `js/config.js` | `CONFIG` | architect (done) |
| 2 | `js/iso.js` | `Iso` | render engineer |
| 3 | `js/sprites.js` | `Sprites` | render engineer |
| 4 | `js/state.js` | `State`, `game` | architect (done) |
| 5 | `js/buildings.js` | `Buildings` | village engineer |
| 6 | `js/economy.js` | `Economy` | village engineer |
| 7 | `js/army.js` | `Army` | village engineer |
| 8 | `js/combat.js` | `Combat` | battle engineer |
| 9 | `js/battle.js` | `Battle` | battle engineer |
| 10 | `js/render.js` | `Render` | render engineer |
| 11 | `js/ui.js` | `UI` | ui engineer (+ `css/style.css`) |
| 12 | `js/main.js` | `Main` | integrator |

## 2. Coordinate system & time model (memorize this)

### 2.1 Grid space
- The world is a **40×40 grid** (`CONFIG.GRID_SIZE`), isometric diamond. Tile coords `(0,0)` is the
  **top corner** of the diamond; **x grows to the right-down edge, y grows to the left-down edge**
  ("x right, y down" in grid space).
- ALL game positions are **FLOAT GRID UNITS**. Buildings sit on integer tiles: a building at
  `{x, y}` with `size s` occupies tiles `x..x+s-1` × `y..y+s-1` (integers). Troops/projectiles use
  float positions; `(x, y)` is the entity's ground/center point.
- The **center of a building's footprint** is `(b.x + s/2, b.y + s/2)` — this is the anchor render
  passes to sprites, and the point defenses/troops measure ranges from (except troop→building
  attack range, which measures to the footprint rectangle's nearest point, section 5.8).
- Distances/ranges/speeds are in **tiles** and **tiles/sec**.

### 2.2 Screen space & Iso
- **ONLY `js/iso.js` converts grid↔screen.** Nobody else does iso math. World pixel scale at
  zoom 1: one tile is a diamond `CONFIG.iso.tileW = 64` px wide, `CONFIG.iso.tileH = 32` px tall:
  `worldX = (gx - gy) * 32`, `worldY = (gx + gy) * 16`. Camera = `{x, y, zoom}` where `(x,y)` is
  the world point shown at canvas center. Screen: `sx = (worldX - cam.x) * zoom + canvasW/2`, same
  for y. Zoom clamped to `[CONFIG.camera.minZoom, CONFIG.camera.maxZoom]`.
- Canvas is sized to the window in CSS pixels (no devicePixelRatio scaling). `main.js` owns canvas
  sizing and calls `Iso.resize(w, h)`.

### 2.3 Time model
- `main.js` runs a `requestAnimationFrame` loop with a **fixed-step simulation accumulator**:
  sim advances in fixed **50 ms ticks (20 ticks/sec, `CONFIG.battle.tickMs`)**. Per tick, main calls
  `Battle.tick(50)` (battle mode only) then always `Buildings.tick(50)`, `Economy.tick(50)`,
  `Army.tick(50)`.
- **Rendering is per-animation-frame**: `Render.draw(nowMs)` every rAF, interpolation not required
  (20 Hz sim + smooth effects looks fine).
- All countdowns are stored as **remaining milliseconds** (never wall-clock deadlines). Offline
  progress: the save file stores `savedAt` (epoch ms); on boot main computes
  `elapsed = clamp(Date.now() - savedAt, 0, 24h)` and calls `Economy.catchUp(elapsed)`,
  `Buildings.catchUp(elapsed)`, `Army.catchUp(elapsed)`. Same mechanism when the tab was hidden
  (section 5.12).

## 3. Canonical data shapes (exact field names)

### 3.1 The global mutable game state — `game` (defined in js/state.js)
```js
game = {
  mode: 'village' | 'battle',
  resources: { gold: number, elixir: number },      // floats
  trophies: number,                                  // int >= 0
  buildings: [ Building, ... ],                      // the player's village
  army: { barbarian: n, archer: n, goblin: n, giant: n, wallbreaker: n },  // all keys always present
  trainingQueue: [ TrainingEntry, ... ],             // FIFO, head is training
  nextId: number,                                    // next entity id (int, monotonic)
  battle: null | BattleState,                        // NEVER persisted
  selectedId: number | null                          // selected village building id (transient, not saved)
}
```
Mutate `game` in place — never reassign the `game` variable (only `State` does).

### 3.2 Building (village)
```js
Building = {
  id: number,             // unique int from game.nextId++
  type: string,           // key into CONFIG.buildings: 'townhall'|'goldmine'|'elixircollector'|
                          // 'goldstorage'|'elixirstorage'|'barracks'|'armycamp'|'cannon'|
                          // 'archertower'|'mortar'|'wall'
  level: number,          // 1..maxLevel = completed level. 0 = brand new, still being built (NOT functional)
  x: number, y: number,   // int top-left tile of footprint
  constructing: boolean,          // true while a build or upgrade runs
  constructionKind: 'build' | 'upgrade' | null,
  pendingLevel: number,           // level it becomes when construction finishes (0 when idle)
  buildRemainingMs: number,       // counts down; 0 when idle
  buildTotalMs: number,           // total duration of current construction; 0 when idle
  stored: number                  // uncollected resources (goldmine/elixircollector only; 0 otherwise)
}
```
Rules: while `constructing && constructionKind==='build'` the building is non-functional (level 0).
While upgrading, the building stays functional at its current `level`, **except production**:
mines/collectors do not produce while `constructing` (any kind). Capacities (storage, army camp,
TH) always count at current `level` (level 0 contributes nothing). Construction progress for bars:
`1 - buildRemainingMs / buildTotalMs`. **Walls have `buildTimeSec 0` at every level: they complete
instantly on purchase/upgrade, never set `constructing`, and never occupy a builder.**

### 3.3 TrainingEntry
```js
TrainingEntry = {
  id: number,          // unique int (game.nextId++)
  type: string,        // troop key: 'barbarian'|'archer'|'goblin'|'giant'|'wallbreaker'
  remainingMs: number, // only the HEAD entry counts down
  totalMs: number      // full train time (after barracks trainTimeMult), for progress display
}
```

### 3.4 BattleState — `game.battle`
```js
BattleState = {
  enemyTH: number,                    // difficulty used for generation (1..5)
  timeLeftMs: number,                 // starts CONFIG.battle.durationSec*1000, counts down
  tick: number,                       // int, incremented per sim tick
  buildings: [ BattleBuilding, ... ],
  troops: [ BattleTroop, ... ],       // dead troops are REMOVED from this array
  projectiles: [ Projectile, ... ],
  noDeploy: number[],                 // length 1600 (40*40); index = ty*40+tx; 1 = deploy forbidden.
                                      // Computed ONCE at battle start: union of ALL enemy footprints
                                      // (walls included) inflated by CONFIG.battle.noDeployInflation
                                      // tiles, clipped to the grid. Never updated during battle.
  deployed: { troopType: count },     // stats for the summary (all 5 keys present)
  totalWeight: number,                // count of NON-WALL buildings at start
  destroyedWeight: number,            // count of destroyed NON-WALL buildings
  thDestroyed: boolean,
  stars: number,                      // 0..3, kept current by Battle.tick
  loot: { gold: number, elixir: number },          // accrued so far (credited per destroyed building)
  lootAvailable: { gold: number, elixir: number }, // total lootable at start (for UI "of X")
  ended: boolean,                     // true => sim frozen, result available
  result: null | 'victory' | 'defeat',
  resultShown: boolean                // main sets true after calling UI.showBattleResult once
}
```
Destruction % = `Math.floor(destroyedWeight / totalWeight * 100)` (walls excluded by construction
of the weights). Stars: `+1` if pct ≥ 50, `+1` if `thDestroyed`, `+1` if pct ≥ 100.
`result = stars > 0 ? 'victory' : 'defeat'`.

### 3.5 BattleBuilding
```js
BattleBuilding = {
  id: number, type: string, level: number,   // same meaning as Building (level >= 1 always)
  x: number, y: number, size: number,        // size copied from CONFIG for convenience
  hp: number, maxHp: number,                 // floats; maxHp from CONFIG level entry
  destroyed: boolean,
  // defenses only (cannon/archertower/mortar) — present on all, unused otherwise:
  cooldownMs: number,        // time until it may fire again; counts down; fire when <= 0 and target valid
  targetId: number | null,   // BattleTroop id
  facing: number,            // radians, angle toward current/last target in GRID space (atan2(dy,dx))
  // loot carried (credited to battle.loot the moment this building is destroyed):
  lootGold: number, lootElixir: number
}
```

### 3.6 BattleTroop
```js
BattleTroop = {
  id: number, type: string,        // troop key
  x: number, y: number,            // float grid units
  hp: number, maxHp: number,
  state: 'idle' | 'moving' | 'attacking' | 'dead',   // 'dead' only transiently within a tick; dead troops are removed
  targetId: number | null,         // BattleBuilding id (wall or building)
  cooldownMs: number,              // attack cooldown, counts down
  facing: number,                  // radians in grid space (direction of movement/attack)
  walkPhase: number,               // float cycles; combat adds speed*dtSec*1.6 while moving; sprites bob on frac(walkPhase)
  stuckMs: number                  // time spent blocked; drives wall-attack fallback (combat internal but on the shape)
}
```

### 3.7 Projectile
```js
Projectile = {
  id: number,
  kind: 'cannon' | 'arrow' | 'mortar',  // arrow used by archer towers AND archer troops
  sx: number, sy: number,          // start point (grid, floats)
  tx: number, ty: number,          // destination point (grid). For homing shots combat updates tx/ty
                                   //   to the live target position each tick; for mortar it is FIXED.
  x: number, y: number,            // current position, combat moves it; render draws here
  progress: number,                // 0..1 along sx,sy -> tx,ty (render uses this for the mortar arc)
  speed: number,                   // tiles/sec
  damage: number,
  splashRadius: number,            // 0 = single target
  targetTroopId: number | null,    // defense shot: troop to damage on arrival (homing)
  targetBuildingId: number | null  // troop arrow: building to damage on arrival
}
```
Impact rules (combat): when `progress >= 1` — if `splashRadius > 0` damage every **troop** within
`splashRadius` tiles of `(tx,ty)` (full damage, no falloff); else if `targetTroopId` damage that
troop if still alive (if it died mid-flight the shot fizzles harmlessly); else if
`targetBuildingId` damage that building if not destroyed. Mortar shells are NOT homing: they land
where the target stood at fire time.

### 3.8 Enemy village generation parameters (in CONFIG, consumed by Battle)
```js
CONFIG.enemyVillages = { '1': EnemyGen, ..., '5': EnemyGen }
EnemyGen = {
  thLevel: number,
  wallRingRadius: number,     // half-side, tiles from grid center (20,20); ring is the square perimeter
  wallLevel: number,          // 1..3
  storedGold: number, storedElixir: number,   // enemy stores; lootable = stored * CONFIG.battle.lootFraction
  buildings: [ { type: string, level: number, count: number }, ... ]  // excludes townhall & walls
}
```

## 4. CONFIG reference (js/config.js — already written; read it)

Shape summary (all data lives there, no magic numbers in your code):

- `CONFIG.GRID_SIZE = 40`, `CONFIG.SAVE_KEY = 'clash_lite_save_v1'`, `CONFIG.MAX_BUILDERS = 2`,
  `CONFIG.AUTOSAVE_MS = 5000`, `CONFIG.OFFLINE_CAP_MS = 86400000`.
- `CONFIG.iso = { tileW: 64, tileH: 32 }`; `CONFIG.camera = { minZoom, maxZoom, initialZoom }`.
- `CONFIG.colors = { gold, elixir, hpHigh, hpLow, valid, invalid, ... }` — shared palette for
  UI/render/sprites consistency (gold text, elixir text, ghost tints, hp bars).
- `CONFIG.buildings[type] = { id, name, size, category: 'townhall'|'resource'|'army'|'defense'|'wall',
  maxCount: [n_at_TH1 ... n_at_TH5], levels: [levelObj, ...] }` — `levels[0]` is **level 1**.
  Every levelObj has `{ cost, currency: 'gold'|'elixir', hp, buildTimeSec }` plus, by category:
  collectors `producesCurrency? no — see below`, `productionPerSec`, `storedCapacity`;
  storages `storageCapacity`; townhall `storage: {gold, elixir}`; armycamp `troopCapacity`;
  barracks `trainTimeMult`; defenses `dps, range, attackSpeedSec, projectileSpeed`, mortar also
  `minRange, splashRadius`. Collectors carry `produces: 'gold'|'elixir'` at the TYPE level
  (`CONFIG.buildings.goldmine.produces === 'gold'`).
- `CONFIG.troops[type] = { id, name, cost, currency:'elixir', housing, hp, dps, speed, range,
  attackSpeedSec, trainTimeSec, targetPreference: 'any'|'resource'|'defense'|'wall',
  projectile: null|'arrow', projectileSpeed, isWallBreaker, explodeDamage, wallDamageMult,
  explodeSplash }` (wall-breaker fields 0/false on others).
- `CONFIG.battle = { durationSec: 180, tickRate: 20, tickMs: 50, noDeployInflation: 1,
  lootFraction: 0.6, trophyWinBase: 15, trophyPerStar: 5, trophyLoss: 10 }`.
- `CONFIG.army = { maxQueue: 20 }`.
- `CONFIG.startingResources = { gold, elixir }`; `CONFIG.startingVillage = [{type, level, x, y}, ...]`.
- `CONFIG.enemyVillages` — section 3.8.

Damage per hit (everywhere) = `dps * attackSpeedSec` applied once per cooldown.

## 5. Module contracts

### 5.1 js/iso.js — global `Iso` (render engineer)

Pure camera + transform math. Reads `CONFIG` only. No DOM except the canvas handed to it.

| function | behavior |
|---|---|
| `Iso.init(canvas)` | Store canvas size as viewport; set camera centered on grid center `(20,20)` at `CONFIG.camera.initialZoom`. |
| `Iso.resize(w, h)` | Update viewport size (main calls on window resize). |
| `Iso.gridToScreen(gx, gy)` | → `{x, y}` screen px (floats). Formula of section 2.2. |
| `Iso.screenToGrid(sx, sy)` | → `{x, y}` FLOAT grid units (inverse transform, may be out of [0,40)). |
| `Iso.pickTile(sx, sy)` | → `{x, y}` INT tile (`Math.floor` of screenToGrid). May be out of bounds; callers check. |
| `Iso.panBy(dxPx, dyPx)` | Pan so world content follows a drag of that many screen px (i.e. `cam.x -= dxPx/zoom; cam.y -= dyPx/zoom`), then clamp. |
| `Iso.zoomAt(sx, sy, factor)` | Multiply zoom by `factor`, clamp to `[minZoom, maxZoom]`, keep the world point under screen `(sx,sy)` stationary. |
| `Iso.centerOnGrid(gx, gy)` | Point camera at that grid position. |
| `Iso.getCamera()` | → `{x, y, zoom}` (live values; treat read-only). |
| `Iso.setCamera(x, y, zoom)` | Set + clamp. |
| `Iso.getTileScreenSize()` | → `{w, h}` = `tileW*zoom`, `tileH*zoom`. |

Camera clamp: keep `cam.x` within the grid diamond's world bounding box ±4 tiles of slack
(worldX ∈ [-1280,1280], worldY ∈ [0,1280] at the 64×32 scale).

### 5.2 js/sprites.js — global `Sprites` (render engineer)

Stateless procedural art. Reads `CONFIG` only. Every function draws into the given `ctx` in
**screen space**, scaled by `zoom` (art authored against tile = 64×32 px at zoom 1). No canvas
`save/restore` leaks. Must render something sane for EVERY building type × level 1..max and every
troop — levels differ visibly (color trim, extra geometry, banners).

| function | behavior |
|---|---|
| `Sprites.drawBuilding(ctx, type, level, sx, sy, zoom, opts)` | Draw building of `type` at completed `level` (clamp level into 1..maxLevel for art; level 0 + `opts.construction` = scaffold only). `(sx,sy)` is the screen point of the **footprint center** (`gridToScreen(x+s/2, y+s/2)`). `opts` (all optional): `{ construction: bool, progress: 0..1 (scaffold grows), wallBits: {n,e,s,w} booleans (wall connection variants — draw connector segments toward those neighbors), facing: radians (defense turret aim), tint: 'valid'|'invalid'|null (placement ghost tint), hpFrac: 0..1 (battle damage: <0.5 draw cracks/smoke), destroyed: bool (draw rubble pile), time: seconds (idle animation, e.g. bobbing gold) }`. |
| `Sprites.drawTroop(ctx, type, sx, sy, zoom, opts)` | `(sx,sy)` = screen point of the troop's FEET (gridToScreen of its x,y). `opts: { facing: radians (grid-space; mirror/rotate art), walkPhase: float cycles (vertical bob = sin(frac*2π) * ~2px*zoom while moving), moving: bool, attacking: bool, time: seconds }`. Distinct silhouettes: barbarian (sword), archer (bow, pink hair), goblin (green, sack), giant (2× scale), wallbreaker (bomb). |
| `Sprites.drawProjectile(ctx, kind, sx, sy, zoom, opts)` | `kind: 'cannon'|'arrow'|'mortar'`. `opts: { angle: radians (screen-space flight direction, for the arrow) }`. Cannonball = dark ball, arrow = thin line+head, mortar = round shell w/ fuse spark. |
| `Sprites.drawTree(ctx, sx, sy, zoom, seed)` | Decorative tree; `seed` (int) varies shape deterministically. |

Grid↔screen facing note: sprites receive **grid-space** radians for troops/turrets; convert to a
screen direction with `screenAngle = atan2(sin(a)*0.5? ...)` — engineer's choice; quantizing troops
to 4 visual directions (up-left/up-right/down-left/down-right) is fine and encouraged.

### 5.3 js/render.js — global `Render` (render engineer)

Owns the whole canvas scene. Reads `game`, `CONFIG`; calls `Iso.*`, `Sprites.*`,
`Buildings.getPlacement()`. Never mutates game state (its own effect lists only).

| function | behavior |
|---|---|
| `Render.init(canvas)` | Store canvas + ctx. |
| `Render.draw(nowMs)` | Draw the full frame for the current `game.mode`. `nowMs` = rAF timestamp; render tracks its own dt for effect animation. Must not throw if `game` is null (draw nothing). |
| `Render.addFloatingText(gx, gy, text, color)` | Queue a floating text at GRID position (drifts up ~1s, fades). Color = CSS string. |
| `Render.addParticleBurst(gx, gy, color, count)` | Queue `count` (default 12) small particles bursting from grid point, ~0.6s life, gravity optional. |
| `Render.clearEffects()` | Drop all queued effects (called on battle start/finish). |

**Village scene** (mode `'village'`): sky/backdrop clear → ground diamond (grass tone per tile,
subtle variation; pre-render to an offscreen canvas for 60 fps — re-bake on zoom change) → faint
grid lines → ~30 decorative trees OUTSIDE the diamond (deterministic positions from a fixed seed)
→ buildings **painter-sorted by depth key `b.x + b.y + b.size`** (troops use `x + y + 1`) →
per building: `Sprites.drawBuilding` with `wallBits` computed from same-type wall neighbors at
(x±1,y)/(x,y±1), `construction` + `progress` when constructing, plus a screen-space **progress
bar** above constructing buildings; a bobbing collect icon (gold/elixir colored dot) above
collectors with `stored >= 10`; **selection highlight** (footprint diamond outline, pulsing) for
`game.selectedId` → **placement ghost**: if `Buildings.getPlacement()` returns a session, draw the
building semi-transparent at ghost pos with `tint: valid?'valid':'invalid'` + footprint diamond
fill green/red → effects (floating texts, particles).

**Battle scene** (mode `'battle'`, `game.battle` non-null): same ground → shade every tile where
`battle.noDeploy[ty*40+tx] === 1` with a translucent red wash → buildings (destroyed ones as
rubble via `opts.destroyed`, damaged ones pass `hpFrac`) and troops painter-sorted together →
projectiles (`Sprites.drawProjectile`; for `kind==='mortar'` lift the draw position by an arc:
`sy -= sin(progress*π) * 48 * zoom`) → **HP bars**: above every damaged-but-alive building and
every troop (`hpFrac < 1`), 3–4 px screen-space bar, green→red by fraction (`CONFIG.colors`) →
effects. HP bars and progress bars are Render's job, NOT Sprites'.

### 5.4 js/buildings.js — global `Buildings` (village engineer)

Owns the occupancy grid, placement/move sessions, buying, upgrading, construction timers.
Reads/writes `game.buildings`, `game.nextId`; calls `Economy.canAfford/spend`.

| function | behavior |
|---|---|
| `Buildings.init()` | Reset internal state, `rebuildOccupancy()`. |
| `Buildings.rebuildOccupancy()` | Recompute internal 40×40 occupancy from `game.buildings`. Call after any add/move/remove. |
| `Buildings.isAreaFree(x, y, size, ignoreId)` | → bool. True iff every tile of the footprint is inside the grid AND unoccupied (ignoring building `ignoreId`, pass `null`/`undefined` for none). |
| `Buildings.canPlaceAt(x, y, size, ignoreId)` | Alias of `isAreaFree` (kept for readability). |
| `Buildings.getAt(gx, gy)` | → `Building | null` whose footprint contains INT tile `(gx,gy)`. |
| `Buildings.getCount(type)` | → int, count in `game.buildings` (constructing ones count). |
| `Buildings.getMaxCount(type)` | → int from `CONFIG.buildings[type].maxCount[thLevel-1]`. |
| `Buildings.getTownHallLevel()` | → int (the TH's `level`; a TH being upgraded counts at current level; min 1). |
| `Buildings.busyBuilders()` | → int = number of buildings with `constructing === true` (walls never count). |
| `Buildings.startPlacement(type)` | Begin ghost session for a NEW building. Checks: valid type, `getCount < getMaxCount` (else `{ok:false, reason:'count'}`), `Economy.canAfford(level-1 cost)` (`'cost'`), and for non-walls a free builder (`busyBuilders() < CONFIG.MAX_BUILDERS`, else `'builders'`). Does NOT spend. Ghost starts at grid center, `valid` computed. → `{ok, reason}`. |
| `Buildings.startMove(buildingId)` | Ghost session that moves an existing building (allowed anytime, even constructing). → `{ok, reason:'invalid'?}`. |
| `Buildings.moveGhost(gx, gy)` | Set ghost tile to `(floor(gx), floor(gy))` clamped so the footprint stays in-grid; recompute validity (`isAreaFree`, ignoring the moved building's own id). No return. No-op if no session. |
| `Buildings.getPlacement()` | → `null` or `{ type, level, x, y, size, valid: bool, movingId: number|null }` (level = 1 for new, or the moved building's level; render reads this every frame). |
| `Buildings.confirmPlacement()` | Validate everything again (area free → `'occupied'`; for new: count `'count'`, cost `'cost'`, builder `'builders'`). New building: `Economy.spend`, create Building `{level:0, constructing:true, constructionKind:'build', pendingLevel:1, buildRemainingMs/TotalMs = buildTimeSec*1000}` — **if buildTimeSec is 0 (walls) complete instantly instead** (`level:1`, not constructing). Move: update `x,y`. Then `rebuildOccupancy()`; session ENDS on success. → `{ok, reason}`. |
| `Buildings.cancelPlacement()` | Drop the session (no cost). Safe if none. |
| `Buildings.canUpgrade(buildingId)` | → `{ok, reason}`: `'invalid'` (no such id), `'maxlevel'`, `'constructing'` (already busy), `'builders'` (non-wall, no free builder), `'cost'` (next level cost). |
| `Buildings.upgrade(buildingId)` | If canUpgrade: spend next level's cost, set `constructing:true, constructionKind:'upgrade', pendingLevel:level+1`, timers from next level's `buildTimeSec`. Walls (time 0): apply instantly. → `{ok, reason}`. |
| `Buildings.finishConstruction(building)` | `level = pendingLevel`; clear `constructing/constructionKind/pendingLevel/buildRemainingMs/buildTotalMs` (null/0). |
| `Buildings.tick(dtMs)` | Decrement `buildRemainingMs` of all constructing buildings; call `finishConstruction` when ≤ 0. → bool "anything completed" (main saves + refreshes UI on true). |
| `Buildings.catchUp(elapsedMs)` | Same as `tick(elapsedMs)` (completes anything due). → bool. |

Level 0 + count rule: a new building under construction already counts toward `getCount` and
occupies its tiles. Costs/currency come from `CONFIG.buildings[type].levels[targetLevel-1]`.

### 5.5 js/economy.js — global `Economy` (village engineer)

| function | behavior |
|---|---|
| `Economy.init()` | No-op reset hook (main calls once at boot). |
| `Economy.getCaps()` | → `{gold, elixir}`: sum of TH `storage.gold/.elixir` at its level + each goldstorage/elixirstorage `storageCapacity` at its level (level ≥ 1 only; upgrading storages still count at current level). |
| `Economy.getRates()` | → `{gold, elixir}` production per second from all currently-producing collectors (level ≥ 1, not constructing). |
| `Economy.canAfford(amount, currency)` | → bool (`currency` is `'gold'` or `'elixir'`). |
| `Economy.spend(amount, currency)` | Deduct if affordable → true, else false (no partial spend). |
| `Economy.gain(amount, currency)` | Add, capped at `getCaps()[currency]` → number actually added. |
| `Economy.tick(dtMs)` | For each producing collector: `stored = min(stored + productionPerSec*dt, storedCapacity)` (per its level). No return needed (return bool false ok). |
| `Economy.catchUp(elapsedMs)` | Identical accrual for offline time. |
| `Economy.collect(buildingId)` | Move `floor(stored)` into `resources[produces]` capped by storage space; reduce `stored` by the amount actually banked. → `{amount: int, currency: 'gold'|'elixir'}` (amount 0 if nothing/invalid). Caller (main/UI) shows the `+N` floating text and refreshes UI. |

### 5.6 js/army.js — global `Army` (village engineer)

| function | behavior |
|---|---|
| `Army.init()` | No-op reset hook. |
| `Army.getCapacity()` | → int: sum of `troopCapacity` of army camps (level ≥ 1, upgrading counts at current level). |
| `Army.getUsedHousing()` | → int: Σ `game.army[t] * CONFIG.troops[t].housing`. |
| `Army.getQueuedHousing()` | → int: Σ housing of `game.trainingQueue` entries. |
| `Army.getQueue()` | → the live `game.trainingQueue` array (read-only use). |
| `Army.canTrain(type)` | → `{ok, reason}`: `'invalid'`, `'no-barracks'` (no barracks with level ≥ 1), `'cost'`, `'capacity'` (used+queued+housing > capacity), `'queue'` (queue length ≥ `CONFIG.army.maxQueue`). |
| `Army.train(type)` | If canTrain: `Economy.spend(cost,'elixir')`, push TrainingEntry with `totalMs = remainingMs = trainTimeSec*1000*trainTimeMult(barracks level)` → `{ok, reason}`. |
| `Army.cancelTrain(entryId)` | Remove entry (any position), refund FULL cost via `Economy.gain`. → `{ok, reason:'invalid'?}`. |
| `Army.tick(dtMs)` | Head entry `remainingMs -= dt`; while ≤ 0: pop, `game.army[type]++`, roll leftover dt into next head. Training runs even during battle and while the barracks upgrades (uses its current level's mult at ENQUEUE time). → bool "any troop finished". |
| `Army.catchUp(elapsedMs)` | Same, completing multiple entries as needed. → bool. |

Because `canTrain` reserves housing for the whole queue, a finishing troop ALWAYS fits — no pause
logic. `trainTimeMult` is read from the (single) barracks' CURRENT completed level when the entry
is enqueued and baked into `totalMs`.

### 5.7 js/combat.js — global `Combat` (battle engineer)

Pure battle simulation over a `BattleState`. Reads `CONFIG`; calls `Render.addParticleBurst` /
`Render.addFloatingText` (guarded) for deaths/destruction/impacts. Never touches DOM/UI/Iso.

| function | behavior |
|---|---|
| `Combat.tick(battle, dtMs)` | Advance one fixed step (always called with 50). Order within the tick: 1) troops (acquire → move → attack), 2) defenses (acquire → fire), 3) projectiles (move → impact), 4) cleanup (remove dead troops & spent projectiles). Increments `battle.tick`. |
| `Combat.spawnTroop(battle, type, x, y)` | Create a BattleTroop (id `game.nextId++`, stats from CONFIG, `state:'idle'`, full hp, `cooldownMs:0`), push to `battle.troops`, return it. |

**Troop AI (binding behavior, algorithm is yours):**
- **Target acquisition** (when `targetId` null or target destroyed): pick the NEAREST (footprint
  distance) alive building matching `targetPreference`: `'resource'` → {goldmine, elixircollector,
  goldstorage, elixirstorage}; `'defense'` → {cannon, archertower, mortar}; `'wall'` (wallbreaker)
  → walls; `'any'` → any non-wall. If the preferred set is empty, fall back to any alive non-wall
  building (wallbreakers then suicide on it).
- **Movement**: walk straight toward the nearest point of the target's footprint at `speed`
  tiles/sec. **Alive walls block**: a troop may not enter a tile occupied by an alive wall
  (maintain a wall occupancy map, updated on wall death). If the direct step is blocked, try
  axis-sliding (x-only then y-only, pick one that gets closer); if still blocked, grow
  `stuckMs += dt`, and when `stuckMs > 400` retarget to the BLOCKING wall (attack it like any
  building; when it dies set `targetId = null`, `stuckMs = 0` and re-acquire by preference).
  Reset `stuckMs` whenever real progress is made. Troops never leave the grid (clamp to
  [0.2, 39.8]). Update `facing` to movement direction and `walkPhase += speed*dtSec*1.6`.
- **Attack**: in range when `distanceToFootprintRect(troop, target) <= troop.range + 0.15`. Then
  `state='attacking'`; when `cooldownMs <= 0`: melee troops deal `dps*attackSpeedSec` instantly;
  archers spawn an `'arrow'` Projectile with `targetBuildingId` (tx,ty = target footprint center);
  set `cooldownMs = attackSpeedSec*1000`. `facing` toward target.
- **Wall breaker**: on reaching range of its target it EXPLODES (dies immediately): deal
  `explodeDamage * (wallDamageMult if wall else 1)` to every building whose footprint is within
  `explodeSplash` tiles of the blast point. Particle burst.
- **Damage to walls** from normal troops uses plain damage (no multiplier).

**Defense AI:** skip destroyed. `cooldownMs -= dt`. Validate current target (alive, in
`[minRange||0, range]` from footprint center to troop pos), else acquire nearest valid troop, else
`targetId = null`. Update `facing` when targeting. When target valid and `cooldownMs <= 0`: spawn
projectile from footprint center — cannon/archertower: `kind 'cannon'/'arrow'`, homing
(`targetTroopId`, tx/ty tracked each tick); mortar: `kind 'mortar'`, `splashRadius`, FIXED tx/ty =
target's current pos; `damage = dps*attackSpeedSec`, `speed = projectileSpeed`; set
`cooldownMs = attackSpeedSec*1000`.

**Deaths & destruction:** troop hp ≤ 0 → `state='dead'`, particle burst, remove at cleanup.
Building hp ≤ 0 → `destroyed = true`, hp 0, particle burst; if NOT a wall:
`battle.destroyedWeight++`; if townhall: `battle.thDestroyed = true`; credit loot:
`battle.loot.gold += lootGold` (+ elixir), and if `lootGold+lootElixir > 0` show a floating
`'+N'` text per nonzero currency in that currency's color. Destroyed walls stop blocking
immediately and lose their `wallBits` connections (render recomputes from alive walls).

### 5.8 js/battle.js — global `Battle` (battle engineer)

Battle lifecycle + enemy generation. Calls `Combat`, `Economy.gain`, `State.save`; never touches UI/DOM.

| function | behavior |
|---|---|
| `Battle.start()` | Preconditions: `game.mode==='village'`, no active battle, army total > 0 (else `{ok:false, reason:'no-army'}`). Build BattleState (section 3.4): `generateEnemy(Buildings.getTownHallLevel())`, compute `noDeploy`, `totalWeight` = non-wall building count, zeroed counters, `timeLeftMs = durationSec*1000`. Set `game.battle`, `game.mode='battle'`, `game.selectedId=null`; `Buildings.cancelPlacement()` if a session is open (guarded call); `Render.clearEffects()` (guarded). → `{ok, reason}`. Caller (UI) handles camera + panels. |
| `Battle.generateEnemy(thLevel)` | → `{ buildings: [BattleBuilding], lootAvailable: {gold, elixir} }`. Clamp thLevel 1..5, read `CONFIG.enemyVillages[String(thLevel)]`. Layout rules: TH (4×4) at grid center; defenses + storages placed inside the wall ring; the wall ring is the square perimeter at `wallRingRadius` around (20,20), skipping tiles already occupied (no gate needed); collectors/mines/barracks/armycamp scattered OUTSIDE the ring, ≥ 3 tiles from grid edge. NOTHING overlaps (use a local occupancy set). Randomized placement per call (Math.random ok). Loot: `lootable = stored{Gold,Elixir} * lootFraction`, distributed over TH + storages + collectors of the matching currency (engineer's split; must total lootable ± rounding; buildings not in those sets carry 0). Every BattleBuilding gets full hp for its level. |
| `Battle.canDeployAt(gx, gy)` | → bool: battle active, `0 <= floor(gx|gy) < 40`, and `noDeploy[floor(gy)*40+floor(gx)] === 0`. |
| `Battle.deploy(gx, gy, type)` | Checks: battle active & not ended (`'mode'`), `CONFIG.troops[type]` (`'invalid'`), `game.army[type] > 0` (`'no-troops'`), `canDeployAt` (`'no-deploy'`). Then `game.army[type]--`, `battle.deployed[type]++`, `Combat.spawnTroop(battle, type, gx, gy)`. → `{ok, reason}`. **Deployed troops are consumed** — the army decrement is permanent. |
| `Battle.tick(dtMs)` | If ended: no-op. `timeLeftMs -= dt`; `Combat.tick(battle, dtMs)`; recompute stars (section 3.4); end when: `timeLeftMs <= 0`, OR destruction = 100%, OR (no living troops AND Σ`game.army` == 0 AND at least one troop was deployed). On end: `ended = true`, `result = stars>0?'victory':'defeat'`. |
| `Battle.getDestructionPct()` | → int 0..100 (0 if no battle). |
| `Battle.getStars()` | → int 0..3. |
| `Battle.endEarly()` | Player pressed End Battle: if active & not ended, set `ended:true`, `result` from current stars. |
| `Battle.getSummary()` | → `{ result, stars, destructionPct, loot: {gold, elixir}, trophyDelta, timeUsedSec }` — trophyDelta = `trophyWinBase + trophyPerStar*stars` on victory, `-trophyLoss` on defeat (NOT applied yet). Null if no battle. |
| `Battle.finish()` | Apply: `Economy.gain(loot.gold,'gold')`, same elixir; `game.trophies = max(0, trophies + trophyDelta)`; `game.battle = null`; `game.mode = 'village'`; `State.save()`; `Render.clearEffects()` (guarded). → the summary it applied. Safe no-op (→ null) if no battle. |

### 5.9 js/render.js — see 5.3 (listed here to keep numbering aligned with load order)

### 5.10 js/ui.js + css/style.css — global `UI` (ui engineer)

UI owns everything INSIDE the container divs of section 6 and all CSS. It reads `game`, `CONFIG`
and calls: `Buildings.*` (startPlacement, startMove, upgrade, canUpgrade, getCount, getMaxCount,
busyBuilders, getTownHallLevel), `Economy.*` (getCaps, getRates, collect, canAfford),
`Army.*` (train, cancelTrain, canTrain, getCapacity, getUsedHousing, getQueue),
`Battle.*` (start, endEarly, finish, getSummary), `State.save()`, `Iso.centerOnGrid`,
`Render.addFloatingText`. After every successful mutating action: `State.save()` + `UI.refresh()`.

| function | behavior |
|---|---|
| `UI.init()` | Build all panel contents into the containers (guard each getElementById), wire all button handlers. Idempotent enough to be called once at boot. |
| `UI.refresh()` | Repaint dynamic values. MUST be cheap — called by main every 200 ms and after actions. Covers: HUD (gold/elixir as `floor(amount) / cap` with colored text, production rates optional, trophies, builders `free/2` as `2−busy`), shop card enabled/disabled state (unaffordable OR count-maxed OR — for non-walls — no free builder ⇒ disabled with reason label), training panel (queue with per-entry cancel buttons, head progress bar from `remainingMs/totalMs`, army counts, housing `used/capacity`), action bar for `game.selectedId` (see below), battle HUD (`timeLeftMs` as m:ss, destruction %, ★ stars, loot gained gold/elixir) and battle tray counts from `game.army`. |
| `UI.toast(msg)` | Append a toast to `#toasts`, auto-remove ~2.5 s. Standard texts in 8.1. |
| `UI.showVillageUI()` | Show `#hud-top #hud-actions`; hide `#battle-hud #battle-tray #result-overlay`; close panels. |
| `UI.showBattleUI()` | Inverse: show `#battle-hud #battle-tray`; hide village HUD/panels/action bar; reset tray selection to the first troop type with count > 0. |
| `UI.showBattleResult(summary)` | Fill + show `#result-overlay`: "Victory!/Defeat", 3 star slots (earned filled), destruction %, loot gold/elixir, trophy delta, and a **Return Home** button wired to: `Battle.finish(); UI.showVillageUI(); Iso.centerOnGrid(20,20); UI.refresh();`. |
| `UI.closePanels()` | Hide `#shop-panel`, `#train-panel` (used by Escape and after placement starts). |
| `UI.getSelectedTroopType()` | → troop type string selected in the battle tray, or null (none available). Tray auto-advances to a type with count > 0 when the selected one hits 0 (or returns null). |

Village HUD contents (built by UI): `#hud-top` resource pills + trophies + builders;
`#hud-actions` buttons **Shop**, **Army** (toggles `#shop-panel` / `#train-panel`) and **Attack!**
(→ `var r = Battle.start(); if (r.ok) { UI.showBattleUI(); Iso.centerOnGrid(20,20); } else UI.toast(...)`).
Shop panel: one card per building type (name, size, cost+currency icon, count `n/max`); click →
`Buildings.startPlacement(type)`; ok → `UI.closePanels()`, else toast. Training panel: one card
per troop (name, cost, housing) → `Army.train`; queue row + cancel. Action bar (visible iff
`game.selectedId` resolves to a building): building name + level, then buttons — **Info**
(toggle a small stats block: hp, dps/production/capacity for current level), **Upgrade** (hidden
at max level; disabled with reason via `canUpgrade`; shows next-level cost) → `Buildings.upgrade`,
**Move** → `Buildings.startMove`, **Collect** (collectors only, shows `floor(stored)`) →
`var r = Economy.collect(id); if (r.amount>0) Render.addFloatingText(cx, cy, '+'+r.amount, color)`
(cx,cy = building center in grid units); if constructing show remaining seconds countdown instead
of Upgrade. Battle: `#battle-hud` = timer, destruction %, stars, loot gained + **End Battle**
button → `Battle.endEarly()` (main detects `ended` and shows the result overlay — do NOT show it
from the button handler). `#battle-tray` = one button per troop type with remaining count badge,
click to select (highlight), plus hint text "click the map to deploy".

CSS (`css/style.css`): dark game theme (deep navy/charcoal, gold accents), `#game` canvas fixed
full-window at z-index 0, `#ui-layer` fixed full-window `pointer-events: none` at z-index 10, and
every direct child that should be clickable sets `pointer-events: auto`. `.hidden { display: none !important; }`
is the visibility mechanism (index.html ships panels with class `hidden`). Panels are floating
cards; buttons have hover/disabled states; toasts bottom-center fade; result overlay is a centered
modal over a dim backdrop. Readable at 1280×800.

### 5.11 js/state.js — global `State`, `game` (architect — ALREADY WRITTEN, read it)

`State.newGame()` (build fresh village from CONFIG and assign to `game`), `State.save()`
(localStorage `'clash_lite_save_v1'`, includes `savedAt`; serializes `mode:'village'` and NEVER the
battle or `selectedId`), `State.load()` → bool (restores + normalizes, sets
`State.lastSavedAt: number|null`, forces `mode:'village'`, `battle:null`, `selectedId:null`),
`State.reset()` (clear save + newGame). state.js contains **no catch-up logic** — main calls the
owning modules' `catchUp`.

### 5.12 js/main.js — global `Main` (integrator)

Boot, game loop, ALL canvas input, autosave. The only file with top-level execution
(a `DOMContentLoaded` listener; if `document.readyState !== 'loading'` boot immediately).

**Boot sequence:** get `#game` canvas (bail with console.error if missing) → size canvas to window
→ `Iso.init(canvas)` → `Render.init(canvas)` → `if (!State.load()) State.newGame()` → if
`State.lastSavedAt`: `var el = Math.min(Math.max(0, Date.now() - State.lastSavedAt), CONFIG.OFFLINE_CAP_MS)`
then `Economy.catchUp(el); Buildings.catchUp(el); Army.catchUp(el)` → `Buildings.init()` (occupancy;
note: call `Buildings.init()` BEFORE `Buildings.catchUp` — init first, then catch up) →
`Economy.init(); Army.init()` → `UI.init(); UI.showVillageUI(); UI.refresh()` → start rAF loop →
`setInterval(State.save, CONFIG.AUTOSAVE_MS)` → `visibilitychange` (hidden → `State.save()`;
visible → treat gap like offline: catchUp calls) → `beforeunload` → `State.save()` → window
`resize` → resize canvas + `Iso.resize`.

**Loop (each rAF `ts`):** `dt = ts - lastTs` clamped to 250 ms; if the real wall-clock gap since
the last frame exceeds 2000 ms, instead call the three `catchUp(gap)`s and drop the accumulator.
Else `acc += dt; while (acc >= 50) { if (game.mode==='battle' && game.battle && !game.battle.ended) Battle.tick(50);
Buildings.tick(50) || Economy.tick(50) ... }` — careful: call ALL of `Buildings.tick(50)`,
`Economy.tick(50)`, `Army.tick(50)` every step regardless of mode (collect their booleans; if any
true → `UI.refresh()` + `State.save()`), `acc -= 50`. After stepping: if `game.battle &&
game.battle.ended && !game.battle.resultShown` → `resultShown = true; UI.showBattleResult(Battle.getSummary())`.
Then `Render.draw(ts)`. Also `UI.refresh()` on a 200 ms throttle.

**Input routing (canvas listeners + window keydown):**
- `mousedown` (left): record `(sx,sy)`, `dragging=false`.
- `mousemove`: if button held and moved > **6 px** total → `dragging=true`, `Iso.panBy(dx,dy)` per
  event delta. If NOT dragging and a placement session exists: `var g = Iso.screenToGrid(sx,sy);
  Buildings.moveGhost(g.x - size/2, g.y - size/2)` (center ghost under cursor; size from
  `Buildings.getPlacement().size`).
- `mouseup`: if it was a drag → nothing. Else a CLICK:
  - placement session active → `Buildings.confirmPlacement()`; on fail `UI.toast`; on success
    `State.save(); UI.refresh();` and **if the placed type was `'wall'`** immediately
    `Buildings.startPlacement('wall')` again (chain-building; ignore failure silently).
  - village mode, no session → `var t = Iso.pickTile(sx,sy); var b = Buildings.getAt(t.x,t.y)`;
    `game.selectedId = b ? b.id : null`; if `b` is a collector with `stored >= 1` also
    `Economy.collect(b.id)` + floating `+N` text at its center + save; `UI.refresh()`.
  - battle mode → `var type = UI.getSelectedTroopType(); if (!type) UI.toast('No troops left');`
    else `var g = Iso.screenToGrid(sx,sy); var r = Battle.deploy(g.x, g.y, type);` toast on fail,
    `UI.refresh()` on success.
- `wheel`: `Iso.zoomAt(mx, my, deltaY < 0 ? 1.15 : 1/1.15)`; preventDefault.
- `contextmenu` on canvas: preventDefault; treat as cancel (same as Escape).
- `Escape` keydown: `Buildings.cancelPlacement(); UI.closePanels(); game.selectedId = null; UI.refresh();`.
- `mouseleave`: end any drag.

## 6. DOM contract (index.html — already written)

```
<canvas id="game"></canvas>
<div id="ui-layer">
  <div id="hud-top"></div>          village: resources / trophies / builders
  <div id="hud-actions"></div>      village: Shop / Army / Attack! buttons
  <div id="shop-panel" class="hidden"></div>
  <div id="train-panel" class="hidden"></div>
  <div id="action-bar" class="hidden"></div>
  <div id="battle-hud" class="hidden"></div>
  <div id="battle-tray" class="hidden"></div>
  <div id="result-overlay" class="hidden"></div>
  <div id="toasts"></div>
</div>
```
These ids are the ONLY DOM contract. UI builds/owns everything inside them; no other module
touches them. Render/Main touch only `#game`. Visibility = toggling class `hidden`.

## 7. Flows

### 7.1 How a frame flows
rAF fires → main clamps dt → accumulator emits N fixed 50 ms steps → each step:
`Battle.tick(50)` (battle only) → `Buildings.tick(50)`, `Economy.tick(50)`, `Army.tick(50)`
(always) → main checks `battle.ended` → (throttled) `UI.refresh()` → `Render.draw(ts)` reads
`game` + `Buildings.getPlacement()` + `Iso` and paints village or battle scene + effects.

### 7.2 How a battle tick flows
`Battle.tick(50)`: `timeLeftMs -= 50` → `Combat.tick(battle, 50)`:
troops [re]acquire targets by preference → move (walls block; slide or, after 400 ms stuck, attack
the blocking wall) → attack on cooldown (melee damage now / archer arrow projectile / wallbreaker
explodes) → defenses validate/acquire targets, rotate `facing`, fire projectiles on cooldown →
projectiles advance by `speed*dt/dist`, on `progress>=1` apply damage (splash = area troop damage)
→ deaths: troops removed, buildings marked destroyed (+loot credited, counters bumped, particles)
→ back in `Battle.tick`: recompute stars/destruction → end conditions → maybe `ended=true`.
Main sees `ended` → `UI.showBattleResult(Battle.getSummary())` → user clicks Return Home →
`Battle.finish()` applies loot (storage-capped) + trophies, clears battle, saves →
`UI.showVillageUI()`.

### 7.3 Placement flow
Shop card click → `Buildings.startPlacement(type)` → ghost follows mouse (`moveGhost`) rendered
green/red → click → `confirmPlacement` (spend + construction start; walls instant; walls chain) →
Escape/right-click cancels.

### 7.4 Boot & offline
`State.load()` (or `newGame`) → catchUp(elapsed) on Economy (accrue stored), Buildings (finish due
construction), Army (finish due troops) → init modules → UI → loop. Battles never persist.

## 8. Conventions

### 8.1 Result objects & toast texts
Mutating APIs return `{ok: true, reason: null}` or `{ok: false, reason: <string>}` with reason ∈
`'cost' | 'builders' | 'count' | 'occupied' | 'maxlevel' | 'constructing' | 'capacity' | 'queue' |
'no-barracks' | 'no-army' | 'no-deploy' | 'no-troops' | 'mode' | 'invalid'`.
UI maps them to toasts, e.g.: cost → "Not enough gold/elixir" (UI knows the currency from
context/CONFIG), builders → "All builders are busy", count → "Maximum number built",
occupied → "Can't place it there", capacity → "Army camps are full", no-deploy → "Can't deploy
there", no-army → "Train some troops first!".

### 8.2 Misc
- ids: every entity id comes from `game.nextId++` (buildings, queue entries, troops, projectiles).
- RNG: `Math.random()` fine everywhere except village decorative trees (fixed seed in render for
  stable scenery).
- Angles: radians, grid space, `atan2(dy, dx)`.
- Never `console.log` spam in hot paths; zero console errors on boot with empty localStorage.
- `js/state.js` and `js/config.js` are read-only inputs for everyone.

### 8.3 Cross-module call matrix (who may call whom)
- `Iso` → CONFIG. `Sprites` → CONFIG. `State` → CONFIG.
- `Buildings` → CONFIG, game, Economy. `Economy` → CONFIG, game. `Army` → CONFIG, game, Economy.
- `Combat` → CONFIG, game(.nextId), Render(effects, guarded).
- `Battle` → CONFIG, game, Combat, Buildings(getTownHallLevel, cancelPlacement), Economy(gain), State(save), Render(clearEffects, guarded).
- `Render` → CONFIG, game, Iso, Sprites, Buildings(getPlacement).
- `UI` → CONFIG, game, Buildings, Economy, Army, Battle, State(save), Iso(centerOnGrid), Render(addFloatingText).
- `Main` → everything.
Anything not listed: don't.
