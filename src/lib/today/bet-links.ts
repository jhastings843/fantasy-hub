// One-tap links to place a bet (Jack, 2026-12-02: "the thing I find hardest is
// taking the time to bet everything"). Each Today bet gets a button per book
// that opens the bet slip with that bet already on it, so placing it is a tap
// and a stake. DraftKings links come from ESPN's scoreboard (free, every
// sport); FanDuel links come from the price-shopping read The Odds API already
// makes on football game days (includeLinks, no extra call). Props have no
// one-tap slip at either source, so they get DraftKings' game page.
//
// Nothing here places a bet: sportsbook terms ban automated betting, so the
// last tap stays Jack's. Pure.

import type { DkLeg, LiveGame } from "@/lib/live/espn";
import type { Px, ShopGame } from "@/lib/picks/shop";

export type BetMarket = "spread" | "total" | "game";
export type BetSide = "home" | "away" | "over" | "under";

/** What a bet is, enough to find it at a book. `line` is from the picked side (spread) or the total. */
export interface BetRef {
  market: BetMarket;
  side?: BetSide;
  line?: number;
}

export interface BookLink {
  book: "DraftKings" | "FanDuel";
  href: string;
  /** True when the link adds this exact bet to the slip; false for a game page. */
  slip: boolean;
  /** Set when the book's number has moved off ours: "now −4", "now o44.5". */
  moved?: string;
}

const fmtLine = (market: BetMarket, side: BetSide | undefined, n: number) =>
  market === "total" ? `${side === "under" ? "u" : "o"}${n}` : n === 0 ? "PK" : n > 0 ? `+${n}` : `−${Math.abs(n)}`;

const movedNote = (ref: BetRef, now: number | undefined) =>
  ref.line !== undefined && now !== undefined && Math.abs(now - ref.line) > 1e-9 ? `now ${fmtLine(ref.market, ref.side, now)}` : undefined;

function dkLink(game: LiveGame | undefined, ref: BetRef): BookLink | undefined {
  const dk = game?.dk;
  if (!dk) return undefined;
  const leg: DkLeg | undefined =
    ref.market === "spread" ? (ref.side === "home" ? dk.homeSpread : ref.side === "away" ? dk.awaySpread : undefined) : ref.market === "total" ? (ref.side === "over" ? dk.over : ref.side === "under" ? dk.under : undefined) : undefined;
  if (leg) {
    const moved = movedNote(ref, leg.line);
    return { book: "DraftKings", href: leg.href, slip: true, ...(moved ? { moved } : {}) };
  }
  return dk.game ? { book: "DraftKings", href: dk.game, slip: false } : undefined;
}

function fdLink(shop: ShopGame | undefined, ref: BetRef): BookLink | undefined {
  const q = shop?.books.fanduel;
  if (!q) return undefined;
  const px: Px | undefined =
    ref.market === "spread" ? (ref.side === "home" ? q.spread?.home : ref.side === "away" ? q.spread?.away : undefined) : ref.market === "total" ? (ref.side === "over" ? q.total?.over : ref.side === "under" ? q.total?.under : undefined) : undefined;
  if (!px?.link) return undefined;
  const moved = movedNote(ref, px.point);
  return { book: "FanDuel", href: px.link, slip: true, ...(moved ? { moved } : {}) };
}

/**
 * The book buttons for one bet, DraftKings first. `game` is the ESPN
 * scoreboard game (findGame), `shop` the fresh price-shopping game, either
 * may be missing.
 *
 *   betLinks(game with dk.awaySpread { href: A, line: -2.5 }, undefined, { market: "spread", side: "away", line: -2.5 })
 *     -> [{ book: "DraftKings", href: A, slip: true }]
 *   same game, ref line -3.5
 *     -> [{ book: "DraftKings", href: A, slip: true, moved: "now −2.5" }]
 *   betLinks(game with dk.game G only, undefined, { market: "game" })
 *     -> [{ book: "DraftKings", href: G, slip: false }]
 */
export function betLinks(game: LiveGame | undefined, shop: ShopGame | undefined, ref: BetRef): BookLink[] {
  return [dkLink(game, ref), fdLink(shop, ref)].filter((x): x is BookLink => !!x);
}

/** The shopped game for a board matchup near its kickoff (the same matchup can come round again). */
export function shopGame(games: ShopGame[] | undefined, away: string | undefined, home: string | undefined, kickoff: string): ShopGame | undefined {
  if (!games || !away || !home) return undefined;
  const k = Date.parse(kickoff);
  return games.find((g) => g.away === away && g.home === home && (!Number.isFinite(k) || Math.abs(Date.parse(g.commence) - k) < 6 * 3_600_000));
}
