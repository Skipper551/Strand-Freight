# Decisions

Newest last. Each entry is a call made without asking, and why.

1. **Pages first.** Workflow tests, builds and deploys `main` on every push. Vite uses a relative base so the repo name does not matter.
2. **Original content inside a borrowed vocabulary.** The brief allows the setting's terms. All place names, robot types, art, sound and text are made up here; the three cities are Harrow, Selwyn and Cairn.
3. **Lanes as a graph.** A drawn route is saved as a lane and reused. Lanes join where they meet places, sites and each other. This keeps freehand drawing as the way routes are made, while letting 100 robots share a network and letting one redraw reroute everybody.
4. **No auto-router.** The game never draws a line for the player. Bots use A* only in tests.
5. **WebGL2 for terrain, 2D canvas for everything else.** Contours stay crisp at every zoom without a tile cache.
6. **Preact for panels.** 4 kB, and it avoids hand-written DOM diffing for lists that update several times a second.
