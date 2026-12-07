import type { DayDeskSummary } from "./daydesk-shape";

// Day Desk's real first afternoon (2026-12-07), trimmed.
export const dayDeskGood: DayDeskSummary = {
  v: 1, at: 1796678700000, url: "https://day-desk-production.up.railway.app", mode: "paper", day: "2026-12-07", phase: "after",
  bank: 25000, equity: 24899.41, dayStart: 25000,
  today: { pnlUsd: -100.59, realizedUsd: -100.59, status: "trading", target: 1000, stop: -500 },
  stats: { wins: 1, losses: 3, pnlUsd: -100.59, since: 1796668000000 },
  killSwitch: { active: true, reason: "3 losses in a row (limit 3)" },
  feedConnected: true,
  open: [],
  closedToday: [
    { sym: "CRWV", side: -1, lane: "emaPullback", qty: 137, entry: 45.56, pnlUsd: 45.14, openedAt: 1796675000000, closedAt: 1796680260000, closeReason: "EOD", reason: "rally to EMA9 45.63 failed, close 45.56 under prior low" },
    { sym: "SNDK", side: -1, lane: "emaPullback", qty: 69, entry: 90, pnlUsd: -72.5, openedAt: 1796673600000, closedAt: 1796680260000, closeReason: "EOD", reason: "rally to EMA9 90.68 failed, close 90.02 under prior low" },
  ],
  lanes: [
    { key: "emaPullback", label: "EMA 9/20 pullback", main: true, exit: "hold", trades: 4, wins: 1, pnlUsd: -100.59, tradesToday: 4, pnlToday: -100.59 },
    { key: "gapGo", label: "Gap and go", main: true, exit: "hold", trades: 0, wins: 0, pnlUsd: 0, tradesToday: 0, pnlToday: 0 },
    { key: "vwapTrend", label: "VWAP trend", main: false, exit: "ladder", trades: 1, wins: 0, pnlUsd: -20.53, tradesToday: 1, pnlToday: -20.53 },
  ],
  month: { month: "2026-12", sessions: 1, trades: 4, grossUsd: -100.59, dataFeeUsd: 99, hostingUsd: 5, taxUsd: 0, netUsd: -204.59 },
  days: [{ day: "2026-12-07", trades: 4, wins: 1, pnlUsd: -100.59 }],
};
