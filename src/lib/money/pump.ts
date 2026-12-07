import "server-only";
import { readFile } from "node:fs/promises";
import { redis } from "@/lib/redis/client";

// Pump Desk: a separate paper-trading memecoin desk on Railway. It posts a
// small summary every 5 minutes to /api/money/pump; the Money overview shows it
// as one card. Two desks side by side: Script (our code) and Grok Bot.

const KEY = "money:v1:pump";

export interface PumpScript {
  equity: number;
  startBank: number;
  pnlTotalUsd: number;
  pnlTodayUsd: number;
  open: number;
  wins: number;
  losses: number;
  scannedToday: number;
  boughtToday: number;
  killSwitch: boolean;
  feedConnected: boolean;
}
export interface PumpGrok {
  connected: boolean;
  lastPostAt: number | null;
  pnlTodayUsd: number;
  pnlTotalUsd: number;
  buysToday: number;
  sellsToday: number;
  checkedToday: number;
}
export interface PumpSummary {
  v: 1;
  at: number;
  url: string;
  mode: "paper";
  script: PumpScript;
  grok: PumpGrok;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const bool = (x: unknown): x is boolean => typeof x === "boolean";

export function isPumpSummary(x: unknown): x is PumpSummary {
  if (!isObj(x) || x.v !== 1 || !num(x.at) || x.mode !== "paper") return false;
  if (typeof x.url !== "string" || !x.url.startsWith("https://")) return false;
  const s = x.script;
  const g = x.grok;
  if (!isObj(s) || !isObj(g)) return false;
  const sNums = ["equity", "startBank", "pnlTotalUsd", "pnlTodayUsd", "open", "wins", "losses", "scannedToday", "boughtToday"];
  if (!sNums.every((k) => num(s[k])) || !bool(s.killSwitch) || !bool(s.feedConnected)) return false;
  const gNums = ["pnlTodayUsd", "pnlTotalUsd", "buysToday", "sellsToday", "checkedToday"];
  return gNums.every((k) => num(g[k])) && bool(g.connected) && (g.lastPostAt === null || num(g.lastPostAt));
}

export async function savePump(p: PumpSummary) {
  await redis.set(KEY, p);
}

export async function getPump(): Promise<PumpSummary | null> {
  // Local checks only: MONEY_PUMP_FILE points at a payload JSON and no Redis is read. Ignored in production.
  const file = process.env.NODE_ENV !== "production" ? process.env.MONEY_PUMP_FILE : undefined;
  if (file) return JSON.parse(await readFile(file, "utf8")) as PumpSummary;
  const raw = await redis.get<unknown>(KEY);
  return isPumpSummary(raw) ? raw : null;
}

/**
 * "Waiting for you" lines for the morning rundown: only problems Pump Desk could not fix itself
 * (it sends them as script.needsYou), plus one line if the desk itself has gone quiet for 2+ hours.
 */
export function pumpNeedsYou(p: PumpSummary | null, now: number): { text: string; href: string }[] {
  if (!p) return [];
  const href = p.url;
  const quietH = (now - p.at) / 3_600_000;
  if (quietH >= 2) return [{ text: `Pump Desk has not reported for ${Math.floor(quietH)}h. Check the Railway service (pump-desk).`, href }];
  const raw = (p.script as { needsYou?: unknown }).needsYou;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is { text: string } => !!x && typeof (x as { text?: unknown }).text === "string")
    .map((x) => x.text.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 5)
    .map((text) => ({ text, href }));
}
