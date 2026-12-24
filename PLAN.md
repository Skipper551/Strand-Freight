# Plan

## Shape of the code
- `src/sim/` deterministic, seeded, fixed-step simulation. No DOM, no `Math.random`, no clock. Runs headless in Node.
- `src/render/` WebGL2 terrain (contours computed per pixel) with a 2D canvas on top for the network.
- `src/ui/` Preact panels over the canvas. They call `sim/commands.ts` and never change state directly.
- `scripts/` headless bots. `tests/` vitest.

## Core model
- Map: 480 x 300 cells, one cell is 100 m. One tick is 6 game seconds; at 1x speed one real second is one game minute.
- Lanes: clicked waypoints with the route found between them (see DECISIONS 13). A lane passing near a place, site or other lane joins up with it, so the lanes form a graph.
- Dispatch: a robot plans a trip over that graph from its position to pickup to drop-off, with battery stops at chargers.
- Places hold stocks, make some goods, use others, and post orders for what runs low. Trust and size respond to how well they are supplied.
- Building sites are demand nodes: they want materials and get them the same way places do.

## Stages (each ends playable, tested, playtested by one fresh agent, deployed)
1. Map, three robot types, lanes, deliveries, living economy, generators.
2. Groups, standing orders, filters, alerts, lane editing.
3. Roads, bridges, trails, rail and trains.
4. Timefall, wear, recovery, MULEs, BT zones, events.
5. Distribution centres.
6. Robot models, sound and polish.
7. Bonus, asked for mid-build: a mode where a bot plays the network in the background while you watch. Start from the
   `Builder` in `scripts/botlib.ts`, moved into `src/sim` so the game and the long tests share it. The player can take over.

## Checks
- `npm test`: determinism, map feasibility over several seeds, economy bounds, save round trip.
- `npm run bot`: long headless games, printing whether the economy collapses or runs away.
- `node scripts/shot.mjs`: drives the built game in Chrome and takes screenshots.
