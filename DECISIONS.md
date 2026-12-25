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
13. **Waypoints instead of freehand drawing (asked for by the project owner, mid-build).** This overrides the brief's "routes are drawn freehand" and decision 4 above. The player clicks waypoints; the game finds the way between each pair for the chosen robot type and still shows time, battery and risk, with reasons, before anything is sent. Changing part of a lane works the same way. With an order open, the start is already set, so one click on the destination is enough.
14. **The router weighs time against risk.** It prices the chance of a fall or an ambush in minutes, the same way dispatch does. It does not plan around battery: choosing where chargers go stays the player's problem.
15. **Standing orders open once a first settlement joins,** and can serve any place that has taken 20 crates by hand. That keeps the manual start without making far cities a chore.

16. **Look closer to the source, by request.** The user asked mid-build for a style closer to Death Stranding. The map is
    now a lit relief of basalt, moss and ash under drifting mist with thin pale contours, and the interface uses
    hairlines and light, widely spaced capitals. Gold is kept for the network and its cargo. All of it is drawn by the
    game's own shader and styles. No logo, layout, text or image is copied, as the brief requires.

17. **Roads and long lines are split into parts.** A road is marked along a lane as sites of about 2.4 km, supplied in
    order, and each part opens when its goods arrive. The player sees one card per road.
18. **Track is laid outward from a depot at each end.** Crews can only be supplied where robots can go, and nothing
    should need the line it builds. Depots stand at two connected bases and share the materials.
19. **Track keeps to a 5% grade by engineering, not by refusing.** The line is routed over smoothed land, then cut or
    filled until no stretch is steeper. Digging costs extra ceramics and resins. Ground too steep for that is refused.
20. **Trains draw power from generators beside the track.** Without it they crawl at a fifth of the speed. This gives
    generators a second job and makes the dark stretches a problem to solve.

21. **The timefall forecast is exact.** Fronts are created 20 hours ahead and move in straight lines, so what the strip
    shows is what falls. The player plans around rain; they never gamble on it.
22. **Rain ages what is out in it.** Uncovered cargo loses quality, covers save most of it, and robots with goods that
    spoil wait at a shelter if one is on the way. Trains are closed, so they keep cargo dry. That gives rail a second use.
23. **Wear is paid for in goods too.** Below 70% a road, bridge, generator or stretch of track asks for a small repair
    delivery. Below 10% it stops working until that arrives. Requests go out four times a day.
24. **MULEs take crates, not robots.** Camps settle by day 4 at the earliest, where loaded traffic is rich. They warn
    before moving, go quiet after a theft, and never touch an empty robot. New lanes and careful groups go around them.
25. **BT areas only stop building crews,** as the brief says. Robots walk through.
26. **Goods only move from where they last longer to where they run out sooner.** Without this rule two hubs passed the
    same crates back and forth for ever.
27. **Track crews supply their own trackside.** Sites within reach of laid track are stocked by rail from either base.
28. **Well supplied places warm up by themselves.** A place that had everything it asked for could stop just short of
    joining, with nothing left to deliver.
29. **Test time limits are generous on purpose.** The default 5 seconds failed the stage 3 deploy by 77 ms on GitHub's
    runner, with no assertion failing. The limits are now 60 seconds, and 240 for the two long games. No check changed.

30. **A finished centre becomes a place** under the id its site had, so lanes, standing orders, track and saves treat it
    like any other stop. What it stocks follows the places it has standing orders with, or a list the player picks.
31. **Goods passing through a centre are not counted as delivered,** or a detour would inflate the score and the fleet
    allowance.
32. **A centre with charging bays is a base.** Robots wait, charge and get repaired there. New ones are only assembled
    in cities. Modules can be added later and are paid for from the centre's own stock.
33. **A bot-plays mode is added as stage 7,** asked for by the user mid-build. It comes last, after polish.
34. **Finished routes are checked at their real slope.** Rounding off a route could leave a few steps just too steep, so
    a lane looked open and no robot could use it. The smoothing now backs off where that happens, and any site that
    robots cannot reach is reported with the reason.
35. **Settlements stand in distant clusters.** The user pointed out that centres are pointless when every settlement is
    close to a city. Only the first settlement is near Harrow now. The others form two pairs 9 to 17 km out, which is
    where a centre pays. In 20-day bot games on two regions, robots with centres walked under a third of the distance for
    the same supply levels. Saves from before this keep their old map.
36. **Shortages are passed up through centres.** A centre asks for what the places behind it lack, so it fills with what
    is needed. Half of each good's shelf is reserved, so bulk goods cannot crowd out the rest and two centres cannot
    fill each other up.
37. **A train is assembled in the closest city its track can reach.** Before, only a line that started at a city could
    get one, so track between two centres was useless.
38. **Groups wait at the closest base unless told otherwise,** and a centre far from help offers to base a crew there.
39. **Trails are saved exactly.** They were rounded before, so a loaded game slowly drifted from the one that was saved.
40. **Routes never cut a corner past ground they cannot cross.** The test for wheeled routes caught one on the new map.
41. **The interface is being rebuilt,** asked for by the user. A fresh reviewer judged it in a browser and proposed a
    new one, kept in docs/interface.md. The map stays the main thing, panels open on request, and problems get buttons.
42. **The map stays still when panels open.** The proposal wanted the view to glide to the middle of the uncovered part
    each time. That moves the ground under the pointer, so only opening a trip or an alert moves the view, and a click
    on something under a panel moves it just far enough to be seen.
43. **Colours mean one thing each.** Gold is cargo and the network, ice is what is chosen or on its way, coral is
    trouble. Green and yellow are gone, so the only warm red on screen is something to deal with.
44. **Every alert that can be fixed carries the fix as a button.** Camps that rob are one alert, and so is a good that
    runs short everywhere. A way around a camp is only offered when a robot can walk it.
45. **E sends supplies,** not D as proposed, because W, A, S and D move the map.
46. **The robot drawing is done here** and not in stage 6, because the robot panel was being rebuilt anyway. It shows
    the load by weight and goods, the battery in ten cells, and worn legs. A robot has one condition figure, so which
    leg shows wear first comes from its id.
47. **All sound is made in the browser.** Wind grows with height, rain is heard where it falls, a hum marks BT areas,
    and one long soft note plays now and then. Music has its own switch. Everything goes quiet when the tab is hidden.
48. **When the last place joins,** light runs over the whole network and a card sums up the game so far. It pauses
    nothing. From then on places keep growing, with a ceiling that rises by a twentieth of their size a day.
49. **Three robots get their orders each game minute,** where it was twelve every five. The longest pauses in a late
    game came from those moments. Late games now take about a third of the time they did in the slowest region.
50. **The land is painted in slices and the rain on top of it,** after the user saw frames drop in timefall. Before, the
    whole map and its rain were painted together eleven times a second, so rain stuttered and one frame in every 90
    milliseconds was heavy. Now the land is renewed an eighth at a time and only the drops are drawn on every frame. In
    software drawing the worst frames fell from 219 to 62 milliseconds.
51. **A lane that ends on another forks into it with two curves,** and robots follow the curve. Lanes that cross at a wide
    angle get rounded corners, and ones that brush past each other just cross. Road surfaces run into each other.
52. **A site, generator or shelter belongs to the closest lane robots can reach.** It used to join every lane near it, so
    a robot could step from one lane to another at a generator standing between them. Both lanes still charge there.
53. **A robot that ran flat beside a charger charges.** Bringing the last parts of a generator could leave a robot
    stranded right beside it, because only moving robots looked for a charger.
54. **A robot sent to fetch something can take a load on the way out,** for the place it collects from or one close to its
    way: at most a quarter and 15 minutes longer. The form offers it, off at first, and remembers the last choice.
55. **A centre shares what it holds among everyone short of it,** unless a place has another way to get the good. Before,
    the first place to ask emptied the shelf, and one settlement could wait for days beside a full centre.
56. **A crew at a centre has a size the player sets,** starting from what its work needs. Taking the last robot away gives
    its orders back to the groups they came from.
57. **A full-grown place may pass its usual size once everyone has joined,** which decision 48 brought in. The long tests
    now check that rising ceiling; they had the old fixed one.
58. **Places win a click over vehicles standing on them.** A stranded robot there is reached through its alert.
59. **The game waits while the menu or the help is open,** and keys do nothing behind them.
60. **A bot can play,** asked for by the user as a bonus once the game is done. It uses the same commands a player does
    and has no goods, speed or knowledge a player lacks. "Watch a bot play" on the title screen gives it a network of its
    own, saved apart from yours. The You and Bot switch (X) hands over the network you are in. It removes nothing of
    yours, and what it built stays when you take over.
61. **It says what it does and why** on a card, and the view glides to its latest move. In quiet spells it shows robots
    under way, building sites, trains and the whole region. Touch the map and the view is yours for 12 seconds.
62. **It keeps playing behind other tabs.** A small worker keeps time there, because browsers stop drawing hidden pages.
    A network you play yourself still waits for you.
63. **The bot only leads a lane around MULEs when no safe way exists yet.** A 30-day network now has 19 lanes, not 34,
    and delivers more.
64. **A new network asks before it replaces the saved one,** with a second click on the same button.
65. **A robot may leave for a generator without enough charge to come back, if its load completes it.** It waits there
    until the generator runs, charges, and returns. The form used to answer "place a generator" to someone supplying one.
66. **The send form shows the whole trip:** from where the robot stands, by way of the load, to the door. Before, the time
    covered all of it and the drawing only the last leg.
67. **The view stops a little past the edge of the map.** Only its centre was held before, so half the screen could be
    black.
68. **A place joining gets a line across the map for six seconds,** with what it changes. A delivery lifts "+3 trust"
    from the place it reached. Nothing pauses for either.
69. **Trains on one line keep 800 m apart,** and one waits at the station until the last is clear. A train set to leave
    when full no longer goes with a handful of crates after three hours; it waits for a quarter load, or half a day.
70. **Of two names that would cover each other, only the bigger place's is drawn** until there is room or it is pointed at.
71. **Version 1 is frozen and version 2 has its own address,** asked for by the user, who likes the first one as it is. The
    old address is always built from one commit. Version 2 is at /v2/ with saves under other names, and can copy a
    network over from version 1 without touching the original.
72. **The bot says what it waits for between its moves,** announces every place that joins, and sums up each day. It
    used to go silent for up to eleven minutes. It stops adding robots when a quarter of them are free.
73. **The bot marks shelters on busy lanes,** and paves only lanes somebody walks.

## Version 2: the rework

A fresh agent played and read the whole game from top to bottom. Its main finding was that by day 15 the network ran
itself: no decision was left, one train did the work of 130 robots, and most of the fleet stood idle. The rework follows
its list, most important first.

74. **A new network opens with your base and the first place to supply both in view,** and the map fades into fog at its
    edges.
75. **Three alerts are shown at most,** and a group without robots has a button that sends it the idle ones.
76. **The figures along the top are average days in stock,** with one tick for each place that uses the good, coral when
    that place has next to none. The worst place alone read 0.0 nearly all the time.
77. **Places can be expanded.** There are 17 ways, each at one place, for one good, paid for in goods hauled there. None
    needs the good it makes, so a shortage never blocks its own cure. "Too little is made" now comes with a decision.
78. **Places ask for something large, two at a time, and you can promise one.** It has four days. Kept, the region has it
    for good: a bigger town, room for 8 more robots, a new base, a stretch without MULEs, or works that last four times
    longer. Missed or called off, people leave and trust falls by 18. At most one of the goods is made at the place that
    asks, so it always comes down to hauling.
79. **Once everyone is connected, needs rise by a tenth of the first day's each day.** Before, only the ceiling on size
    rose, so a finished network never came under pressure again. A town twice the size also uses nearly three times as
    much.
80. **A train carries 800 kg at about three times walking pace,** the work of some ten robots. It was 6,000 kg, the work
    of 130, which left 40 to 68 of 80 robots idle. It costs a third less now.
81. **Lost cargo costs trust by how much of the waiting goods it was,** not a flat amount per load.
82. **A group that stands about says why, with one button that puts it to work:** move them to a group that is short of
    hands, resume paused orders, or fill places up. The assembly list says how many places each type can reach from there
    on your lanes. An order counts as stalled only when nobody at all can work it.

83. **Night falls, from 18:00 to 07:00.** The land goes dim and blue, the contours stay bright enough to read. Every
    connected town is a cluster of lit houses that grows with it, a town that goes short has fewer lights on, and one you
    have not reached is dark. Robots and trains throw a beam. A new game starts at 08:00, so the first day is light.
84. **Rest the pointer on the end of a lane and other ways appear,** but only if they go elsewhere and are better at
    something: the gentlest, or one open to a robot the quickest shuts out. On seed 7 the quickest way up to Cairn is
    10.5 km for Stilts alone, and the one Coursers can use is 24 km. A single click on the end still lays the quickest
    lane, and waypoints still steer.

85. **A road says what it brings before you pay for it:** which robots it lets in, how many times as fast each type goes,
    and how far falls drop. Roads were never weak (Coursers go 1.7 to 2.9 times as fast on them), but nothing said so.
86. **The first load ever delivered is a moment,** with how many more like it until the place joins. Before a place joins,
    its lights come on one by one as it comes to trust you.

87. **A hub that never has enough shares anyway.** Between two places that both only use a good, the one with fewer days
    left gets some, however little there is. A place used to refuse below half a day's worth, so Tallow Farm, which gets
    its medicine through Harrow, had none for weeks in every game while 1,455 crates lay spare elsewhere.
88. **The bot goes for two places at once when six robots or more are free,** and will go further for the only maker of a
    good. All places now join by day 11 to 14 instead of 12 to 21.

A second fresh agent played the rework from a new game to day 3, and a late one from day 19 to 25. What it found, fixed:

89. **A suggested way around a camp must suit every kind of robot that uses the lane.** One shut Drovers out of the only
    road to a city. If there is no such way the game says so. Changing or removing a lane can be undone from the bottom
    line, and the panel names who would be shut out.
90. **Half of every delivery goes to the works at a place that lives from hand to mouth.** Its people used to eat all of
    it, so a promise stood at 239 of 362 provisions for three days, marked "coming", and failed. The same save now keeps
    it. "Coming" counts only what the works will really get.
91. **Trust cannot pass what supply allows.** Below 90% supplied it sinks, to 50 at half supplied, however many robots
    call. A broken promise takes 15 off that for two days. It used to be back within hours.
92. **A good that is short says where it lies.** When a pile sits in one place and another has under a day left, the
    panel offers the order between them, or puts the one there is first. A fire or failed harvest is named as the cause,
    with who will not last until it is over, and building more is not advised because of one.
93. **Idle robots are only moved to where loads lie waiting,** counted in loads, so two groups no longer pass them to and
    fro.
94. **Alerts of one colour are ordered by what matters:** a promise in its last twelve hours, then provisions, then
    medicine. "Take the safest routes" is only advised where other lanes lead past the camp.
95. **The bottom line has a goal to the end:** the promise that runs, who is below 80% supplied, or for how many days
    nobody has gone short. The longest run is kept, and 3, 7, 14, 30, 60 and 100 days get a moment.
96. **A settlement that has become a base can have track.**
97. **Opening a lane or track panel moves the map** so that no place lies under it. Tab belongs to the lane in hand.

Needs still rise by a tenth a day. Steeper rises were tried (0.14 and 0.18) and brought the squeeze about two days
sooner, but shortages now cost trust, which is a better answer to "the stakes are soft" than more of them.

Measured with the bot over 28 days, seeds 1, 3 and 7: all places join by day 10 to 12, 0 to 4 robots stand idle
from day 12, and 6 to 9 promises are kept with 0 or 1 missed. By day 28 the worst place is 73 to 95% supplied, and trust
is lowest, at 81, where supply is. Left alone from day 15 (seeds 1 and 7), nobody is short for some days, and by day 24
the lowest places are at 76 to 87%. A mixed fleet, measured before decisions 87 to 97, delivered 57 to 96% more on day 24
than a fleet of any single type.
