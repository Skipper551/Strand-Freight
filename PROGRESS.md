# Progress

Read this first when resuming. PLAN.md has the design, DECISIONS.md the calls made, BRIEF.md the request.

## Where things stand

- The user likes version 1 as it is, so https://skipper551.github.io/Strand-Freight/ is always built from commit 02e5dc3
  and never changes. Everything on main since then is version 2, at https://skipper551.github.io/Strand-Freight/v2/, and
  redeploys on every push. The two keep separate saves (see .github/workflows/deploy.yml and KEYS in src/game.ts).
- Stage 1 (map, robots, routes, deliveries, economy, power): done and playtested.
- Stage 2 (standing orders, fleet groups, alerts): done and playtested.
- Lanes are made by clicking waypoints and the game routes between them. The user asked for this in place of
  freehand drawing, so it overrides the brief.
- Stage 3 (building from delivered materials, roads, bridges, trails, track, trains): done and playtested.
- Stage 4 (timefall, wear, MULEs, BT areas, events): done and playtested.
- Stage 5 (distribution centres): built and tested. Settlements now stand in distant clusters so centres pay (decision
  35). Its playtest is done together with the new interface.
- Interface rebuild, asked for by the user: done (decisions 41 to 46). docs/interface.md is the proposal it follows.
  Panels are in src/ui, one file each. The frame is src/ui/app.tsx, and src/game.ts decides what is open.
- Playtest of stage 5 and the new interface: done, its findings fixed (decisions 50 to 59), with five notes from the user.
- Stage 6 (robot drawing, sound, music, joining, the last card, polish): done and playtested, findings fixed (decisions
  46 to 49 and 65 to 70).
- Stage 7 (a bot plays the network while you watch), asked for by the user: done and playtested, findings fixed
  (decisions 60 to 63, 72 and 73). The bot is src/sim/bot.ts, its card src/ui/bot.tsx, the view that follows it
  src/ui/tour.ts.
- Version 2, asked for by the user: a fresh agent reviewed the whole game, and it is being reworked, most important
  first (decisions 74 on). Done: the opening view, alerts and stock strip; expansions and promises (src/sim/growth.ts,
  src/ui/growth.tsx); needs that keep rising; smaller trains; reasons for idle groups (src/sim/crew.ts); night and towns
  that light up (src/render/towns.ts); a choice of ways when laying a lane (src/sim/ways.ts).
  Playtested by a second fresh agent, its ten findings fixed (decisions 89 to 97). Nothing is left on the list.
  Nobody has judged the sound by ear, the frame rate on a real graphics card, or trackpad gestures.
- Leave these as they are, the review said: the send form's figures and reasons, plain explanations with a fix button,
  relief and contours, the gold, ice and coral rules, the exact forecast, the joining moment, one-click routing as the
  default, and the bot saying why.
- The look was moved closer to Death Stranding at the user's request (decision 16). Keep new things in that style.

## How to check things

- `npm test` runs the tests, about a minute. The deploy runs them too, so a failing test keeps the old site up.
- `npx tsx scripts/bot.ts 30 1,7` plays 30 days with a bot and prints the state of the region.
- `node scripts/shot.mjs` builds nothing; run `npx vite build` first. It plays the first delivery in Chrome.
- `npx tsx scripts/mksave.ts 12 1 shots/save.json` writes a busy save, and
  `node scripts/look.mjs shots/save.json name "<snippet>"` opens it in Chrome for screenshots.
- `node scripts/drive.mjs 9333` keeps a browser open and runs snippets posted to it. Used for playtests.
