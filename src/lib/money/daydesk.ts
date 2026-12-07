import "server-only";
import { readFile } from "node:fs/promises";
import { redis } from "@/lib/redis/client";
import { isDayDeskSummary, type DayDeskSummary } from "./daydesk-shape";

// Day Desk: the whole-market stock and ETF paper desk on Railway (~/Projects/day-desk, since 2026-12-07).
// It posts a summary every 5 minutes to /api/money/daydesk; the Day Trader tab shows it as a section.

const KEY = "money:v1:daydesk";

export async function saveDayDesk(p: DayDeskSummary) {
  await redis.set(KEY, p);
}

export async function getDayDesk(): Promise<DayDeskSummary | null> {
  // Local checks only: MONEY_DAYDESK_FILE points at a payload JSON and no Redis is read. Ignored in production.
  const file = process.env.NODE_ENV !== "production" ? process.env.MONEY_DAYDESK_FILE : undefined;
  if (file) return JSON.parse(await readFile(file, "utf8")) as DayDeskSummary;
  const raw = await redis.get<unknown>(KEY);
  return isDayDeskSummary(raw) ? raw : null;
}
