// Learner slices for the three Props sections that had none (Jack,
// 2026-10-26): NFL Anytime TD, NBA lottos and NBA King of the Court. Same
// engine as the other sections (lib/learning/engine.ts): every slice is
// tracked from the day a review first sees it, on later games only, and goes
// live only when it clears its gate. Pure.
//
// What a bet is in each:
// - Anytime TD: one unit on a player's anytime TD at DraftKings' price when our
//   chance beats its break-even (by slice). The unit of evidence is the game.
// - Lottos: one unit on a long-shot "N+" rung (+250 to +2000) where our chance
//   times the payout beats 1 (by slice), and the nightly 3-leg ticket. The
//   unit is the game (rungs) or the night (tickets).
// - King of the Court: the crown itself has no price (the pool is shared and
//   its backers unknown), so the learner tracks the prop we would tag: the
//   player's biggest model edge priced -200 or longer, at DK's price, by how
//   likely we made him to lead the slate. The unit is the night.
//
//   attdCandidates([{ slug, week, at, rows, result }]) -> [{ id: "attd:value", bets: [...] }, ...]

import type { Bet, Candidate, Entry, ViewStatus } from "@/lib/learning/engine";
import { implied, nbaWeek, payout } from "@/lib/props/parse";
import type { AttdGraded } from "./nfl/anytime";
import { STAKE, type Rung, type Ticket } from "./nba/lotto";
import type { OurStoredProps } from "./nba/store";
import type { KotcNight } from "./nba/kotc-store";
import { bestTag, gradeTag } from "./nba/kotc-tag";

export const SECTIONS = {
  nflAttd: "nfl-attd-ours",
  nbaLotto: "nba-lotto-ours",
  nbaKotc: "nba-kotc-ours",
} as const;

const r3 = (x: number) => Math.round(x * 1000) / 1000;

// ------------------------------------------------------------- Anytime TD

type AttdKeep = (ours: number, price: number) => boolean;

export const ATTD_SLICES: [string, string, AttdKeep][] = [
  ["attd:value", "Our chance above DK's break-even", (o, p) => o > implied(p)],
  ["attd:edge5", "Above DK's break-even by 5+ points (the tab's edge rule)", (o, p) => o >= implied(p) + 0.05],
  ["attd:edge10", "Above DK's break-even by 10+ points", (o, p) => o >= implied(p) + 0.1],
  ["attd:short", "Priced shorter than +150, ours above it", (o, p) => p < 150 && o > implied(p)],
  ["attd:long", "Priced +150 or longer, ours above it", (o, p) => p >= 150 && o > implied(p)],
];

/**
 * Venom as a source, judged like PEM: our value bets he also picks, and the
 * ones he doesn't, each against every value bet. If agreeing wins, it goes
 * live the way PEM's cuts do; if skipping his disagreements wins, so does that.
 * Only weeks with his board uploaded count.
 */
export const VENOM_SLICES: [string, string, boolean][] = [
  ["attd:venom", "Our value bets Venom also picks (his top 5)", true],
  ["attd:novenom", "Our value bets Venom doesn't pick", false],
];

/**
 * One Anytime TD play as every slice sees it: our chance, DK's price, and
 * whether Venom picks him (undefined: no Venom board that week, so the Venom
 * slices hold nothing, in the learner and in staking alike).
 */
export interface AttdPlay {
  ours: number;
  price: number;
  venom?: boolean;
}

/** Every Anytime TD slice's membership test, by id: the learner's candidates and staking both read this. */
export const ATTD_MEMBERS: Map<string, (x: AttdPlay) => boolean> = new Map([
  ...ATTD_SLICES.map(([id, , keep]): [string, (x: AttdPlay) => boolean] => [id, (x) => keep(x.ours, x.price)]),
  ...VENOM_SLICES.map(([id, , agrees]): [string, (x: AttdPlay) => boolean] => [id, (x) => x.venom !== undefined && x.ours > implied(x.price) && x.venom === agrees]),
]);

/**
 * Is a play in slice `id`? Code slices by their test; the learner's own
 * combinations (engine.ts expand: `gen:a&b`, the bets a shares with b) when
 * it is in both. Unknown ids hold nothing. Pure.
 */
export function inSlice<T>(members: Map<string, (x: T) => boolean>, id: string, x: T): boolean {
  if (id.startsWith("gen:")) {
    const parts = id.slice(4).split("&");
    return parts.length >= 2 && parts.every((p) => !p.startsWith("gen:") && inSlice(members, p, x));
  }
  return members.get(id)?.(x) ?? false;
}

/** Graded Anytime TD boards (with kickoff) into the engine's candidates. Players who didn't play are void and left out. */
export function attdCandidates(games: (AttdGraded & { at: string })[], venom?: Map<number, Set<string>>): Candidate[] {
  const ids = [...ATTD_SLICES.map(([id, label]) => [id, label]), ...(venom ? VENOM_SLICES.map(([id, label]) => [id, label]) : [])];
  return ids.map(([id, label]) => ({
    id,
    label,
    ...(id === "attd:value" ? {} : { parent: "attd:value" }),
    bets: games.flatMap((g) => {
      const picks = venom?.get(g.week);
      return g.rows.flatMap((r): Bet[] => {
        const t = g.result[r.key];
        if (r.dk === undefined || t === null || t === undefined) return [];
        if (!inSlice(ATTD_MEMBERS, id, { ours: r.anytime, price: r.dk, ...(picks ? { venom: picks.has(r.key) } : {}) })) return [];
        return [{ game: g.slug, key: `${g.slug}|${r.key}`, week: g.week, at: g.at, net: r3(t > 0 ? payout(r.dk) : -1), p: r.anytime, price: r.dk }];
      });
    }),
  }));
}

// ----------------------------------------------------------------- Lottos

type RungKeep = (r: Rung) => boolean;

/**
 * Cut to one (Jack, 2026-11-13, "it's just not working out"): every raw-value
 * rung slice lost (lotto:value -1,164u on 4,257 rungs, -27%), the checked ones
 * without the cap lost 17-22%, and only market-checked +700-capped rungs ran near
 * even (-3.1u on 136). The retired slices' records stay in Redis.
 */
export const LOTTO_SLICES: [string, string, RungKeep][] = [
  ["lotto:checked-cap", "Market-checked value, best rung +700 or shorter", (r) => r.checkedEv > 0 && r.bestCheckedCapped === true],
];
/** Kept for the record; nothing reads them. */
export const RETIRED_LOTTO_SLICES: [string, string, RungKeep][] = [
  ["lotto:value", "Every long rung with value at our chance", (r) => r.ev > 0],
  ["lotto:value10", "Value 0.10+ (10 cents a dollar at our number)", (r) => r.ev >= 0.1],
  ["lotto:short", "Priced +250 to +399", (r) => r.ev > 0 && r.over < 400],
  ["lotto:mid", "Priced +400 to +699", (r) => r.ev > 0 && r.over >= 400 && r.over < 700],
  ["lotto:long", "Priced +700 or longer", (r) => r.ev > 0 && r.over >= 700],
  ["lotto:pts", "Points rungs", (r) => r.ev > 0 && r.stat === "pts"],
  ["lotto:reb", "Rebounds rungs", (r) => r.ev > 0 && r.stat === "reb"],
  ["lotto:ast", "Assists rungs", (r) => r.ev > 0 && r.stat === "ast"],
  ["lotto:threes", "Threes rungs", (r) => r.ev > 0 && r.stat === "threes"],
  // Market-checked (lotto.ts LOTTO_CHECK, 2026-11-04): our raw chance blended with DK's de-vigged ladder,
  // the best rung per player-stat-night only, so one read never counts three times. Not refinements of
  // lotto:value (a different chance), so they stand on their own.
  ["lotto:checked", "Market-checked value, best rung per player per stat", (r) => r.checkedEv > 0 && r.bestOfLadder === true],
  ["lotto:checked-noreb", "Market-checked value, best rung, no rebounds", (r) => r.checkedEv > 0 && r.bestOfLadder === true && r.stat !== "reb"],
  // The +700 cap (lotto.ts CAP, 2026-11-05): best rung per player-stat-night among rungs +700 or shorter.
  ["lotto:ours-cap", "Value at our chance, best rung +700 or shorter", (r) => r.ev > 0 && r.bestOursCapped === true],
];

/** Graded rungs (with kickoff) and nightly tickets into candidates. Season sets the week numbers. */
/** Alt-line value slices (Jack, 2026-11-13), from altRungsOf: 1u singles, tracked until one wins the section's slot. */
export const ALT_SLICES: [string, string, (r: Rung) => boolean][] = [
  ["alt:best", "Alt line up to our number: best market-checked rung, +100 to +700", () => true],
  ["alt:short", "Alt line up to our number, priced +100 to +249", (r) => r.over < 250],
];

export function lottoCandidates(rungs: Rung[], tickets: Ticket[], season: number, alt: Rung[] = []): Candidate[] {
  const graded = rungs.filter((r) => r.hit === true || r.hit === false);
  const rungSlices = LOTTO_SLICES.map(([id, label]): Candidate => ({
    id,
    label,
    // lotto:checked-cap stands alone since the cut (its old parent lotto:checked is retired).
    bets: graded.filter((r) => inSlice(LOTTO_MEMBERS, id, r)).map((r) => ({ game: r.game, key: `${r.game}|${r.id}|${r.line}`, week: nbaWeek(new Date(r.at), season), at: r.at, net: r3(r.hit ? payout(r.over) : -1), p: r.ours, price: r.over })),
  }));
  // The ticket at its real stake: one per night, so it needs the long gate's patience.
  const ticket: Candidate = {
    id: "lotto:ticket-checked",
    label: `The nightly 3-leg ticket, market-checked legs +700 or shorter (${STAKE}u)`,
    bets: tickets
      .filter((t) => t.outcome !== null)
      .map((t) => {
        const at = graded.find((r) => r.date === t.date)?.at ?? `${t.date}T23:00:00.000Z`;
        return { game: `ticket:${t.date}`, week: nbaWeek(new Date(at), season), at, net: r3(t.outcome === "W" ? STAKE * payout(t.price) : -STAKE) };
      }),
  };
  const altGraded = alt.filter((r) => r.bestAlt && (r.hit === true || r.hit === false));
  const altSlices = ALT_SLICES.map(([id, label, keep]): Candidate => ({
    id,
    label,
    bets: altGraded.filter(keep).map((r) => ({ game: r.game, key: `${r.game}|${r.id}|${r.line}`, week: nbaWeek(new Date(r.at), season), at: r.at, net: r3(r.hit ? payout(r.over) : -1), p: r.checked, price: r.over })),
  }));
  return [...rungSlices, ticket, ...altSlices];
}

// ------------------------------------------------------- King of the Court

export { KOTC_QUALIFIES } from "./nba/kotc-tag";

/**
 * The prop we would tag for a player on a night (kotc-tag.ts bestTag: his best
 * side at -200 or longer, edge or not, since a tag only counts with a bet on
 * him; was edge-only until 2026-10-27), graded from the board's result (null
 * when no prop qualifies, the game isn't graded yet, or he didn't play).
 */
export function taggedProp(boards: OurStoredProps[], name: string): { id: string; net: number; p: number; price: number } | null {
  const t = bestTag(boards, name);
  const g = t ? gradeTag(t) : null;
  return t && g ? { id: g.id, net: g.net, p: t.ours, price: t.price } : null;
}

const KOTC_SLICES: [string, string, number][] = [
  ["kotc:top10", "Tag the prop of anyone in our top 10", 10],
  ["kotc:top5", "Our top 5", 5],
  ["kotc:top3", "Our top 3", 3],
  ["kotc:fav", "Our favorite only", 1],
];

/** Graded nights into candidates: each night's tagged props for our top N, at DK's prices. */
export function kotcCandidates(nights: KotcNight[], boards: OurStoredProps[], season: number): Candidate[] {
  const graded = nights.filter((n) => n.result);
  return KOTC_SLICES.map(([id, label, top]) => ({
    id,
    label,
    ...(id === "kotc:top10" ? {} : { parent: "kotc:top10" }),
    bets: graded.flatMap((n) => {
      const mine = boards.filter((b) => n.games.some((g) => g.id === b.espnId));
      return n.board.rows.slice(0, top).flatMap((row): Bet[] => {
        const t = taggedProp(mine, row.name);
        return t ? [{ game: n.date, week: nbaWeek(new Date(n.firstTip), season), at: n.firstTip, net: r3(t.net), p: t.p, price: t.price }] : [];
      });
    }),
  }));
}

// --------------------------------------------------- live slices mark bets
//
// Jack, 2026-10-26: these three learn like the rest, so a slice that clears its
// gate changes the board: from the moment it went live, a play it keeps is a
// bet (the card says so), not a tracked edge. A play that started before the
// slice went live was never bet, whatever the slice says now. A rolled-back
// slice stops marking. Pure.

type LiveEntry = Pick<Entry, "id" | "activatedAt"> & { status: ViewStatus };

/** Ids of slices live for a play starting at `at`. */
const liveFor = (entries: LiveEntry[], at: string | undefined) =>
  new Set(entries.filter((e) => e.status === "active" && e.activatedAt && at && Date.parse(at) >= Date.parse(e.activatedAt)).map((e) => e.id));

/**
 * Anytime TD: a live slice keeps this player at DK's price. Any slice that can
 * go live can stake: the code's slices, the Venom slices (pass `venom`: is he
 * in Venom's picks this week, undefined when no board) and the learner's own
 * combinations, all through ATTD_MEMBERS, the learner's own test.
 */
/**
 * From this slate on, a live Anytime TD slice stakes only players 5+ points above
 * DK's break-even (Jack, 2026-12-06: 36 bets a Sunday is too many to place).
 * Backtest scripts/attd-fewer-bets-backtest.mts (74 graded games 10/26-12/03,
 * 1u flat, in-sample): every value bet 316 bets +35.7u (halves +41.1/-5.4);
 * edge 5+ 78 bets +27.3u, 35% a bet (halves +23.1/+4.2); top-N-a-slate caps all
 * lost the second half. The learner still grades its slices on every bet they keep.
 */
export const ATTD_STAKE_MIN_GAP = 0.05;
export const ATTD_STAKE_GAP_FROM = "2026-12-06T05:00:00Z";
/**
 * And no price longer than +2000 (Jack, 2026-12-06, same slate).
 * scripts/attd-price-cap-backtest.mts, edge 5+ bets: no cap 78 bets +27.3u
 * (halves +23.1/+4.2); +2000 or shorter 65 bets +40.3u (+32.1/+8.2); longer
 * than +2000 went 0 for 13. A +1500 cap fell to +10.3u (+1501 to +2000 made +30u).
 */
export const ATTD_STAKE_MAX_PRICE = 2000;

export function attdStaked(entries: LiveEntry[], kickoff: string | undefined, ours: number, price: number | undefined, venom?: boolean): boolean {
  if (price === undefined) return false;
  if (kickoff && kickoff >= ATTD_STAKE_GAP_FROM && (ours < implied(price) + ATTD_STAKE_MIN_GAP || price > ATTD_STAKE_MAX_PRICE)) return false;
  return [...liveFor(entries, kickoff)].some((id) => inSlice(ATTD_MEMBERS, id, { ours, price, ...(venom !== undefined ? { venom } : {}) }));
}

/** Every rung slice's membership test, by id (the ticket is not a rung slice). */
export const LOTTO_MEMBERS: Map<string, (r: Pick<Rung, "over" | "ev" | "stat"> & Partial<Pick<Rung, "checkedEv" | "bestOfLadder" | "bestCheckedCapped" | "bestOursCapped">>) => boolean> = new Map(LOTTO_SLICES.map(([id, , keep]) => [id, (r) => keep(r as Rung)]));

/** Lottos: a live rung slice, or a live combination of two, keeps this rung. */
export function rungStaked(entries: LiveEntry[], r: Pick<Rung, "over" | "ev" | "stat" | "at"> & Partial<Pick<Rung, "checkedEv" | "bestOfLadder" | "bestCheckedCapped" | "bestOursCapped">>): boolean {
  return [...liveFor(entries, r.at)].some((id) => inSlice(LOTTO_MEMBERS, id, r));
}

/** Lottos: the nightly ticket's slice is live for a night tipping at `at`. */
export const ticketStaked = (entries: LiveEntry[], at: string | undefined) => liveFor(entries, at).has("lotto:ticket-checked");

/** King of the Court: how many of our top players get their prop bet tonight (the widest live slice), 0 when none. */
export function kotcStakedTop(entries: LiveEntry[], firstTip: string): number {
  const live = liveFor(entries, firstTip);
  return Math.max(0, ...KOTC_SLICES.filter(([id]) => live.has(id)).map(([, , top]) => top));
}
