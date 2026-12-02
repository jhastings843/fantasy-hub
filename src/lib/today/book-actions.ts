import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, validToken } from "@/lib/auth/session";
import { findGame, scoreboard, type LiveGame, type LiveSport } from "@/lib/live/espn";
import { loadShop } from "@/lib/picks/shop-store";
import { SHOP_FRESH_MIN } from "@/lib/picks/shop";
import type { StakedBet } from "@/lib/props/staked-core";
import { betLinks, shopGame, type BetRef, type BookLink } from "./bet-links";
import { loadPlaced } from "./placed";

// Book buttons and the Placed tick for any list of bets (Today, and the bets
// box on top of First Basket, Anytime TD and Spreads). DraftKings links ride
// ESPN's scoreboard (one cached read per sport); FanDuel's come from the latest
// fresh price-shopping read (football only). Placed is keyed by the same slip
// key everywhere, so ticking a bet on one page ticks it on all. Fails soft.

export interface Actionable {
  key: string;
  kickoff: string;
  bet?: BetRef & { sport: LiveSport; away: string; home: string };
  links?: BookLink[];
  placed?: boolean;
}

/** True when this device can save (the unlock cookie), or local dev with no secret set. */
export async function canMarkPlaced(): Promise<boolean> {
  if (process.env.NODE_ENV === "development" && !process.env.HH_SESSION_SECRET) return true;
  return validToken(process.env.HH_SESSION_SECRET, (await cookies()).get(SESSION_COOKIE)?.value).catch(() => false);
}

export async function withBookActions<T extends Actionable>(items: T[], now: Date): Promise<{ items: T[]; canMark: boolean }> {
  const sports = [...new Set(items.flatMap((x) => (x.bet ? [x.bet.sport] : [])))];
  const leagues = sports.filter((s): s is "nfl" | "cfb" => s === "nfl" || s === "cfb");
  const [boards, shops, placed, canMark] = await Promise.all([
    Promise.all(sports.map(async (s) => [s, await scoreboard(s).catch((): LiveGame[] => [])] as const)),
    Promise.all(leagues.map(async (l) => [l, await loadShop(l).catch(() => null)] as const)),
    loadPlaced(items.map((x) => x.key)),
    canMarkPlaced(),
  ]);
  const boardOf = new Map(boards);
  const shopOf = new Map(shops.map(([l, r]) => [l, r && now.getTime() - Date.parse(r.at) <= SHOP_FRESH_MIN * 60_000 ? r.games : undefined]));
  return {
    canMark,
    items: items.map((x) => {
      const b = x.bet;
      if (!b) return { ...x, placed: placed.has(x.key) };
      const game = findGame(boardOf.get(b.sport) ?? [], b.sport, b.away, b.home);
      const shop = b.sport === "nfl" || b.sport === "cfb" ? shopGame(shopOf.get(b.sport), b.away, b.home, x.kickoff) : undefined;
      return { ...x, links: betLinks(game, shop, b), placed: placed.has(x.key) };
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
