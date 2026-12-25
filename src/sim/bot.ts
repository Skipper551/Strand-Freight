import { extend, limits, placeCentre } from './centre';
import { amount, GOODS, type GoodId } from './goods';
import { flows, verdict } from './flow';
import { accept, ASKS, cannotExpand, expand, EXPANSIONS, expansionCost, gainOf, hardest, makesOf, planName, planShare, promised, type AskKind } from './growth';
import { defOf } from './places';
import { isFree } from './robots';
import { reaches } from './crew';
import { campReach } from './wild';
import { addGroup, addLane, addStanding, removeLane, removeStanding, assemble, buildAt, knows, sendHaul, setGroup, snapTo } from './commands';
import { pack, planTrip, tripTime } from './dispatch';
import { batteryCap } from './robotTypes';
import { pave, planPave } from './build';
import { addRail, buildTrain, feed, isOpen, railBed, railCost } from './rail';
import { laneAccess } from './explain';
import { findPath } from './graph';
import { resample } from './lanes';
import { robotCost, routeThrough } from './route';
import type { Sim } from './sim';
import { W } from './terrain';
import type { BotState, Camp, Lane, Place, RobotType } from './types';

export function drawLane(sim: Sim, a: { x: number; y: number }, b: { x: number; y: number }, type: RobotType = 'light'): Lane | null {
  let p: ReturnType<typeof routeThrough> = null;
  // On the hardest ground a finished line can end up just over the limit, so ask for more room there.
  for (const keep of [0.9, 0.8, 0.7]) {
    const q = routeThrough(sim, [a, b], robotCost(sim, type, 0.6, keep));
    if (!q) break;
    p = q;
    if (!laneAccess(sim, resample([a, ...q, b], 0))[type]) break;
  }
  if (!p) return null;
  const f = snapTo(sim, a.x, a.y, 2);
  const t = snapTo(sim, b.x, b.y, 2);
  if (!f || !t) return null;
  return addLane(sim, p, f, t);
}

/** Puts generators along a lane so that no stretch without power is longer than `gap` cells. */
export function powerLane(sim: Sim, lane: Lane, gap: number) {
  const n = lane.pts.length / 2;
  // A settlement has no charger of its own, so the first generator goes right outside it.
  let since = sim.power[Math.floor(lane.pts[1]) * W + Math.floor(lane.pts[0])] ? 0 : gap - 4;
  for (let i = 0; i < n; i++) {
    const x = lane.pts[2 * i];
    const y = lane.pts[2 * i + 1];
    const c = Math.floor(y) * W + Math.floor(x);
    const planned = sim.s.structs.some((s) => s.kind === 'generator' && Math.hypot(s.x - x, s.y - y) < 9);
    if (sim.power[c] || planned) since = 0;
    else since += lane.step;
    if (since >= gap && !buildAt(sim, 'generator', x, y)) since = 0;
  }
}

/** Lays track between two bases, with generators beside it wherever it would be dark. */
export function layRail(sim: Sim, a: Place, b: Place) {
  const p = routeThrough(sim, [a, b], railCost(sim), railBed(sim.terrain));
  if (!p) return `no line to ${b.name}`;
  const l = addRail(sim, resample(p, 2).pts.reduce<{ x: number; y: number }[]>((o, v, i, s) => (i % 2 ? o : (o.push({ x: v, y: s[i + 1] }), o)), []), a.id, b.id);
  if (typeof l === 'string') return l;
  return l;
}
/** Marks a generator at the middle of each dark stretch, reached by a spur lane. */
export function powerRail(sim: Sim, l: { pts: number[] }) {
  const lit = feed(sim, l.pts, true);
  let from = -1;
  for (let i = 0; i <= lit.length; i++) {
    const dark = i < lit.length && !lit[i];
    if (dark && from < 0) from = i;
    if (!dark && from >= 0) {
      for (let k = from + 34; k < i + 30; k += 66) {
        const j = Math.min(i - 1, k);
        const x = l.pts[2 * j];
        const y = l.pts[2 * j + 1];
        const near = sim.s.lanes.filter((q) => !q.retired).flatMap((q) => q.pts.flatMap((v, n) => (n % 2 ? [] : [{ x: v, y: q.pts[n + 1] }]))).reduce((m, q) => (Math.hypot(q.x - x, q.y - y) < Math.hypot(m.x - x, m.y - y) ? q : m));
        if (!buildAt(sim, 'generator', x, y) && Math.hypot(near.x - x, near.y - y) > 3) drawLane(sim, near, { x, y });
      }
      from = -1;
    }
  }
}

/** What the bot already looks after in a network someone else started. */
function takeStock(sim: Sim): BotState {
  const g = sim.graph();
  const seen = new Set(['p0']);
  const list = ['p0'];
  for (let i = 0; i < list.length; i++)
    for (const e of g.verts.get(list[i])?.edges ?? [])
      for (const v of [e.a, e.b]) if (!seen.has(v)) seen.add(v), list.push(v);
  const group = [...sim.s.groups].sort((a, b) => sim.s.robots.filter((r) => r.group === b.id).length - sim.s.robots.filter((r) => r.group === a.id).length)[0];
  return { on: false, group: group?.id ?? '', linked: sim.s.places.filter((p) => p.joined || seen.has(p.id)).map((p) => p.id), done: [], orders: [], said: [] };
}

/** "a 5.1 km" but "an 8.2 km". */
const aKm = (km: number) => `${/^(8|11|18)/.test(km.toFixed(1)) ? 'an' : 'a'} ${km.toFixed(1)} km`;
/** "Textiles are" but "Medicine is". */
const be = (g: GoodId, one: string, more: string) => `${GOODS[g].name} ${GOODS[g].many ? more : one}`;
const names = (l: string[]) => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const share = (s: { need: Partial<Record<GoodId, number>>; got: Partial<Record<GoodId, number>> }) => {
  const sum = (o: Partial<Record<GoodId, number>>) => Object.values(o).reduce((a, b) => a + (b ?? 0), 0);
  return `${Math.floor(sum(s.got))} of ${sum(s.need)} crates have arrived`;
};

/** What the bot is waiting for or keeping an eye on. Its moves can be hours apart, and this fills the time between them. */
export function mind(sim: Sim): string {
  const { s } = sim;
  const out: string[] = [];
  const site = s.structs.filter((q) => q.state !== 'done').sort((a, b) => a.born - b.born)[0];
  if (site) out.push(site.halted ? `${site.name} has to wait. ${site.halted}.` : site.state === 'build' ? `A crew is building ${site.name}, ${Math.round(site.progress * 100)}% done.` : `Waiting for materials at ${site.name}: ${share(site)}.`);
  for (const p of s.places)
    if (!p.joined && !p.dc && s.bot!.linked.includes(p.id)) out.push(`Winning over ${p.name}: trust ${Math.floor(p.trust)} of ${defOf(p.key).joinAt}.`);
  const dry = flows(sim).filter((f) => f.used > 0).sort((a, b) => a.days - b.days)[0];
  if (dry && dry.days < 1) {
    const v = verdict(sim, dry);
    if (v.tone !== 'ok') out.push(`${dry.days < 0.3 ? be(dry.good, 'is nearly gone', 'are nearly gone') : be(dry.good, 'is short', 'are short')}. ${v.head} ${v.text}`.trim());
  }
  for (const p of s.places)
    if (p.plan) out.push(p.plan.progress ? `A crew is at work on ${planName(p.plan).toLowerCase()} in ${p.name}.` : `Hauling materials to ${p.name} for ${planName(p.plan).toLowerCase()}: ${Math.round(planShare(p.plan) * 100)}% there.`);
  const free = s.robots.filter(isFree).length;
  if (free > idleLimit(sim)) out.push(`${free} robots are free, so it assembles no more for now.`);
  const train = s.trains.filter((t) => !t.at && t.cargo.length).sort((a, b) => a.s - b.s)[0];
  const line = train && sim.rail(train.line);
  if (line) out.push(`${train.name} is on its way to ${sim.nameOf(train.dir > 0 ? line.b : line.a)} with ${train.cargo.reduce((n, c) => n + c.qty, 0)} crates.`);
  const wet = s.robots.filter((r) => r.state === 'shelter').length;
  const on = s.robots.filter((r) => r.cargo.length).length;
  if (on > 1) out.push(`${on} robots are carrying goods${wet ? `, and ${wet} of all robots wait${wet === 1 ? 's' : ''} out timefall in a shelter` : ''}.`);
  if (!out.length) out.push('Waiting for robots to come back.');
  return out[Math.floor(sim.min / 120) % out.length];
}
/** More free robots than this means there is not enough work for another one. */
const idleLimit = (sim: Sim) => Math.max(6, sim.s.robots.length * 0.25);

/** Hands the network to the bot, or back. It learns what stands here now, and keeps what it knew. */
export function setBot(sim: Sim, on: boolean) {
  const old = sim.s.bot;
  if (on) {
    const now = takeStock(sim);
    // What already stands is no news of its own.
    const had = [...sim.s.places.filter((p) => p.dc).map((p) => `open ${p.id}`), ...sim.s.places.filter((p) => p.joined).map((p) => `had ${p.id}`), ...sim.s.rails.filter((r) => isOpen(sim, r)).map((r) => `had ${r.id}`)];
    sim.s.bot = { ...now, group: sim.s.groups.some((g) => g.id === old?.group) ? old!.group : now.group, linked: [...new Set([...(old?.linked ?? []), ...now.linked])], done: [...new Set([...(old?.done ?? []), ...had])], orders: old?.orders ?? [], said: old?.said ?? [] };
    // Somebody has to bring materials to building sites.
    const g = sim.s.groups.find((q) => q.id === sim.s.bot!.group);
    if (g && !sim.s.groups.some((q) => q.build)) g.build = true;
  }
  if (sim.s.bot) sim.s.bot.on = on;
}

/**
 * A competent player: links places outward, builds power, adds robots and leaves standing orders. It uses the same
 * commands and the same router as the interface. The game runs it when the bot is playing, and the long tests always do.
 * What it remembers lives in the save.
 */
export class Builder {
  build = true;
  /** whether it builds distribution centres */
  centres = true;
  /** types it assembles in turn, when that is not left to it */
  mix: RobotType[] | null = null;
  constructor(public sim: Sim, public verbose = false) {
    sim.s.bot ??= takeStock(sim);
  }
  get me() {
    return this.sim.s.bot!;
  }
  /** True the first time it is asked about something. */
  private once(k: string) {
    if (this.me.done.includes(k)) return false;
    this.me.done.push(k);
    return true;
  }
  /** Notes a move, with the reason for it and where to look. */
  say(text: string, why = '', at?: { x: number; y: number }) {
    this.me.said.push({ t: this.sim.min, text, why, ...(at ? { x: at.x, y: at.y } : {}) });
    if (this.me.said.length > 40) this.me.said.shift();
    if (this.verbose) console.log(`d${(this.sim.min / 1440).toFixed(1)} ${text}`);
  }
  /** Call every 30 game minutes. Looks after the crews, then does at most one big thing, so no moment takes long. */
  act() {
    this.crews();
    this.supply();
    this.extendCentres();
    this.trade();
    this.robots();
    // A place that joins is the best news there is, so nothing else is said over it.
    if (this.joins()) return;
    void (this.reach() || this.grow() || (this.build && ((this.centres && this.centre()) || this.track() || this.trains() || this.shelter() || this.paveOne())) || this.goAround() || this.sumUp());
  }

  private joins(): boolean {
    const { sim } = this;
    let news = false;
    const all = sim.s.places.filter((p) => !p.dc);
    for (const p of all) {
      if (p.id === 'p0' || !p.joined || !this.once(`had ${p.id}`) || sim.min - (sim.s.milestones[p.key] ?? 0) > 120) continue;
      const makes = (Object.keys(defOf(p.key).makes) as GoodId[]).map((g) => GOODS[g].name.toLowerCase());
      this.say(`${p.name} joined the network`, `${all.filter((q) => q.joined).length} of ${all.length} places are in. ${p.kind === 'city' ? 'It is a base with robots of its own now' : `Robots can collect its ${makes.join(' and ')} from now on`}`, p);
      news = true;
    }
    return news;
  }

  /** Promises what the network can keep, and enlarges whatever makes too little. */
  private grow(): boolean {
    const { sim } = this;
    const s = sim.s;
    if (s.asks?.length && !promised(sim)) {
      const best = s.asks.map((a) => ({ a, p: sim.place(a.node)!, h: hardest(sim, a.need) })).filter((q) => !q.p.plan && q.h.days < 2).sort((x, y) => x.h.days - y.h.days)[0];
      if (best && !accept(sim, best.a.id)) {
        const k = ASKS[best.a.what as AskKind];
        this.say(`Promised ${best.p.name} its ${k.name.toLowerCase()}`, `${k.gain(best.p)}. ${best.h.text}`, best.p);
        return true;
      }
    }
    const busy = s.places.filter((p) => p.plan?.kind === 'expand').length;
    if (busy >= 2 || s.places.filter((p) => p.joined && !p.dc).length < 4) return false;
    for (const f of flows(sim).filter((q) => q.used && q.made < q.used * 1.08).sort((a, b) => a.made / a.used - b.made / b.used)) {
      const best = EXPANSIONS.filter((e) => e.good === f.good)
        .map((e) => ({ e, p: s.places.find((q) => q.key === e.at)! }))
        .filter((q) => !cannotExpand(q.p) && hardest(sim, expansionCost(q.p, q.e)).days < 2)
        .sort((a, b) => gainOf(b.p, b.e) - gainOf(a.p, a.e))[0];
      if (!best || expand(sim, best.p.id, best.e.key)) continue;
      const n = Math.round(gainOf(best.p, best.e));
      this.say(`Expanding ${best.e.what} at ${best.p.name}`, `The network makes ${Math.round(f.made)} ${GOODS[f.good].name.toLowerCase()} a day and needs ${Math.round(f.used)}. This ${best.e.add ? `adds ${n}` : `saves ${n}`} a day`, best.p);
      return true;
    }
    return false;
  }

  /** Once a day, when nothing else happened for a while: how the network did. */
  private sumUp(): boolean {
    const { sim, me } = this;
    const days = sim.s.stats.days;
    const [was, now] = days.slice(-2);
    const last = me.said.at(-1);
    if (!now || me.told === now.day || (last && sim.min - last.t < 360)) return false;
    me.told = now.day;
    const n = now.delivered - was.delivered;
    const old = was.delivered - (days.at(-3)?.delivered ?? 0);
    const dry = flows(sim).filter((f) => f.used > 0).sort((a, b) => a.days - b.days)[0];
    const change = Math.abs(n - old) < old * 0.05 ? 'About as many as the day before' : `${Math.abs(n - old)} ${n > old ? 'more' : 'fewer'} than the day before`;
    this.say(`${n} crates delivered on day ${now.day}`, `${change}. ${dry.days < 1.5 ? `${be(dry.good, 'runs', 'run')} out first, at ${dry.users[0].p.name}` : 'Nothing is close to running out'}`, dry.users[0].p);
    return true;
  }

  /** Puts a shelter on the busiest lane without one, so that goods timefall spoils can wait it out. */
  private shelter(): boolean {
    const { sim } = this;
    const s = sim.s;
    if (s.places.filter((p) => p.joined && !p.dc).length < 4 || s.structs.some((q) => q.state !== 'done')) return false;
    if (Math.max(...s.places.map((p) => (p.joined ? (p.stock.ceramics ?? 0) : 0))) < 40) return false;
    const busy = this.traffic();
    const l = s.lanes.filter((q) => !q.retired && (busy.get(q.id) ?? 0) >= 3 && !this.me.done.includes(`roof ${q.id}`)).sort((a, b) => busy.get(b.id)! - busy.get(a.id)!)[0];
    if (!l || !this.once(`roof ${l.id}`)) return false;
    const i = Math.floor(l.pts.length / 4) * 2;
    const at = { x: l.pts[i], y: l.pts[i + 1] };
    if (s.structs.some((q) => q.kind === 'shelter' && Math.hypot(q.x - at.x, q.y - at.y) < 60) || s.places.some((p) => Math.hypot(p.x - at.x, p.y - at.y) < 14) || buildAt(sim, 'shelter', at.x, at.y)) return false;
    this.say(`Marked a shelter on ${l.name}`, `${busy.get(l.id)} robots are on this lane now. Those with goods that spoil can wait out timefall here`, at);
    return true;
  }
  /** How many robots are on each lane. */
  private traffic() {
    const n = new Map<string, number>();
    for (const r of this.sim.s.robots) if (!r.at && r.legs[0]) n.set(r.legs[0].lane, (n.get(r.legs[0].lane) ?? 0) + 1);
    return n;
  }

  /** Each centre gets a crew of its own, sized by how many places it looks after. The rest work out of the cities. */
  private crews() {
    const { sim, me } = this;
    const s = sim.s;
    if (!s.groups.some((g) => g.id === me.group)) {
      const g = addGroup(sim, 'Main');
      g.cover = true;
      g.build = true;
      me.group = g.id;
    }
    for (const c of s.places) {
      if (!c.dc) continue;
      let q = s.groups.find((x) => x.home === c.id);
      if (!q) {
        q = addGroup(sim, c.name);
        Object.assign(q, { home: c.id, cover: true, build: false });
      }
      const have = s.robots.filter((r) => r.group === q.id).length;
      const spare = s.robots.find((r) => (!r.group || r.group === me.group) && !r.job && r.at);
      if (have < s.robots.length * 0.28 && spare) setGroup(sim, [spare.id], q.id);
    }
    const loose = s.robots.filter((r) => !r.group).map((r) => r.id);
    if (loose.length) setGroup(sim, loose, me.group);
  }

  /** Extends to the next place once the last one has joined and its building sites are done. */
  private reach(): boolean {
    const { sim, me } = this;
    const s = sim.s;
    // A site that BTs keep a crew from, or that nobody has finished in three days, does not hold everything else up.
    if (s.structs.some((q) => q.state !== 'done' && !q.halted && sim.min - q.born < 4320)) return false;
    // One at a time, or two while many robots have nothing to do.
    const open = s.places.filter((p) => me.linked.includes(p.id) && !p.joined).length;
    if (open > (s.robots.filter(isFree).length >= 6 ? 1 : 0)) return false;
    // Whoever makes something that nobody on the network does is worth a longer way.
    const lacking = flows(sim).filter((f) => f.used > 0 && !f.made).map((f) => f.good);
    const only = (p: Place) => lacking.filter((g) => makesOf(p, g) > 0);
    const far = (p: Place) => this.near(p).d * (only(p).length ? 0.6 : 1);
    const next = s.places.filter((p) => !me.linked.includes(p.id)).sort((a, b) => far(a) - far(b))[0];
    if (!next) return false;
    const why = only(next).length ? `Nobody on the network makes ${names(only(next).map((g) => GOODS[g].name.toLowerCase()))}, and it does` : 'It is the closest place still on its own';
    const from = this.near(next).p;
    const l = drawLane(sim, from, next);
    me.linked.push(next.id);
    if (!l) {
      this.say(`Found no way to ${next.name}`, 'The ground between here and there is too steep for any robot', next);
      return true;
    }
    powerLane(sim, l, 42);
    const n = s.structs.filter((q) => q.state !== 'done').length;
    this.say(`Led ${aKm(l.pts.length / 20)} lane to ${next.name}`, n ? `${why}. ${n} generator${n > 1 ? 's' : ''} beside the lane will keep robots charged` : why, next);
    return true;
  }

  private hub(q: Place): Place {
    const close = (c: Place) => Math.hypot(c.x - q.x, c.y - q.y) < 48;
    return q.dc || q.kind === 'city' ? q : (this.sim.s.places.find((c) => c.dc && close(c)) ?? this.sim.cities().find(close) ?? q);
  }
  /** Everything known gets a standing order with its hub, and hubs with each other. */
  private trade() {
    const { sim, me } = this;
    const s = sim.s;
    // Trains take what fits on them, and robots the rest.
    const pair = (a: Place, b: Place) => this.hub(a) === b || this.hub(b) === a || (this.hub(a) === a && this.hub(b) === b);
    for (const o of s.standing.filter((q) => me.orders.includes(q.id) && !pair(sim.place(q.a)!, sim.place(q.b)!))) removeStanding(sim, o.id);
    me.orders = me.orders.filter((id) => s.standing.some((q) => q.id === id));
    for (const c of s.places) {
      if (!c.dc || !this.once(`open ${c.id}`)) continue;
      const by = s.places.filter((q) => q !== c && this.hub(q) === c).map((q) => q.name);
      this.say(`${c.name} takes over ${by.join(' and ') || 'its corner'}`, 'Goods wait close to where they are used, so robots walk far less', c);
    }
    const feeds = new Map<Place, string[]>();
    const pairs: [Place, Place][] = [];
    const crewOf = (id: string) => s.groups.find((q) => q.home === id)?.id ?? me.group;
    for (const a of s.places)
      for (const b of s.places) {
        if (a.id >= b.id || !me.linked.includes(a.id) || !me.linked.includes(b.id) || !knows(sim, a.id) || !knows(sim, b.id) || !pair(a, b)) continue;
        // One of yours between the same two places does the same work.
        if (s.standing.some((q) => (q.a === a.id && q.b === b.id) || (q.a === b.id && q.b === a.id))) continue;
        const o = addStanding(sim, a.id, b.id, crewOf(a.dc ? a.id : b.id));
        if (typeof o === 'string') continue;
        me.orders.push(o.id);
        if (this.once(`trade ${a.id} ${b.id}`)) {
          const fresh = [a, b].find((q) => !q.joined);
          if (fresh) feeds.set(fresh, [...(feeds.get(fresh) ?? []), (fresh === a ? b : a).name]);
          else pairs.push([a, b]);
        }
      }
    for (const [p, by] of feeds) this.say(`${names(by)} now suppl${by.length > 1 ? 'y' : 'ies'} ${p.name}`, `${by.length > 1 ? 'Standing orders keep' : 'A standing order keeps'} bringing what it needs, and every delivery adds to its trust`, p);
    if (pairs.length === 1) this.say(`${pairs[0][0].name} and ${pairs[0][1].name} now trade`, 'A standing order hauls whatever the two need from each other', pairs[0][1]);
    else if (pairs.length) this.say(`Set up ${pairs.length} standing orders`, `${names([...new Set(pairs.flat().map((p) => p.name))])} now send each other what they need`, pairs[0][1]);
  }

  /** New places are supplied by hand first. */
  private supply() {
    const { sim, me } = this;
    const s = sim.s;
    for (const p of s.places) {
      if (!me.linked.includes(p.id) || p.joined || s.standing.some((q) => q.a === p.id || q.b === p.id)) continue;
      let sent = s.robots.filter((r) => r.job?.dst === p.id).length;
      const off: string[] = [];
      const load: Partial<Record<GoodId, number>> = {};
      let tries = 6;
      for (const r of s.robots) {
        if (sent >= 3 || !tries) break;
        if (!r.at || r.job || !sim.place(r.at)?.joined || r.battery < batteryCap(r) * 0.5) continue;
        for (const src of s.places) {
          if (!src.joined || !tries || !Number.isFinite(tripTime(sim, r, src.id, p.id, 1))) continue;
          const { items } = pack(sim, r, src.id, p.id, null);
          if (items.length && tries-- && planTrip(sim, r, src.id, p.id, items).ok && !sendHaul(sim, r.id, src.id, p.id, items)) {
            sent++;
            off.push(r.name);
            for (const i of items) load[i.good] = (load[i.good] ?? 0) + i.qty;
            break;
          }
        }
      }
      if (off.length) {
        const who = names(off);
        const what = (Object.entries(load) as [GoodId, number][]).sort((a, b) => b[1] - a[1]).map(([g, n]) => amount(n, g)).join(', ');
        this.say(`${who} set off for ${p.name}`, `They carry ${what}. Deliveries win its trust, and with enough of it the place joins`.replace('They carry', off.length > 1 ? 'They carry' : 'It carries'), p);
      }
    }
  }

  /** Adds whatever a centre says it is short of. */
  private extendCentres() {
    const { sim } = this;
    for (const c of sim.s.places)
      if (c.dc && !c.dc.works)
        for (const l of limits(sim, c).slice(0, 1)) if (!extend(sim, c, l.mod) && this.once(`more ${c.id} ${l.mod}`)) this.say(`Extending ${c.name}`, l.text, c);
  }

  /** Lays a way around every new MULE camp, once. */
  private goAround(): boolean {
    const { sim } = this;
    const risk = (l: { pts: number[]; step: number }) => {
      let n = 0;
      for (let i = 0; i < l.pts.length; i += 2) n += sim.muleAt(Math.floor(l.pts[i + 1]) * W + Math.floor(l.pts[i])) * l.step;
      return n;
    };
    const passes = (c: Camp, l: Lane) => {
      const r = campReach(c) + 2;
      for (let i = 0; i < l.pts.length; i += 2) if (Math.hypot(l.pts[i] - c.x, l.pts[i + 1] - c.y) < r) return true;
      return false;
    };
    for (const c of sim.s.wild.camps)
      for (const l of sim.s.lanes) {
        if (l.retired || !passes(c, l) || risk(l) <= 0.03 || !this.once(`camp ${c.id} ${Math.round(c.x)} ${l.name}`)) continue;
        // Another lane may already lead past them.
        const ends = sim.graph().stops.get(l.id)?.slice().sort((a, b) => a.i - b.i).map((a) => a.v) ?? [];
        const kit = { type: 'light' as const, spare: false, cover: false };
        const way = ends.length > 1 ? findPath(sim, kit, { at: ends[0] }, ends.at(-1)!, 1e6, 0.5) : null;
        if (way && way.mule < 0.03) continue;
        const m = l.pts.length;
        const n = drawLane(sim, { x: l.pts[0], y: l.pts[1] }, { x: l.pts[m - 2], y: l.pts[m - 1] });
        // A camp right beside a place cannot be walked around.
        if (n && risk(n) > risk(l) * 0.5) removeLane(sim, n.id);
        else if (n) this.say(`Led a lane around the MULEs on ${l.name}`, 'They take cargo from robots that pass their camp', c);
        return true;
      }
    return false;
  }

  /** Paves what is linked once ceramics pile up, one lane at a time and the busiest first. */
  private paveOne(): boolean {
    const { sim } = this;
    const s = sim.s;
    const kiln = s.places.find((p) => p.key === 'kiln')!;
    if (!kiln.joined || (kiln.stock.ceramics ?? 0) <= 60 || s.structs.some((q) => q.kind === 'road' && q.state !== 'done')) return false;
    const busy = this.traffic();
    const l = s.lanes.filter((q) => !q.retired).map((q) => ({ q, plan: planPave(sim, q, 0, q.pts.length / 2 - 1) })).filter((q) => q.plan.parts.length && busy.get(q.q.id)).sort((a, b) => (busy.get(b.q.id) ?? 0) - (busy.get(a.q.id) ?? 0) || a.plan.km - b.plan.km)[0];
    if (!l || pave(sim, l.q.id, 0, l.q.pts.length / 2 - 1)) return false;
    const i = Math.floor(l.q.pts.length / 4) * 2;
    this.say(`Paving ${l.plan.km.toFixed(1)} km of ${l.q.name}`, `${busy.get(l.q.id)! > 1 ? `${busy.get(l.q.id)} robots are` : 'A robot is'} on it right now, and a road makes every trip faster. ${kiln.name} has ceramics to spare`, { x: l.q.pts[i], y: l.q.pts[i + 1] });
    return true;
  }

  /** Track grows outward from home, each new base joining on at the closest one that already has it. */
  private track(): boolean {
    const { sim } = this;
    const s = sim.s;
    const base = [...sim.cities(), ...s.places.filter((p) => p.dc)];
    if (base.length < 2 || s.rails.some((r) => !isOpen(sim, r))) return false;
    const on = base.filter((b) => b.id === 'p0' || s.rails.some((r) => r.a === b.id || r.b === b.id));
    const pairs = base.filter((b) => !on.includes(b)).flatMap((b) => on.map((q) => ({ q, b, d: Math.hypot(q.x - b.x, q.y - b.y) }))).sort((q, r) => q.d - r.d);
    for (const { q, b } of pairs) {
      const key = `no track ${q.id} ${b.id}`;
      if (this.me.done.includes(key)) continue;
      const l = layRail(sim, q, b);
      if (typeof l === 'string') this.once(key);
      else this.say(`Laying ${(l.pts.length / 20).toFixed(1)} km of track from ${q.name} to ${b.name}`, 'A train carries as much as ten robots, and timefall does not touch its cargo', b);
      return true;
    }
    return false;
  }
  private trains(): boolean {
    const { sim } = this;
    const s = sim.s;
    for (const r of s.rails) {
      if (!isOpen(sim, r)) continue;
      const end = sim.place(r.b);
      if (this.once(`open ${r.id}`)) {
        const n = s.structs.length;
        powerRail(sim, r);
        const more = s.structs.length > n;
        if (!this.me.done.includes(`had ${r.id}`)) this.say(`The line from ${r.name} is open`, 'Generators beside the track keep trains at full speed', end);
        else if (more) this.say(`Adding generators beside the line from ${r.name}`, 'Trains crawl where the track has no power', end);
        else continue;
        return true;
      }
      if (s.trains.filter((t) => t.line === r.id).length < 2 && !buildTrain(sim, r.id, r.a)) {
        this.say(`Assembling a train for ${r.name}`, s.trains.filter((t) => t.line === r.id).length > 1 ? 'A second one keeps goods moving while the first is at the far end' : 'The track is open, and one train carries as much as ten robots', end);
        return true;
      }
    }
    return false;
  }

  private robots() {
    const { sim } = this;
    // Coursers are the fastest by far, but only where the ground lets them through.
    const mix = this.mix ?? (['light', 'heavy', 'heavy', 'wheeled', 'wheeled'] as RobotType[]);
    if (sim.s.robots.length >= sim.fleetCap() || sim.s.robots.filter(isFree).length > idleLimit(sim)) return;
    const t = mix[sim.s.robots.length % mix.length];
    for (const b of sim.cities()) {
      if (b.yard.length || (b.stock.parts ?? 0) <= 8) continue;
      const rolls = t !== 'wheeled' || !!this.mix || reaches(sim, t, b.id).n > 0;
      if (!assemble(sim, b.id, rolls ? t : 'heavy')) break;
    }
  }

  /** Marks a centre between two settlements that are close to each other and far from any city. */
  private centre(): boolean {
    const { sim, me } = this;
    if (sim.s.structs.some((q) => q.kind === 'dc')) return false;
    const far = sim.s.places.filter((q) => q.joined && q.kind === 'settlement' && !q.dc && !sim.s.places.some((c) => (c.kind === 'city' && Math.hypot(c.x - q.x, c.y - q.y) < 60) || (c.dc && Math.hypot(c.x - q.x, c.y - q.y) < 48)));
    for (const a of far)
      for (const b of far) {
        if (a.id >= b.id || Math.hypot(a.x - b.x, a.y - b.y) > 60) continue;
        const spots = sim.s.lanes
          .filter((l) => !l.retired)
          .flatMap((l) => l.pts.flatMap((x, i) => (i % 2 ? [] : [{ x, y: l.pts[i + 1], d: Math.max(Math.hypot(x - a.x, l.pts[i + 1] - a.y), Math.hypot(x - b.x, l.pts[i + 1] - b.y)) }])))
          .sort((p, q) => p.d - q.d);
        for (const q of spots.slice(0, 60)) {
          const c = placeCentre(sim, q.x, q.y, { docks: 6, bays: 6, benches: 1, store: 6 });
          if (typeof c === 'string') continue;
          me.linked.push(c.id);
          this.say(`Marked ${c.name} between ${a.name} and ${b.name}`, 'Both are far from any city. A distribution centre can keep goods close to them', c);
          return true;
        }
      }
    return false;
  }
  private near(q: Place) {
    let best = { p: this.sim.s.places[0], d: Infinity };
    for (const p of this.sim.s.places) {
      if (!this.me.linked.includes(p.id)) continue;
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < best.d) best = { p, d };
    }
    return best;
  }
}
