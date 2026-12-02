import "server-only";
import { redis } from "@/lib/redis/client";

// Which Today bets Jack has placed at a book (the Placed button). A tick only:
// records and units still count every issued bet, placed or not, so this never
// changes a ledger. Kept 5 days, past any bet's grading.
//
// Redis: today:v1:placed:{slip key}  "1"

const TTL = 5 * 86_400;
const KEY = (k: string) => `today:v1:placed:${k}`;
/** Slip keys are built from league, team names (college: "Texas A&M") and bet ids. Any printable text, kept short. */
export const okKey = (k: unknown): k is string => typeof k === "string" && k.length > 0 && k.length <= 200 && !/[\u0000-\u001f\u007f]/.test(k);

export async function loadPlaced(keys: string[]): Promise<Set<string>> {
  const ks = keys.filter(okKey);
  if (!ks.length) return new Set();
  try {
    const vals = await redis.mget<(string | number | null)[]>(...ks.map(KEY));
    return new Set(ks.filter((_, i) => vals[i] !== null && vals[i] !== undefined));
  } catch (e) {
    console.error("[today] placed read:", e);
    return new Set();
  }
}

export async function savePlaced(key: string, on: boolean): Promise<void> {
  if (on) await redis.set(KEY(key), "1", { ex: TTL });
  else await redis.del(KEY(key));
}
