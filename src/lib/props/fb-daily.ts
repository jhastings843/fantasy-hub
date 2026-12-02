// First Basket, top 2 a day, picked once (Jack, 2026-12-02: "I can't bet 10
// people a day for first basket"). Backtest (scripts/fb-fewer-bets-backtest.mts,
// 308 graded games 10/21-12/01, 1u flat, in-sample): one per game 5.0 a day
// +75.9u (38% a bet); top 2 a day by our chance 1.9 a day +47.0u (64% a bet),
// positive in both halves (+19.6u, +27.5u). Small sample: 74 bets, 16 winners.
//
// The day's picks are made once, at 5 PM Eastern (or an hour before the day's
// first tip when that is earlier, for weekend afternoons), from the bets the
// live slices make (one per game, fbStaked), and then never change: a sent bet
// stays a bet when DraftKings moves its price, with the move noted. Pure.

import type { StakedBet } from "./staked-core";

export const FB_DAILY = 2;
const LOCK_HOUR_ET = 17;
const EARLY_LEAD_MS = 60 * 60_000;

/** Eastern wall clock `hour`:00 on `date` (YYYY-MM-DD) as epoch ms, across DST. */
export function etHourMs(date: string, hour: number): number {
  const guess = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  // Eastern is UTC-4 or UTC-5: try both, keep the one that reads back as `hour` in New York.
  for (const off of [4, 5]) {
    const t = guess + off * 3_600_000;
    const h = Number(new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }));
    if (h === hour) return t;
  }
  return guess + 5 * 3_600_000;
}

/**
 * When the day's picks lock: 5 PM Eastern, or an hour before the first tip if that comes first.
 *
 *   fbLockMs("2026-12-02", "2026-12-03T00:00:00Z") -> 2026-12-02T22:00Z (5 PM EST; first tip 7 PM)
 *   fbLockMs("2026-12-06", "2026-12-06T18:00:00Z") -> 2026-12-06T17:00Z (1 PM tip, so noon)
 */
export function fbLockMs(today: string, firstTip?: string): number {
  const five = etHourMs(today, LOCK_HOUR_ET);
  const tip = firstTip ? Date.parse(firstTip) : NaN;
  return Number.isFinite(tip) ? Math.min(five, tip - EARLY_LEAD_MS) : five;
}

/**
 * The day's picks from the live slices' bets: games not started, our chance
 * highest first (earliest tip breaks a tie), at most `n`.
 *
 *   fbPick([{ chance: { p: 0.22 } , kickoff: later }, { chance: { p: 0.15 } }, { chance: { p: 0.19 } }], now)
 *     -> the 0.22 and 0.19 bets
 */
export function fbPick(cands: StakedBet[], at: Date, n = FB_DAILY): StakedBet[] {
  return cands
    .filter((b) => Date.parse(b.kickoff) > at.getTime())
    .sort((a, b) => (b.chance?.p ?? 0) - (a.chance?.p ?? 0) || a.kickoff.localeCompare(b.kickoff))
    .slice(0, n);
}

/** `${event}|${player id}` from fbStaked's id (`${section}|${event}|${player id}`), or its src once limitProps renames it. */
export const fbRef = (b: Pick<StakedBet, "id" | "src">) => (b.src ?? b.id).split("|").slice(-2).join("|");

const am = (p: number) => (p > 0 ? `+${p}` : `${p}`);

/**
 * A locked bet with DraftKings' price now, when it moved: the bet keeps the
 * price it was sent at (what Jack placed); the text says where it is now.
 *
 *   withPriceNow([{ price: 519, priceText: "+519 DraftKings" }], () => 479) -> priceText "+519 DraftKings · now +479"
 */
export function withPriceNow(bets: StakedBet[], priceNow: (ref: string) => number | null | undefined): StakedBet[] {
  return bets.map((b) => {
    const now = priceNow(fbRef(b));
    if (now === null || now === undefined || b.price === undefined || now === b.price) return b;
    return { ...b, priceText: `${am(b.price)} DraftKings · now ${am(now)}` };
  });
}
