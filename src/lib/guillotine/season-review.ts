// The season review: once our team is chopped (or the season ends), look back
// over the whole year and ask whether we took the best route, then keep what
// holds up as a rule for next season.
//
// Everything here is pure. season-review-build.ts fetches; this grades.
//
// Three questions, each answered against the same yardstick so the numbers can
// be compared to each other:
//
//   1. What happened: every week's score against the chop line, the odds the
//      advisor gave, and the money left.
//   2. What the money bought: each player we won, what he added to the best
//      lineup we could have set, and what the market thinks of him now.
//   3. Was there a better route: (a) the advisor's card followed to the letter,
//      under each bidding rule, and (b) the best set of waiver buys anyone
//      could have made with the same budget and perfect hindsight.
//
// The yardstick is "points added at a position": for each week, our best
// possible lineup at that position with a set of pickups, minus the same
// without them. Our real lineup choices are not in it, so the bench guy we
// should have started does not make a pickup look better or worse than it was.
// The deltas are then laid on top of the real weekly score to ask whether a
// different route would have cleared that week's chop line.
//
// What this ignores, said once here and again on the page: a player we buy in
// a replay is not on the rival roster that really had him, so rival scores are
// as they were; roster spots are not counted (a replay never has to drop
// anyone); and an unrostered player's points are unknown, so they count as 0.

import { SHADOWS, type Auction, type ChopCall, type SavedCard, type WeekPoints } from "./learn";

export interface ReviewInput {
  myRosterId: number;
  teams: number;
  budget: number;
  /** Weeks with games played, in order. */
  weeks: WeekPoints[];
  /** Leg (week) -> roster chopped after that week's games. */
  chopped: Record<number, number>;
  auctions: Auction[];
  /** The advisor's cards as saved before each waiver run (card week W bids in leg W - 1). */
  cards: SavedCard[];
  /** The advisor's chop odds, by week. */
  calls: ChopCall[];
  positionOf: (playerId: string) => string | null;
  nameOf: (playerId: string) => string;
  /** The first week a claim plays for its buyer (dated by when it processed; see Auction.at). */
  playsFrom: (auction: Auction) => number;
  /** The week whose waiver run a saved card was drawn for. */
  runWeekOf: (card: SavedCard) => number;
}

/** Week kickoffs from Sleeper's season start (a Wednesday): week W opens Thursday 12:00 UTC, after the overnight waiver run. */
export function weekClock(seasonStartDate: string) {
  const start = Date.parse(`${seasonStartDate}T00:00:00Z`);
  const opens = (w: number) => start + ((w - 1) * 7 + 1) * 86_400_000 + 12 * 3_600_000;
  return {
    opens,
    /** The first week that opens after this moment. */
    weekAfter: (ms: number) => {
      let w = 1;
      while (opens(w) <= ms && w < 30) w++;
      return w;
    },
  };
}

/* --------------------------------------------------------- yardstick ---- */

/** Points any player scored in a week, wherever he was rostered; 0 when nobody had him. */
export function pointsIn(week: WeekPoints | undefined, playerId: string): number {
  if (!week) return 0;
  for (const r of Object.values(week.rosters)) {
    if (playerId in r.players) return r.players[playerId] ?? 0;
  }
  return 0;
}

/**
 * Our best points at each position one week, from a pool of players. Slots per
 * position are how many of that position we actually started that week, so a
 * flex counts under whoever filled it.
 */
function bestAtPositions(pool: Map<string, number[]>, slots: Map<string, number>): number {
  let total = 0;
  for (const [pos, k] of slots) {
    const pts = [...(pool.get(pos) ?? [])].sort((a, b) => b - a);
    for (let i = 0; i < Math.min(k, pts.length); i++) total += pts[i];
  }
  return total;
}

export interface Pickup {
  /** First week he plays for us. */
  from: number;
  playerId: string;
  /** Our real buys only count while he was actually on our roster. */
  real?: boolean;
}

/**
 * Points a set of pickups added to our lineup in one week. The baseline is our
 * roster that week without any of our own real buys, so a real buy and a
 * replayed buy are measured from the same floor.
 */
export function addedInWeek(
  week: WeekPoints,
  myRosterId: number,
  pickups: Pickup[],
  realBuyIds: Set<string>,
  positionOf: (id: string) => string | null,
): number {
  const mine = week.rosters[myRosterId];
  if (!mine) return 0;
  const slots = new Map<string, number>();
  for (const id of mine.starters) {
    const pos = positionOf(id);
    if (pos) slots.set(pos, (slots.get(pos) ?? 0) + 1);
  }
  const base = new Map<string, number[]>();
  const push = (m: Map<string, number[]>, pos: string, pts: number) => m.set(pos, [...(m.get(pos) ?? []), pts]);
  for (const [id, pts] of Object.entries(mine.players)) {
    if (realBuyIds.has(id)) continue;
    const pos = positionOf(id);
    if (pos) push(base, pos, pts ?? 0);
  }
  const withSet = new Map([...base].map(([k, v]) => [k, [...v]]));
  const seen = new Set<string>();
  for (const p of pickups) {
    if (week.week < p.from || seen.has(p.playerId)) continue;
    if (p.real && !(p.playerId in mine.players)) continue;
    const pos = positionOf(p.playerId);
    if (!pos) continue;
    seen.add(p.playerId);
    push(withSet, pos, pointsIn(week, p.playerId));
  }
  return round1(bestAtPositions(withSet, slots) - bestAtPositions(base, slots));
}

/* ---------------------------------------------------------- timeline ---- */

export function chopWeekOf(chopped: Record<number, number>, rosterId: number): number | null {
  for (const [leg, id] of Object.entries(chopped)) if (id === rosterId) return Number(leg);
  return null;
}

export interface TimelineWeek {
  week: number;
  points: number;
  /** Lowest score among the other teams alive that week. */
  lowestOther: number;
  /** Our points minus the lowest other: negative means we were the lowest. */
  margin: number;
  /** 1 = lowest score alive. */
  fromBottom: number;
  alive: number;
  /** The advisor's chop odds for us that week, where a card was saved. */
  chopOdds: number | null;
  faabLeft: number;
  chopped: boolean;
}

export function timeline(input: ReviewInput, throughWeek: number): TimelineWeek[] {
  const out: TimelineWeek[] = [];
  const out_ = new Set<number>();
  const ourWins = input.auctions.filter((a) => a.winner === input.myRosterId);
  for (const w of input.weeks) {
    if (w.week > throughWeek) break;
    const alive = Object.keys(w.rosters).map(Number).filter((id) => !out_.has(id));
    const mine = w.rosters[input.myRosterId];
    if (mine && alive.includes(input.myRosterId)) {
      const others = alive.filter((id) => id !== input.myRosterId).map((id) => w.rosters[id].points ?? 0);
      const lowestOther = others.length ? Math.min(...others) : 0;
      const call = input.calls.find((c) => c.week === w.week);
      const spent = ourWins.filter((a) => input.playsFrom(a) <= w.week).reduce((s, a) => s + a.price, 0);
      out.push({
        week: w.week,
        points: round1(mine.points ?? 0),
        lowestOther: round1(lowestOther),
        margin: round1((mine.points ?? 0) - lowestOther),
        fromBottom: 1 + others.filter((p) => p < (mine.points ?? 0)).length,
        alive: alive.length,
        chopOdds: call?.field.find((f) => f.rosterId === input.myRosterId)?.chopProbability ?? null,
        faabLeft: Math.max(0, input.budget - spent),
        chopped: input.chopped[w.week] === input.myRosterId,
      });
    }
    const gone = input.chopped[w.week];
    if (gone != null) out_.add(gone);
  }
  return out;
}

/* -------------------------------------------------------------- buys ---- */

export interface GradedBuy {
  /** First week he played for us. */
  week: number;
  playerId: string;
  name: string;
  position: string | null;
  paid: number;
  /** What would still have won: runner-up + 1, or $1 alone. */
  neededToWin: number;
  bidders: number;
  /** Points he added to our best lineup, from his first week to the end of our season. */
  added: number;
  perDollar: number | null;
}

export function gradeBuys(input: ReviewInput, throughWeek: number): GradedBuy[] {
  const wins = input.auctions.filter((a) => a.winner === input.myRosterId);
  const realIds = new Set(wins.map((a) => a.playerId));
  const weeks = input.weeks.filter((w) => w.week <= throughWeek);
  return wins
    .map((a) => {
      const added = weeks.reduce(
        (s, w) => s + addedInWeek(w, input.myRosterId, [{ from: input.playsFrom(a), playerId: a.playerId, real: true }], realIds, input.positionOf),
        0,
      );
      return {
        week: input.playsFrom(a),
        playerId: a.playerId,
        name: input.nameOf(a.playerId),
        position: input.positionOf(a.playerId),
        paid: a.price,
        neededToWin: a.runnerUp === null ? 1 : a.runnerUp + 1,
        bidders: a.bids.length,
        added: round1(added),
        perDollar: a.price > 0 ? round2(added / a.price) : null,
      };
    })
    .sort((a, b) => b.paid - a.paid);
}

/* ------------------------------------------------------- route replay ---- */

export interface RouteWeek {
  week: number;
  /** Points the route's pickups added that week, against the real buys' points added. */
  added: number;
  realAdded: number;
  /** The real score with the real buys' points swapped for the route's. */
  points: number;
  lowestOther: number;
  survives: boolean;
}

export interface Route {
  id: string;
  label: string;
  spent: number;
  /** `week`: first week the buy plays. */
  buys: { week: number; playerId: string; name: string; cost: number }[];
  weeks: RouteWeek[];
  /** Total points added over the weeks compared. */
  added: number;
  realAdded: number;
  /** First week this route would have been chopped, or null if it survives every week compared. */
  choppedWeek: number | null;
}

function routeWeeks(input: ReviewInput, tl: TimelineWeek[], pickups: Pickup[], fromWeek: number): RouteWeek[] {
  const realBuys = input.auctions.filter((a) => a.winner === input.myRosterId);
  const realIds = new Set(realBuys.map((a) => a.playerId));
  const realPickups: Pickup[] = realBuys.map((a) => ({ from: input.playsFrom(a), playerId: a.playerId, real: true }));
  const out: RouteWeek[] = [];
  for (const t of tl) {
    if (t.week < fromWeek) continue;
    const w = input.weeks.find((x) => x.week === t.week)!;
    const added = addedInWeek(w, input.myRosterId, pickups, realIds, input.positionOf);
    const realAdded = addedInWeek(w, input.myRosterId, realPickups, realIds, input.positionOf);
    const points = round1(t.points - realAdded + added);
    out.push({ week: t.week, added, realAdded, points, lowestOther: t.lowestOther, survives: points > t.lowestOther });
  }
  return out;
}

function summarizeRoute(id: string, label: string, buys: Route["buys"], weeks: RouteWeek[]): Route {
  return {
    id,
    label,
    spent: buys.reduce((s, b) => s + b.cost, 0),
    buys,
    weeks,
    added: round1(weeks.reduce((s, w) => s + w.added, 0)),
    realAdded: round1(weeks.reduce((s, w) => s + w.realAdded, 0)),
    choppedWeek: weeks.find((w) => !w.survives)?.week ?? null,
  };
}

/**
 * The advisor's cards followed exactly under one bidding rule. Legs before the
 * first saved card keep our real buys (there is no card to replay there); from
 * the first card on, the card's claims replace ours. A claim wins when its bid
 * beats every other manager's bid in that run (ties go against us), one claim
 * per chain, never past the money the route would have had left.
 */
export function cardRoute(input: ReviewInput, tl: TimelineWeek[], rule: (typeof SHADOWS)[number]): Route | null {
  const cards = [...input.cards].sort((a, b) => input.runWeekOf(a) - input.runWeekOf(b));
  if (!cards.length) return null;
  const firstWeek = input.runWeekOf(cards[0]);
  const keep: Pickup[] = input.auctions
    .filter((a) => a.winner === input.myRosterId && input.playsFrom(a) < firstWeek)
    .map((a) => ({ from: input.playsFrom(a), playerId: a.playerId, real: true }));
  const buys: Route["buys"] = [];
  let wallet = cards[0].faab ?? input.budget;
  const taken = new Set<string>();
  for (const card of cards) {
    const week = input.runWeekOf(card);
    for (const chain of card.chains) {
      for (const t of chain.targets) {
        if (taken.has(t.playerId)) continue;
        const amount = rule.bid(t);
        if (amount > wallet) continue;
        const auction = input.auctions.find((a) => input.playsFrom(a) === week && a.playerId === t.playerId);
        const best = Math.max(0, ...(auction?.bids.filter((b) => b.rosterId !== input.myRosterId).map((b) => b.amount) ?? []));
        if (auction && amount <= best) continue;
        taken.add(t.playerId);
        wallet -= amount;
        buys.push({ week, playerId: t.playerId, name: t.name, cost: amount });
        break;
      }
    }
  }
  const pickups = [...keep, ...buys.map((b) => ({ from: b.week, playerId: b.playerId }))];
  return summarizeRoute(rule.id, rule.label, buys, routeWeeks(input, tl, pickups, firstWeek));
}

/**
 * The best waiver buys anyone could have made with perfect hindsight and the
 * whole budget: every player who went through a waiver run before our last
 * week, priced at one dollar over the best rival bid, chosen to add the most
 * points through our last week, with no more claims than we really made. A
 * knapsack on each player alone, so two buys
 * at one position can count the same slot; the route's weekly points below are
 * then measured together, which takes that back out.
 */
export function hindsightRoute(input: ReviewInput, tl: TimelineWeek[], throughWeek: number): Route {
  const realIds = new Set(input.auctions.filter((a) => a.winner === input.myRosterId).map((a) => a.playerId));
  const weeks = input.weeks.filter((w) => w.week <= throughWeek);
  const byPlayer = new Map<string, { from: number; playerId: string; cost: number; value: number }>();
  for (const a of input.auctions) {
    const from = input.playsFrom(a);
    if (from > throughWeek) continue;
    const best = Math.max(0, ...a.bids.filter((b) => b.rosterId !== input.myRosterId).map((b) => b.amount));
    const cost = best + 1;
    const value = weeks.reduce(
      (s, w) => s + addedInWeek(w, input.myRosterId, [{ from, playerId: a.playerId }], realIds, input.positionOf),
      0,
    );
    if (value <= 0 || cost > input.budget) continue;
    const prev = byPlayer.get(a.playerId);
    if (!prev || value / cost > prev.value / prev.cost) byPlayer.set(a.playerId, { from, playerId: a.playerId, cost, value });
  }
  const items = [...byPlayer.values()];
  // 0/1 knapsack over whole dollars and a claim count: no more claims than we
  // really made, since every claim needs a roster spot and a drop.
  const B = Math.floor(input.budget);
  const K = Math.max(1, input.auctions.filter((a) => a.winner === input.myRosterId).length);
  const W = B + 1;
  const dp = new Float64Array((K + 1) * W);
  const pick: Uint8Array[] = items.map(() => new Uint8Array((K + 1) * W));
  items.forEach((it, i) => {
    for (let k = K; k >= 1; k--) {
      for (let b = B; b >= it.cost; b--) {
        const v = dp[(k - 1) * W + b - it.cost] + it.value;
        if (v > dp[k * W + b]) {
          dp[k * W + b] = v;
          pick[i][k * W + b] = 1;
        }
      }
    }
  });
  const chosen: typeof items = [];
  let b = B;
  let k = K;
  for (let i = items.length - 1; i >= 0 && k > 0; i--) {
    if (pick[i][k * W + b]) {
      chosen.push(items[i]);
      b -= items[i].cost;
      k--;
    }
  }
  chosen.sort((x, y) => x.from - y.from || y.value - x.value);
  const buys = chosen.map((c) => ({ week: c.from, playerId: c.playerId, name: input.nameOf(c.playerId), cost: c.cost }));
  const firstWeek = tl[0]?.week ?? 1;
  return summarizeRoute("hindsight", "Best buys with perfect hindsight", buys, routeWeeks(input, tl, buys.map((x) => ({ from: x.week, playerId: x.playerId })), firstWeek));
}

/**
 * The money we still had when we were chopped: the best single player who went
 * through the run before that week, at a price we could pay, and whether he
 * alone would have covered the gap.
 */
export function lastMoney(input: ReviewInput, tl: TimelineWeek[]): {
  faab: number;
  short: number;
  best: { playerId: string; name: string; cost: number; added: number } | null;
  wouldHaveSaved: boolean;
} | null {
  const last = tl.find((t) => t.chopped);
  if (!last) return null;
  const w = input.weeks.find((x) => x.week === last.week)!;
  const realIds = new Set(input.auctions.filter((a) => a.winner === input.myRosterId).map((a) => a.playerId));
  let best: { playerId: string; name: string; cost: number; added: number } | null = null;
  for (const a of input.auctions) {
    if (input.playsFrom(a) !== last.week || a.winner === input.myRosterId) continue;
    const cost = Math.max(0, ...a.bids.filter((b) => b.rosterId !== input.myRosterId).map((b) => b.amount)) + 1;
    if (cost > last.faabLeft) continue;
    const added = addedInWeek(w, input.myRosterId, [{ from: last.week, playerId: a.playerId }], realIds, input.positionOf);
    if (!best || added > best.added) best = { playerId: a.playerId, name: input.nameOf(a.playerId), cost, added };
  }
  const short = round1(last.lowestOther - last.points);
  return { faab: last.faabLeft, short, best, wouldHaveSaved: !!best && best.added > short };
}

/* ----------------------------------------------------------- lessons ---- */

/**
 * A lesson changes next season's advisor only when it held in both halves of
 * the weeks it can be measured on and the difference is big enough to matter.
 * One season is one season: anything weaker is a note on the page, nothing
 * more.
 */
export const RULE_MIN_GAIN = { points: 10, share: 0.1 } as const;

export interface AppliedRule {
  id: "bid-rule";
  /** A SHADOWS id: how hard the card bids next season. */
  value: (typeof SHADOWS)[number]["id"];
  why: string;
}

export interface RuleCheck {
  id: string;
  label: string;
  firstHalf: number;
  secondHalf: number;
  liveFirstHalf: number;
  liveSecondHalf: number;
  spent: number;
  passes: boolean;
}

export function checkBidRules(routes: Route[]): { checks: RuleCheck[]; applied: AppliedRule | null } {
  const live = routes.find((r) => r.id === "live");
  if (!live || live.weeks.length < 2) return { checks: [], applied: null };
  const mid = Math.ceil(live.weeks.length / 2);
  const half = (r: Route, first: boolean) => round1((first ? r.weeks.slice(0, mid) : r.weeks.slice(mid)).reduce((s, w) => s + w.added, 0));
  const checks = routes
    .filter((r) => SHADOWS.some((s) => s.id === r.id))
    .map((r) => {
      const a = half(r, true);
      const b = half(r, false);
      const la = half(live, true);
      const lb = half(live, false);
      const gain = r.added - live.added;
      const passes =
        r.id !== "live" && a > la && b > lb && gain >= Math.max(RULE_MIN_GAIN.points, Math.abs(live.added) * RULE_MIN_GAIN.share);
      return { id: r.id, label: r.label, firstHalf: a, secondHalf: b, liveFirstHalf: la, liveSecondHalf: lb, spent: r.spent, passes };
    });
  const winner = checks.filter((c) => c.passes).sort((x, y) => y.firstHalf + y.secondHalf - (x.firstHalf + x.secondHalf))[0];
  if (!winner) return { checks, applied: null };
  const w = routes.find((r) => r.id === winner.id)!;
  return {
    checks,
    applied: {
      id: "bid-rule",
      value: winner.id as AppliedRule["value"],
      why: `"${winner.label}" added ${w.added} points against ${live.added} for the card as sent, and beat it in both halves of the weeks with a saved card (${winner.firstHalf} vs ${winner.liveFirstHalf}, ${winner.secondHalf} vs ${winner.liveSecondHalf}).`,
    },
  };
}

/* ------------------------------------------------------------ review ---- */

export interface SeasonReview {
  myRosterId: number;
  teams: number;
  budget: number;
  /** The week we were chopped, or null if we were never chopped. */
  choppedWeek: number | null;
  /** Finish, 1 = won the league. */
  place: number;
  lastWeek: number;
  timeline: TimelineWeek[];
  buys: GradedBuy[];
  spent: number;
  overpaid: number;
  cardRoutes: Route[];
  hindsight: Route;
  lastMoney: ReturnType<typeof lastMoney>;
  closeCalls: number;
  rules: RuleCheck[];
  applied: AppliedRule | null;
  notes: string[];
}

export function buildSeasonReview(input: ReviewInput): SeasonReview {
  const choppedWeek = chopWeekOf(input.chopped, input.myRosterId);
  const lastWeek = choppedWeek ?? Math.max(0, ...input.weeks.map((w) => w.week));
  const tl = timeline(input, lastWeek);
  const buys = gradeBuys(input, lastWeek);
  const cardRoutes = SHADOWS.map((s) => cardRoute(input, tl, s)).filter((r): r is Route => r !== null);
  const hindsight = hindsightRoute(input, tl, lastWeek);
  const money = lastMoney(input, tl);
  const { checks, applied } = checkBidRules(cardRoutes);
  const choppedBefore = Object.entries(input.chopped).filter(([leg]) => choppedWeek === null || Number(leg) < choppedWeek).length;
  const place = choppedWeek === null ? Math.max(1, input.teams - choppedBefore) : input.teams - choppedBefore;
  const review: SeasonReview = {
    myRosterId: input.myRosterId,
    teams: input.teams,
    budget: input.budget,
    choppedWeek,
    place,
    lastWeek,
    timeline: tl,
    buys,
    spent: buys.reduce((s, b) => s + b.paid, 0),
    overpaid: buys.reduce((s, b) => s + Math.max(0, b.paid - b.neededToWin), 0),
    cardRoutes,
    hindsight,
    lastMoney: money,
    closeCalls: tl.filter((t) => !t.chopped && t.margin >= 0 && t.margin < 10).length,
    rules: checks,
    applied,
    notes: [],
  };
  review.notes = notesFor(review, input);
  return review;
}

/** Plain sentences for the "for next year" section. Only where the record says something. */
export function notesFor(r: SeasonReview, input: ReviewInput): string[] {
  const out: string[] = [];
  const realAdded = r.hindsight.realAdded;
  if (r.hindsight.buys.length) {
    out.push(
      `With perfect hindsight, ${money(r.hindsight.spent)} on ${r.hindsight.buys.length} waiver buys would have added about ${r.hindsight.added} points through week ${r.lastWeek}, against about ${realAdded} from the ${money(r.spent)} we spent on ${r.buys.length}. Hindsight is a ceiling, not a target: it is how much room there was.`,
    );
  }
  const half = Math.ceil(r.lastWeek / 2);
  const spentEarly = r.buys.filter((b) => b.week < half).reduce((s, b) => s + b.paid, 0);
  const hindEarly = r.hindsight.buys.filter((b) => b.week < half).reduce((s, b) => s + b.cost, 0);
  if (r.spent > 0 && r.hindsight.spent > 0) {
    const ours = Math.round((spentEarly / r.spent) * 100);
    const best = Math.round((hindEarly / r.hindsight.spent) * 100);
    if (Math.abs(ours - best) >= 15) {
      out.push(
        `Timing: we spent ${ours}% of our money before week ${half}; the hindsight route spent ${best}%. ${best > ours ? "The best buys came early this year." : "The best buys came late this year, so money held back was worth more."} One season, so this stays a note.`,
      );
    }
  }
  if (r.overpaid > 0) {
    out.push(`We paid ${money(r.overpaid)} more than it took to win (runner-up plus $1, or $1 when nobody else bid). Only hindsight knows the runner-up, but that money was the margin late in the year.`);
  }
  const odds = r.timeline.filter((t) => t.chopOdds !== null);
  const chopWeek = r.timeline.find((t) => t.chopped);
  if (chopWeek && chopWeek.chopOdds !== null) {
    out.push(`The advisor gave us a ${Math.round(chopWeek.chopOdds * 100)}% chop chance the week it happened (an average team that week carried ${Math.round(100 / chopWeek.alive)}%).`);
  } else if (odds.length === 0) {
    out.push("No chop odds were saved this season before week 8, so the odds can only be graded from then on.");
  }
  if (r.closeCalls > 0) out.push(`We survived ${r.closeCalls} week${r.closeCalls === 1 ? "" : "s"} by under 10 points.`);
  const live = r.cardRoutes.find((c) => c.id === "live");
  if (live) {
    const firstCard = Math.min(...input.cards.map((c) => input.runWeekOf(c)));
    out.push(
      live.choppedWeek === null
        ? `Following every card exactly from week ${firstCard} would have survived every week through ${r.lastWeek}, by our measure.`
        : `Following every card exactly from week ${firstCard} would still have been chopped in week ${live.choppedWeek}.`,
    );
  }
  if (r.applied) out.push(`Applied for next season: ${r.applied.why}`);
  else if (r.rules.length) out.push("No bidding rule beat the card as sent in both halves of the season by enough to change it, so next season's card bids the same way.");
  return out;
}

const money = (n: number) => `$${Math.round(n)}`;
const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;
