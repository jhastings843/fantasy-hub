import type { PicksReport } from "@/lib/picks/report";
import { BetsBox, boxSub, type BoxBet } from "@/components/hh/BetsBox";
import { LEAGUE_NAME, line, price } from "./ui";

// The bets box on top of Spreads and Totals (Jack, 2026-12-02): every issued
// bet not yet started, with its book buttons and Placed. Keys match Today's
// slips, so a bet ticked on either page is ticked on both.

export function SpreadBets({ r, market }: { r: PicksReport; market: "ats" | "ou" }) {
  const n = (k: string) => r.names[k] ?? k;
  const sideLine = (homeLine: number, side: "home" | "away") => (side === "home" ? homeLine : -homeLine);
  const bets: BoxBet[] =
    market === "ats"
      ? r.board.flatMap((g): BoxBet[] => {
          const ref = g.ref ?? g.lastRef;
          if (!g.issued || g.final || g.basis === "started" || !ref?.kickoff) return [];
          const side = g.issued.side;
          const ln = sideLine(g.issued.homeLine, side);
          return [
            {
              key: `${r.league}-${g.home}`,
              kickoff: ref.kickoff,
              bet: { sport: r.league, away: g.away, home: g.home, market: "spread", side, line: ln },
              pick: `${n(side === "home" ? g.home : g.away)} ${line(ln)}`,
              sub: boxSub(`${n(g.away)} at ${n(g.home)}`, ref.kickoff),
              stake: g.issued.units,
              priceText: price(g.issued.price),
            },
          ];
        })
      : r.totals.board.flatMap((t): BoxBet[] => {
          const g = r.board.find((x) => x.home === t.home && x.away === t.away);
          const kick = (g?.ref ?? g?.lastRef)?.kickoff;
          if (!t.issued || !g || g.final || g.basis === "started" || !kick) return [];
          return [
            {
              key: `${r.league}-${t.home}-ou`,
              kickoff: kick,
              bet: { sport: r.league, away: t.away, home: t.home, market: "total", side: t.issued.side, line: t.issued.line },
              pick: `${t.issued.side === "over" ? "Over" : "Under"} ${t.issued.line}`,
              sub: boxSub(`${n(t.away)} at ${n(t.home)}`, kick),
              stake: t.issued.units,
              priceText: price(t.issued.price),
            },
          ];
        });
  const what = market === "ats" ? "spread" : "totals";
  return <BetsBox label={`${LEAGUE_NAME[r.league]} ${what} bets`} bets={bets} empty={`No ${LEAGUE_NAME[r.league]} ${what} bets waiting. Issued bets show here until kickoff.`} />;
}
