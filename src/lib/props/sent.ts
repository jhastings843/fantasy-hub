import "server-only";
import { redis } from "@/lib/redis/client";
import type { StakedBet } from "./staked-core";

// Every staked prop that actually went out to Jack (pushed), kept a season, so
// a live section can be graded on the bets placed rather than every edge its
// slices keep (Jack, 2026-12-06: "when we're actually betting, it should only
// track the bet record"). Written by pushStakedBets the moment a bet is first
// claimed for a push. First Basket also keeps its own locked list (fb-lock.ts),
// which the rundown prefers for that section.
//
// Redis: staked:v1:sent:{section}  hash ref -> SentBet

export interface SentBet {
  /** The collector's own id (`${section}|${game slug or event}|${player key}`), stable across limitProps' rename. */
  ref: string;
  section: string;
  pick: string;
  game: string;
  player?: string;
  stake: number;
  price?: number;
  kickoff: string;
  /** When it was pushed. */
  at: string;
}

const KEY = (section: string) => `staked:v1:sent:${section}`;
const KEEP = 400 * 86_400;

export const sentRef = (b: Pick<StakedBet, "id" | "src">) => b.src ?? b.id;

export function toSent(b: StakedBet, at: Date): SentBet {
  return {
    ref: sentRef(b),
    section: b.section,
    pick: b.pick,
    game: b.game,
    ...(b.player ? { player: b.player } : {}),
    stake: b.stake,
    ...(b.price !== undefined ? { price: b.price } : {}),
    kickoff: b.kickoff,
    at: at.toISOString(),
  };
}

/** Saves one sent bet; the first save of a ref wins (a re-push never changes the stake or price). */
export async function recordSent(s: SentBet): Promise<void> {
  await redis.hsetnx(KEY(s.section), s.ref, JSON.stringify(s));
  await redis.expire(KEY(s.section), KEEP);
}

export async function loadSent(section: string): Promise<SentBet[]> {
  const h = (await redis.hgetall<Record<string, unknown>>(KEY(section))) ?? {};
  return Object.values(h).flatMap((v) => {
    try {
      return [(typeof v === "string" ? JSON.parse(v) : v) as SentBet];
    } catch {
      return [];
    }
  });
}
