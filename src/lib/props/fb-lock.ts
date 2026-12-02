import "server-only";
import { redis } from "@/lib/redis/client";
import type { OurStoredProps } from "@/lib/models/nba/store";
import { fbLockMs, fbPick, fbRef, withPriceNow } from "./fb-daily";
import type { StakedBet } from "./staked-core";

// The day's First Basket picks, saved once when they lock (fb-daily.ts has the
// rule) so pushes, the 5 PM email, Today and the Props tab all read the same
// two bets all evening. Kept a season, so the sent bets can be graded on their
// own (the learner's record counts every edge a slice keeps, not what was sent).
//
// Redis: staked:v1:fb-sent:{date}  FbSent
//        staked:v1:fb-sent:days    set of dates with a saved day

export interface FbSent {
  /** When the picks locked. */
  at: string;
  bets: StakedBet[];
}

const KEY = (date: string) => `staked:v1:fb-sent:${date}`;
const DAYS = "staked:v1:fb-sent:days";
const KEEP = 400 * 86_400;

export interface FbLocked {
  bets: StakedBet[];
  /** ISO: when today's picks lock (or locked). */
  locksAt: string;
  locked: boolean;
}

/**
 * Today's First Basket bets: the saved picks once locked; nothing before the
 * lock time; at or after it with nothing saved, picks now and saves them (the
 * first caller wins, so every reader agrees).
 */
export async function fbLocked(input: { today: string; at: Date; boards: OurStoredProps[]; cands: StakedBet[] }): Promise<FbLocked> {
  const { today, at, boards } = input;
  const tips = boards
    .filter((g) => g.fb && g.kickoff && new Date(g.kickoff).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) === today)
    .map((g) => g.kickoff!)
    .sort();
  const lockMs = fbLockMs(today, tips[0]);
  // DraftKings' price now per `${event}|${player id}`, for the moved-price note.
  const priceNow = (ref: string) => {
    const [event, id] = ref.split("|");
    const g = boards.find((x) => (x.espnId ?? x.game.slug) === event);
    return g?.fb?.players.find((p) => p.id === id)?.price;
  };
  let saved = await redis.get<FbSent>(KEY(today));
  if (!saved && at.getTime() >= lockMs) {
    const pick: FbSent = { at: at.toISOString(), bets: fbPick(input.cands, at) };
    const ok = await redis.set(KEY(today), pick, { nx: true, ex: KEEP });
    if (ok === "OK") {
      saved = pick;
      await redis.sadd(DAYS, today).catch(() => 0);
    } else saved = await redis.get<FbSent>(KEY(today));
  }
  if (!saved) return { bets: [], locksAt: new Date(lockMs).toISOString(), locked: false };
  return { bets: withPriceNow(saved.bets, priceNow), locksAt: saved.at, locked: true };
}

/** Every saved day's picks, for grading the sent bets on their own. */
export async function loadFbSent(): Promise<{ date: string; sent: FbSent }[]> {
  const days = ((await redis.smembers(DAYS).catch(() => [])) ?? []).map(String).sort();
  if (!days.length) return [];
  const vals = await redis.mget<(FbSent | null)[]>(...days.map(KEY));
  return days.flatMap((date, i) => (vals[i] ? [{ date, sent: vals[i]! }] : []));
}

export { fbRef };
