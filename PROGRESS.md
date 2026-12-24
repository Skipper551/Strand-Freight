# Progress

Read this first when resuming. PLAN.md has the design, DECISIONS.md the calls made, BRIEF.md the request.

## Where things stand

- Pages is live at https://skipper551.github.io/Strand-Freight/ and redeploys on every push to main.
- Stage 1 (map, robots, routes, deliveries, economy, power): done and playtested.
- Stage 2 (standing orders, fleet groups, alerts): built, tested, checked in a browser. Playtest under way.
- Lanes are made by clicking waypoints and the game routes between them. The user asked for this in place of
  freehand drawing, so it overrides the brief.
- Stage 3 (building, roads, bridges, trains): next.

## How to check things

- `npm test` runs the tests, about 20 seconds.
- `npx tsx scripts/bot.ts 30 1,7` plays 30 days with a bot and prints the state of the region.
- `node scripts/shot.mjs` builds nothing; run `npx vite build` first. It plays the first delivery in Chrome.
- `npx tsx scripts/mksave.ts 12 1 shots/save.json` writes a busy save, and
  `node scripts/look.mjs shots/save.json name "<snippet>"` opens it in Chrome for screenshots.
- `node scripts/drive.mjs 9333` keeps a browser open and runs snippets posted to it. Used for playtests.
