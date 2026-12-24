# Strand Freight: a rebuilt interface

Judged on the frozen build in a real browser at 1280 x 720, 1440 x 860 and 1920 x 1080, on a new game (seed 41, first two deliveries), day 14 (`pt4.json`) and day 15 (`d7.json`). 

**The idea in one line:** the map is the interface. Nothing is open until you ask for it, one graphic replaces each long list, and every problem comes with a button that starts the fix.

## (a) The ten worst problems, ranked

1. **By day 15 the default tab is a list of dead ends.** I opened the send form for all 18 orders. All 18 said "None free right now" and offered nothing else to press. The form should show who is on it and what can be done. (`uir-d15`, `uir-d15-dispatch`)
2. **Nothing explains a shortage across the network.** The main trouble on day 15 is medicine: 89 crates a day made, 99 needed, 6 of 18 orders. Finding that takes opening all eight places and adding up by hand. Tallow Farm has none left and an order 11 hours late, yet no alert mentions it: `alerts.ts` waits for `fill` under 0.62. Its panel shows "Supply 99%" beside "Medicine 0 +2 out". (`uir-d15-tallow`)
3. **The interface covers too much map, and hides what you are working on.** Covered with nothing selected, then with a centre selected: 37% and 58% at 1280, 31% and 51% at 1440, 23% and 38% at 1920. When sending from Centre Alder, the start of the route is under the right panel. `View.mid` shifts for the left panel only (+148 px), so with both open the view is centred 168 px too far right. (`uir-cover-1280`, `uir-d15-dispatch2`)
4. **Long lists of text where a picture would do.** Height of each tab against its 775 px window: Orders 1,939, Fleet 2,622, Standing 2,458, Build 1,088, Log 4,078. 19 standing orders fill 3.2 screens at 132 px each. 193 to 266 words are on screen at any time.
5. **Problems are described, not solved.** The blocked site says "Open the lane there and change that part of it" in three places at once, with no button in any of them. The survey already knows the blocked stretch (`Survey.blocks`). Five Send buttons sit under that text, for a site no robot can reach. (`uir-pt4-blocked`)
6. **Comparing 73 robots is not possible.** Each row shows a name, a battery bar and a cut-off sentence ("Carrying to Centre Do..."). Condition appears only below 60%, load never. No sorting. Moving ten robots to a group means ten 13 x 13 px boxes and a drop-down. (`uir-d15-fleet`)
7. **Colour does not carry one meaning.** Gold (#f0ab4e) is the network, cargo and the main button; warning yellow (#e9c874) is 9 degrees of hue away and sits in the same bars. Green, pale blue and yellow are close in brightness. Goods on the map are 9 px squares told apart by colour alone.
8. **A centre is hard to wire up, so it looks pointless.** Each place it serves needs its own standing order: 5 clicks each, 25 for five places, in a tab away from the map. Nothing on the map shows what a centre feeds. This feeds directly into the owner's remark that centres feel pointless.
9. **Alerts compete with everything.** Three cards take 272 x 258 px of the map's best corner for about 60 words. Two camps produce two almost identical cards. No key steps through them. (`uir-d15`)
10. **Small, faint and mouse-bound.** Tabs, headings and top bar figures are 12 px. Supplied materials fall to 2.4:1 contrast (45% opacity) and dimmed cards to 3.3:1. Close is 49 x 24, standing order buttons 25 high. Tabs, build tools, alerts and robots have no keys. A robot's own panel cannot send it anywhere.

## (b) The new structure

Sizes at 1440 x 860. Only the first four regions are always there. Together they cover 15% of the screen (31% now), and 74 words show instead of 193.

| Region | Size and place | Holds | Appears | Closes |
|---|---|---|---|---|
| **Top rail** | full width x 48, no box, a fade | menu, day and clock, five speeds, **days in stock for each of ten goods**, fleet bar, network count, You / Bot switch | always | never |
| **Dock** | 60 wide, left, from y 60 | Orders (O), Fleet (F), Standing (T), Build (B), Log (L), with counts | always; gone while the bot plays | |
| **Signals** | 312 wide at 76, 62; rows of 30 | the four worst alerts, one line each, merged by cause | when there is one | folds to one line while a tray is open |
| **Base line** | full width x 40, bottom | five map layers, one message line, 20 hour timefall line | always | never |
| **Drawer** | 344 wide, beside the dock, y 64 to 48 above the bottom | Orders, Fleet, Standing or Log | dock button or key | same key, Esc, the cross |
| **Inspector** | 340 wide, right 16, top 64, as tall as needed, actions pinned at its foot | whatever is selected | click on the map or a name | Esc, the cross, click on empty ground |
| **Tray** | up to 1,080 wide, centred, 48 above the bottom; 284 tall for sending (222 below 800 px), 167 for building | sending, building, lane, track and centre tools, bot view | an order, B, R or a tool | Esc, the cross, or finishing |

Rules that keep it calm:
- A tray and an inspector are never open together. Below 1,360 px, opening a tray also closes the drawer.
- The camera centres on the **free** rectangle, the part nothing covers. Whatever you are working on always ends up inside it.
- One map layer at a time. Goods rings hide camps; power circles show only for power, generators and track.
- One message line replaces the coach line and the toasts. A toast takes it for 4 seconds, then the hint returns.
- **Inspector template, the same for everything:** kind and name; cause and fix block if something is wrong; one graphic; at most three figures; details; two pinned actions.

Four graphics do the work of the old lists:
- **Route in section** (sending, lanes, track): ground height along the way, battery running down over it, camps and rain as hatched bands. Risk becomes a place on the route, not a percentage.
- **Days in stock** (top rail, places): every good on the same four day scale. Coral under one day.
- **Fleet cells**: one 28 px cell per robot. Shape is the type, filled means loaded, the line under it is battery. All 73 fit without scrolling.
- **Flow arcs** (standing orders): line width is crates moved. A thin arc with many robots on it is a wasteful order, visible at once.

**The page for one good** is new, and it is the answer to "why is this short". It opens from the top rail, a signal or a place: made against needed, who makes it, what holds them back, who runs out first, with rings on the map.

**Room for what is coming.** The robot model has a 304 x 176 slot in the inspector; the mock draws one. The bot mode uses the You / Bot switch: dock and edit controls go, the tray says what the bot is doing and why, and Take over ends it.

## (c) The main tasks, old and new

Old counts come from doing the task or reading the handlers. New ones are what the design needs. "k" is a key press.

| Task | Old | New | New steps |
|---|---|---|---|
| First delivery | 3 | 3, or 2 + 1k | click the goods tag above Tallow Farm; click the farm to lay the lane; Send or Enter |
| Later delivery | 2 | 2, or 1 + 1k | click the tag; Send |
| Lay a lane | 2 + 1k | 2 + 1k | R; start; finish. Points between steer it |
| Why is a place short | 9 or more, no answer | 1 or 2 | click the good in the top rail, or the place and then See medicine |
| Blocked site | 6 or more | 3 | click the signal; Change this stretch (both ends already set); one waypoint |
| Order cannot be sent, no robot free | dead end | 2 | the tray lists the three robots closest to finishing; Call back, or Put it first |
| Standing order | 7 | 2 + 2k | T; click two places; Enter |
| Ten robots into a group | about 13 | 3 | F; drag across cells; Move to group; choose |
| Build a generator | 3 | 1 + 2k | B; G; click. The tray says whether the materials can be spared and who hauls them |
| Centre, wired to five places | 28 or more | 9 | C; modules in the tray; click a lane. Once built: Connect places, five clicks, Done |
| Health of the network | read five tabs | 0 | top rail and signals |
| Handle a signal | 1, then hunt | 1k, then 1 | N moves the camera and opens it; its fix is the first button |
| Send one robot | 4, not from the robot | 3 | click the robot; Send it; click a place, then Enter |
| Compare 73 robots | 3.4 screens | 1k | F. Table has sortable columns for exact figures |

## (d) The visual system

Copy the values from the top of `mock.css` (also inlined in `mock.html`).

**Type.** IBM Plex Sans Condensed and Mono, already in the project. Five sizes only: **13** labels and small figures (nothing smaller), **15** text and rows, **18** city names, units and the Send button, **24 light** titles, **28 light** main figures. Numbers that change use Mono. Labels get 0.05em spacing, sentence case. Capitals are for the title screen.

**Spacing.** Steps of 4. Panel padding 18. Rows: 28 dense, 34 normal, 40 for footer buttons, 48 for Send. No target under 28 x 28.

| Colour | Hex | Means, and nothing else |
|---|---|---|
| Ink | `#0a0e10` | ground of every sheet, at 88% |
| Bone | `#e6eae8` | text and drawn lines |
| Dim | `#a3b0b4` | labels, healthy stock |
| Gold | `#f0ab4e` | cargo and the network: lanes, loads, output, battery charge, the one main action |
| Ice | `#a8d2e3` | what you have chosen, what is on its way, timefall |
| Coral | `#f07a66` | trouble. **Solid** is stopped or lost now, **outline** is coming |
| Hairline | `rgba(196,212,216,.16)`, strong `.40` | edges and rules |

Green and yellow go. Healthy is quiet, so the only warm red on screen is something to deal with. The ten goods keep their colours, but always inside their icon (paths for all ten are in the mock).

**Sheets.** Flat ink, one strong hairline on top with a 72 px ruler of ticks at its left. No other border, no corner brackets, no shadow.
**Buttons.** Main: gold edge, 16% gold fill, solid on hover, one per sheet. Plain: strong hairline. Text: dim, bone on hover. A key is shown in a small box after the label.
**States.** Hover 8% ice fill; chosen 13% ice fill with a 2 px ice edge; focus 2 px ice outline; disabled keeps full contrast text, loses its border and says why; empty states name the next action.

## (e) Every existing function and its new home

| Function now | New home |
|---|---|
| Continue, new network, region seed, legal line | Title screen, restyled |
| Menu: save, how it works, sound, save and go to title | Mark at top left, or M. Same sheet |
| How it works | Same sheet, plus the key list |
| Error sheet with reload | Unchanged |
| Pause and speeds, Space and 1 to 4 | Top rail, same keys |
| Fleet, network count | Top rail |
| Average trust, crates delivered | Menu sheet; trust also as each place's bar |
| Order list, urgent, late, on the way | Tags on the map; Orders drawer with 36 px rows sorted by time left |
| Orders further away; no one can spare | Two folded headings in the Orders drawer |
| Building sites, road parts, Send per good, mixed load | Sites heading in the Orders drawer; site inspector |
| Repairs list | Repairs heading in the Orders drawer; Wear layer on the map |
| Send form: from, robot, crates, max, weight | Tray: click a source on the map, three best robots and "all robots", stepper and crate pips |
| Time, battery, fall, reasons, trust gained, charging stops, robot fetched from afar | Tray figures and route section; reasons on hover and as one line under it |
| Send, Send anyway | Send; when unsafe it becomes "Send anyway" with the reason above it |
| Lay another lane, make it a standing order | Tray header |
| New lane: robot type, survey, who can pass, road left behind | Lane tray with the route section |
| Lane: length, robots, access, robbery risk, road condition, pave, change, close, remove | Lane inspector, section graphic, Change pinned |
| Waypoints, take back, cancel | Unchanged: click, Backspace, Ctrl+Z, Esc |
| Place: trust, supply, size, effects, needs, makes, docks, bays, queues, limits, rain | Place inspector as in the mock. Limits and effects go in the cause block; blurb on hover of the name |
| Send some, mixed load, new standing order here | Click a stock row; Send supplies (D); Standing order (T) |
| Fleet filters by state, type, group; pick all; move to group | Cells are grouped by state; click a heading to pick all; type and group filters in Table |
| Robot help | Signal button, robot inspector, stranded cells |
| Assemble, new robots join, keep building, assembly progress | Fleet drawer, third section "Assemble" |
| Robot: status, battery, condition, cargo, quality, totals, group, loadout, return | Robot inspector with the model |
| Standing orders: new, priority, fill, pause, remove, note, moved | Standing drawer: 28 px rows, controls under the chosen one, note in the message line |
| Groups: add, name, waits at, routes, build, rescue, spare, cover, disband, show on map | Settings on the group's header row; hovering it lights its robots |
| Build: seven tools, prices | Build tray. R lane, G generator, H shelter, P road, J bridge, C centre, K track |
| Road and bridge preview, pave all, track grades, materials, lay to a base | Build tray while the tool is held |
| Lines list | Build tray, right side; also click the track |
| Centre modules before placing, usual layout | Build tray after C |
| Centre: use, queues, add, extension, cancel, shelves, choose goods, track from here, take down | Centre inspector, same template; shelves on the stock rows |
| Standing order in and out of a centre | Connect places: click places on the map to switch each on or off |
| Generator, shelter, bridge, depot: condition, charging, repair needs, remove | Site inspector |
| Line and train panels: laid, power, trip time, buy train, leave rule, timetable, remove | Line and train inspectors, track section graphic |
| Camp and BT panels | Same facts on the template, advice cut to one line and a button: "Lead a lane around it" |
| Alerts | Signals, plus N |
| Forecast buttons and text | Timefall line: drag to look ahead, let go or press Now to return |
| Coach, toasts | Message line |
| Log | Log drawer, with All / Trouble / Deliveries |
| Pan, zoom, drag, keys | Unchanged |

## (f) Build plan, about 11 hours, or 7.5 to the cut after step 6

Each step leaves the game playable. Stop after step 6 if time runs short.

1. **Tokens and icons (1 h).** Replace the two stacked layers of `src/style.css` with one sheet built from `mock.css`. New `src/ui/icons.tsx` with goods and tool paths as strings, usable by SVG and `Path2D`. Update `Chip` and `Bar` in `bits.tsx`.
2. **Shell (1.5 h).** `app.tsx`: top rail, dock, drawer closed by default (`game.tab` may be null). `game.ts`: `free()` returns the uncovered rectangle; `frame()` and `select()` use it instead of `innerWidth - 700`. `render/view.ts`: `mid` and a new vertical middle come from `free()`; ease between values so the map glides. Replace the two `game.tab === 'build'` tests with the layer or tool. `input.ts`: dock keys, N, M, Esc order.
3. **Signals, message line, timefall line (1 h).** `app.tsx`, `wild.tsx`, `coach.ts` (it says "on the left"), `sim/alerts.ts`: add an optional `act` per alert, merge camps, add a shortage alert per good.
4. **Send tray (1.5 h).** New `ui/send.tsx` from `DraftPanel`, new `ui/section.tsx`. Height comes from `terrain.h` along the plan's legs, bands from `muleAt` and `Survey.blocks`. `game.ts`: click a place to change the source; list robots when none is free.
5. **Inspectors (1.5 h).** Move place and robot out of `app.tsx` into `ui/place.tsx` and `ui/robot.tsx`; fit `centre.tsx`, `works.tsx` and `wild.tsx` to the template. Robot model in `ui/model.tsx`.
6. **Goods page and layer (1 h).** New `sim/flow.ts` (sum `output`, `usage` x 0.65, stock), `ui/goods.tsx`, a `good` kind of selection in `game.ts`, rings in `view.ts`. Unit test the sums.
7. **Build tray (1 h).** `works.tsx`, `centre.tsx`, `input.ts`; Connect places in `game.ts`.
8. **Fleet cells, standing rows, arcs (1.5 h).** `routine.tsx`, `view.ts`, `input.ts` for two-click standing orders.
9. **Map labels (0.5 h).** `view.ts`: goods icons in tags, only late and urgent below zoom 5, try four label positions and drop a clash.
10. **Title, menu, help, and the bot switch (0.5 h).** Hide the switch until stage 7 exists.

## (g) Keep, because it works

- The three click first delivery with the start already set, and the route that finds its own way.
- Time, battery and risk before sending, with reasons in plain words.
- The dark relief map, thin contours, and gold only for the network.
- Place symbols (six sides, diamond, square) and the supply ring.
- "What is wrong, then what fixes it" in every alert. The new design adds the button.
- Panels that fade when the pointer goes under them, taking back a waypoint, drop-downs that give the keyboard back.
- The exact forecast, materials as the only price, plain names.

## Notes on the mock

Positions, stock, robots, orders, standing orders and the Centre Alder to Cairn route come from the day 15 save. Made up for display: three free robots at Centre Alder (the save has none), the shape of the battery curve between its real ends, ST-01's progress and where its wear is drawn, the bot's text, and the marks on the timefall line. Robots have one condition figure, not one per leg, so the model should pick the worn part from the robot's id. The mock's camera is fixed, so at 1280 some places sit under a sheet; `free()` solves that in the game. The Orders and Log drawers, group settings, the centre inspector and the lane tray are described above but not drawn.
