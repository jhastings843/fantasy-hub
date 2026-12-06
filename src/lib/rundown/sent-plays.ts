// Sent bets graded as rundown plays, for sections that are live (Jack,
// 2026-12-06: once a slice is live and we're betting, the email shows the bet
// record, not every edge the slice keeps). Pure: the store passes in the saved
// bets and each page's own graded results; nothing is re-graded here.

import { payout } from "@/lib/props/parse";
import { american, etDay, type Play } from "./assemble";

/** One First Basket bet as fb-lock.ts saves it: the collector's id, stake and the price sent. */
export interface FbSentBet {
  id: string;
  src?: string;
  player?: string;
  stake: number;
  price?: number;
  kickoff: string;
}

/**
 * First Basket's locked picks, graded at the stake and price sent: a win when
 * the saved player scored the game's first basket. A game not graded yet is left out.
 *
 *   fbSentPlays([{ date: "2026-12-05", bets: [{ id: "x|401|7", stake: 1, price: 450, kickoff }] }], new Map([["401", "7"]]))
 *     -> [{ day: "2026-12-05", result: "W", net: 4.5, price: "+450" }]
 */
export function fbSentPlays(days: { date: string; bets: FbSentBet[] }[], scorerOf: Map<string, string | null | undefined>): Play[] {
  return days.flatMap(({ date, bets }) =>
    bets.flatMap((b): Play[] => {
      const [event, id] = (b.src ?? b.id).split("|").slice(-2);
      const scorer = scorerOf.get(event);
      if (scorer === undefined || b.price === undefined) return [];
      const win = scorer === id;
      return [{ day: date, at: b.kickoff, result: win ? "W" : "L", net: win ? b.stake * payout(b.price) : -b.stake, label: b.player ?? id, price: american(b.price) }];
    }),
  );
}

/** A sent Anytime TD bet (sent.ts SentBet's fields the grader needs). */
export interface AttdSent {
  ref: string;
  player?: string;
  stake: number;
  price?: number;
  kickoff: string;
}

/**
 * Anytime TD bets that went out, graded against the saved game results
 * (`result[player key]`: touchdowns, null when the player didn't play, which voids it).
 * The ref is `${section}|${game slug}|${player key}`; the price is the one sent, else the board's.
 *
 *   attdSentPlays([{ ref: "nfl-attd-ours|kc-la|cj-daniels", stake: 1, price: 300, kickoff }], [{ slug: "kc-la", rows: [...], result: { "cj-daniels": 1 } }])
 *     -> [{ result: "W", net: 3, label: "CJ Daniels", price: "+300" }]
 */
export function attdSentPlays(sent: AttdSent[], graded: { slug: string; at: string; rows: { key: string; name: string; dk?: number }[]; result: Record<string, number | null | undefined> }[]): Play[] {
  const bySlug = new Map(graded.map((g) => [g.slug, g]));
  return sent.flatMap((s): Play[] => {
    const parts = s.ref.split("|");
    const [slug, key] = parts.slice(-2);
    const g = bySlug.get(slug);
    const t = g?.result[key];
    if (!g || t === null || t === undefined) return [];
    const row = g.rows.find((r) => r.key === key);
    const price = s.price ?? row?.dk;
    if (price === undefined) return [];
    const at = s.kickoff || g.at;
    return [{ day: at ? etDay(at) : null, at, result: t > 0 ? "W" : "L", net: t > 0 ? s.stake * payout(price) : -s.stake, label: s.player ?? row?.name ?? key, price: american(price) }];
  });
}
