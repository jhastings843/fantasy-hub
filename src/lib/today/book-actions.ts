import "server-only";
import { findGame, scoreboard, type LiveGame, type LiveSport } from "@/lib/live/espn";
import { loadShop } from "@/lib/picks/shop-store";
import { SHOP_FRESH_MIN } from "@/lib/picks/shop";
import type { StakedBet } from "@/lib/props/staked-core";
import { betLinks, shopGame, type BetRef, type BookLink } from "./bet-links";

// Book buttons for any list of bets (Today, and the bets box on top of First
// Basket, Anytime TD and Spreads). DraftKings links ride ESPN's scoreboard (one
// cached read per sport); FanDuel's come from the latest fresh price-shopping
// read (football only). Fails soft: no link is better than no page.

export interface Actionable {
  key: string;
  kickoff: string;
  bet?: BetRef & { sport: LiveSport; away: string; home: string };
  links?: BookLink[];
}

export async function withBookActions<T extends Actionable>(items: T[], now: Date): Promise<{ items: T[] }> {
  const sports = [...new Set(items.flatMap((x) => (x.bet ? [x.bet.sport] : [])))];
  const leagues = sports.filter((s): s is "nfl" | "cfb" => s === "nfl" || s === "cfb");
  const [boards, shops] = await Promise.all([
    Promise.all(sports.map(async (s) => [s, await scoreboard(s).catch((): LiveGame[] => [])] as const)),
    Promise.all(leagues.map(async (l) => [l, await loadShop(l).catch(() => null)] as const)),
  ]);
  const boardOf = new Map(boards);
  const shopOf = new Map(shops.map(([l, r]) => [l, r && now.getTime() - Date.parse(r.at) <= SHOP_FRESH_MIN * 60_000 ? r.games : undefined]));
  return {
    items: items.map((x) => {
      const b = x.bet;
      if (!b) return x;
      const game = findGame(boardOf.get(b.sport) ?? [], b.sport, b.away, b.home);
      const shop = b.sport === "nfl" || b.sport === "cfb" ? shopGame(shopOf.get(b.sport), b.away, b.home, x.kickoff) : undefined;
      return { ...x, links: betLinks(game, shop, b) };
    }),
  };
}

/** A staked prop or NBA bet as an actionable row: the same key Today uses (`staked-${id}`). */
export function stakedRef(b: StakedBet): Actionable["bet"] {
  const [away, home] = b.game.split(" at ");
  if (!away || !home) return undefined;
  const sport: LiveSport = b.sport === "NBA" ? "nba" : "nfl";
  const spread = b.market === "Spread" && (b.side === "home" || b.side === "away") && b.line !== undefined;
  return spread ? { sport, away, home, market: "spread", side: b.side as "home" | "away", line: b.line } : { sport, away, home, market: "game" };
}
export const stakedKey = (b: StakedBet) => `staked-${b.id}`;
