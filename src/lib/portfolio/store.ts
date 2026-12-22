import "server-only";
import { redis } from "@/lib/redis/client";
import type { PortfolioSnapshot } from "./types";

// The Portfolio page's memory: one key, the latest snapshot Jack's Mac posted
// (stocks repo, scripts/post.py). Read only by the locked /portfolio page; no
// route hands it out.
const SNAPSHOT = "portfolio:v1:snapshot";

export async function savePortfolio(s: PortfolioSnapshot) {
  await redis.set(SNAPSHOT, s);
}

export async function getPortfolio(): Promise<PortfolioSnapshot | null> {
  return (await redis.get<PortfolioSnapshot>(SNAPSHOT)) ?? null;
}

// Manual refresh (Jack, 2026-11-06): the Portfolio page's Refresh button sets a
// short-lived flag; Jack's Mac checks it once a minute (stocks repo,
// scripts/refresh_poll.py), runs the price script on the newest Fidelity export
// and posts a new snapshot. The flag expires after 10 minutes so a request made
// while the Mac sleeps doesn't fire hours later.
const REFRESH = "portfolio:v1:refresh";
const REFRESH_TTL_S = 600;

export async function requestRefresh(now = new Date()): Promise<string> {
  const at = now.toISOString();
  await redis.set(REFRESH, at, { ex: REFRESH_TTL_S });
  return at;
}

/** The Mac's poll: returns the pending request time (and clears it), or null. */
export async function claimRefresh(): Promise<string | null> {
  return (await redis.getdel<string>(REFRESH)) ?? null;
}

// Yes / Remind me answers (Jack, 2026-12-22: "if it has a question, did you do
// this? ... a small little section where I can click yes or no, remind me").
// The page's buttons push one answer each; Jack's Mac claims the whole list in
// the same once-a-minute poll as Refresh (stocks repo, scripts/refresh_poll.py),
// files it in state/answers.json for the nightly advisor and reposts. Kept a
// week so answers tapped while the Mac sleeps still land.
export interface PortfolioAnswer {
  key: string;
  kind: "action" | "cash";
  symbol?: string;
  text: string;
  answer: "done" | "remind";
  at: string;
}
const ANSWERS = "portfolio:v1:answers";
const ANSWERS_TTL_S = 7 * 24 * 3600;

export async function saveAnswer(a: PortfolioAnswer): Promise<void> {
  await redis.rpush(ANSWERS, a);
  await redis.expire(ANSWERS, ANSWERS_TTL_S);
}

/** The Mac's poll: every pending answer, oldest first, cleared in the same step. */
export async function claimAnswers(): Promise<PortfolioAnswer[]> {
  const tx = redis.multi();
  tx.lrange<PortfolioAnswer>(ANSWERS, 0, -1);
  tx.del(ANSWERS);
  const [items] = (await tx.exec()) as [PortfolioAnswer[] | null, number];
  return items ?? [];
}
