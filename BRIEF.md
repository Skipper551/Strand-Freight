# Strand Freight: build brief

## What it is
A 2D browser game about running a robot delivery network in the Death Stranding universe. It is an open-ended sandbox about supply, demand and building a network that grows. The player manages flow, not footsteps. This is an unofficial, non-commercial fan project.

## What a good evening looks like
The network is mostly running itself. A shortage starts in one city, a bridge washes out, MULEs move onto a busy road. The player spots it, works out why, reroutes, sends materials to rebuild, and ends up with a network better than before.

## Budget
Two five-hour usage windows on a Pro plan, in total. Spend it on a working, finished-feeling game, not on breadth. Every stage must end playable, deployed and pushed.

## Fan project rules
- Use the universe's vocabulary freely: Bridges, the United Cities of America (UCA), knot cities, distribution centres, preppers, timefall, Beached Things (BTs), MULEs, the chiral network and chiral crystals, Portable Chiral Constructors (PCCs), timefall shelters, generators.
- Mechanics behind those things may follow the games, built and worded from scratch here.
- Original art, robot designs, interface, sound and writing. No characters, logos, music, quoted text, or designs copied from the games.
- The title screen and README say: unofficial fan project, not affiliated with or endorsed by Kojima Productions or the rights holders.

## The map
One top-down map of a single region, generated from a seed: contours, rivers, scree, forest, ruins. It looks like a holographic scan from the chiral network: dark, with glowing contour lines, readable at every zoom level. Time is real with pause and fast forward.

## Places
- Three cities and five settlements. The home city is the first base. The second city is on the far side of the map. The third is cut off by mountains and is the late goal. Without trains, trips between cities take a very long time.
- Cities are the biggest producers and customers. Connecting one makes it a new base with its own robots and dispatch.

## Living economy
- Places make what believably fits them and want what they lack. Stocks run down, shortages grow, and good supply grows a place, which raises its demand and output.
- Construction materials are goods like any other. Everything needed to build the first links is obtainable from places already reachable. Never require a resource that can only be got by using the thing it builds.
- Building is paid for in delivered materials: they must be hauled to the site.
- Events change demand, supply and infrastructure: outbreaks, building booms, a workshop fire, a failed harvest, a washed out bridge, a MULE move. Give warning where it makes sense.
- Losing, damaging or delaying cargo costs reputation: smaller orders and slower growth. Delivering well wins it back. No bankruptcy.

## Robots
- Three types: light legged, heavy legged, and fast wheeled, which cannot cross scree, deep rivers or steep slopes. Each has battery, capacity, condition and a loadout (spare battery, rain cover).
- The fleet starts tiny and can grow to 50 to 100 or more, faster as the network grows. It must stay manageable: groups, standing orders, filters and alerts.
- Routes are drawn freehand on the map. The game shows time, battery use and risk before sending, with reasons.
- Early on the player dispatches by hand. Connecting places unlocks standing orders that run routine work.

## Power
Robots and trains need power. Bases have it; elsewhere the player builds generators, which need materials delivered. Charging coverage limits where the network can reach.

## Land
Heavy traffic forms trails by itself, making later trips faster. The player can build roads and bridges. No other reshaping of terrain.

## Threats
- Terrain: slope, ground, river depth and load affect speed, battery and the chance of a fall.
- Timefall: weather fronts that degrade cargo, robots, roads, track and bridges.
- Breakdowns and wear: maintenance matters. Robots can be stranded and need recovery.
- MULEs: camps that steal cargo from robots and trains. Route around them; camps move and grow where traffic is rich.
- BTs: they do not hunt robots. Human crews cannot build inside BT areas, which drift with the weather.

## Trains
- Track between cities and, later, distribution centres. Gentle grades only. Bridges allowed, no tunnels. One long, costly pass makes rail to the mountain city possible.
- Trains move bulk cargo on timetables or when full.

## Distribution centres
The player places them and chooses modules and capacities: loading docks, charging bays, repair benches, storage. No floor plans. Bottlenecks must be visible and explained.

## Robot models
A small model of the selected robot showing cargo, damage and battery, simple and low-poly or drawn.

## Play shape
Open-ended sandbox. Milestones give direction: connect the settlements, the second city, the mountain city. Reaching the last one is celebrated, and play continues with growing demand. The first delivery happens within two minutes, taught by doing it, with no walls of text.

## Build order
Each stage ends playable. If usage runs short, later items are what gets cut.
1. Map, three robot types, freehand routes, deliveries, a simple living economy, power.
2. Standing orders and fleet management.
3. Building from delivered materials, roads, bridges, trails, trains.
4. Timefall, wear, MULEs, BT build zones, events.
5. Distribution centres.
6. Robot models and polish beyond the basics.

## Out of scope
Combat, characters and story scenes, multiplayer, accounts, backend, mobile, a walkable 3D world, tunnels.

## Technical
TypeScript, Vite, 2D canvas or WebGL, client only, deployed to GitHub Pages with GitHub Actions. Deterministic, seeded, fixed-step simulation kept separate from rendering. Must stay smooth with 100 robots. Autosave in the browser, with storage calls wrapped in try/catch. Headless bot players to run long games and check the economy neither collapses nor runs away.

## Working rules
- Write a short PLAN.md first, then build. Log choices in DECISIONS.md. Keep PROGRESS.md good enough to resume from cold.
- Commit and push to main at every working step. Set up Pages before anything else.
- After each stage, play it in a real browser and have one fresh agent playtest it. Fix what that finds before moving on.
- Never weaken a test to make it pass.
- No ultracode or large agent fan-outs. Usage is the limit.
