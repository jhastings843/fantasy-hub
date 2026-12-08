import "server-only";
import { redis } from "@/lib/redis/client";
import { SHADOWS } from "./learn";
import type { AppliedRule } from "./season-review";

// What last season's review taught the advisor, kept across seasons.
//
// One record, overwritten by each season's review. A rule only lands here when
// the review found it held in both halves of the season by a clear margin
// (season-review.ts checkBidRules); otherwise the record says so and nothing
// changes. The advisor applies it only to a later season than the one it came
// from, so a review never rewrites the season it graded.

const KEY = "guillotine:v1:lessons";

export interface Lessons {
  fromSeason: string;
  fromLeague: string;
  savedAt: string;
  applied: AppliedRule | null;
}

export async function saveLessons(lessons: Lessons): Promise<void> {
  await redis.set(KEY, lessons);
}

export async function readLessons(): Promise<Lessons | null> {
  try {
    return (await redis.get<Lessons>(KEY)) ?? null;
  } catch {
    return null;
  }
}

/** The bid rule for this season, if a past season's review earned one. */
export function bidRuleFor(lessons: Lessons | null, season: string) {
  if (!lessons?.applied || lessons.applied.id !== "bid-rule") return null;
  if (!(Number(lessons.fromSeason) < Number(season))) return null;
  const rule = SHADOWS.find((s) => s.id === lessons.applied!.value);
  if (!rule || rule.id === "live") return null;
  return { rule, note: `Bids follow last season's review (${lessons.fromSeason}): ${rule.label.toLowerCase()}. ${lessons.applied.why}` };
}
