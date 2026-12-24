# Decisions

Newest last. Each entry is a call made without asking, and why.

1. **Pages first.** Workflow tests, builds and deploys `main` on every push. Vite uses a relative base so the repo name does not matter.
2. **Original content inside a borrowed vocabulary.** The brief allows the setting's terms. All place names, robot types, art, sound and text are made up here; the three cities are Harrow, Selwyn and Cairn.
3. **Lanes as a graph.** A drawn route is saved as a lane and reused. Lanes join where they meet places, sites and each other. This keeps freehand drawing as the way routes are made, while letting 100 robots share a network and letting one redraw reroute everybody.
4. **No auto-router.** The game never draws a line for the player. Bots use A* only in tests.
5. **WebGL2 for terrain, 2D canvas for everything else.** Contours stay crisp at every zoom without a tile cache.
6. **Preact for panels.** 4 kB, and it avoids hand-written DOM diffing for lists that update several times a second.
7. **Scale.** One cell is 100 m, the map is 48 x 30 km, one real second at 1x is one game minute. The nearest settlement is about 3 km out, so the first delivery takes roughly half a minute of real time once sent.
8. **Settlements have no chargers.** Only bases and generators charge robots, so power is what limits reach. A trip is only allowed if the robot can still reach a charger after dropping off. The player can override that.
9. **Trust is per place and does three jobs:** it joins a place to the network, sets how much it orders, and drives how fast it grows. Places cover 35% of every need themselves, so shortages hurt growth but never kill a place.
10. **Fleet allowance instead of money.** Robots cost goods from a base's stock, and Bridges caps the fleet by places connected and crates delivered.
11. **Recovery never dead-ends.** A stranded robot can be helped by another; if nobody comes for a day and a half, a crew carries it home and its cargo is lost.
12. **Generators need only goods the home city makes** (metals, resins, power cells), so the first link can always be built.
