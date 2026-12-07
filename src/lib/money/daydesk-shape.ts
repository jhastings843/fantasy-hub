// The Day Desk summary (version 1) and its check. Pure, so the panel and tests can import it.

export type Side = 1 | -1;
export interface DayDeskOpen { sym: string; side: Side; lane: string; qty: number; entry: number; last: number; stop: number; pnlUsd: number; openedAt: number }
export interface DayDeskClosed { sym: string; side: Side; lane: string; qty: number; entry: number; pnlUsd: number; openedAt: number; closedAt: number; closeReason: string; reason: string }
export interface DayDeskLane { key: string; label: string; main: boolean; exit: string; trades: number; wins: number; pnlUsd: number; tradesToday: number; pnlToday: number }
export interface DayDeskDay { day: string; trades: number; wins: number; pnlUsd: number }
export interface DayDeskSummary {
  v: 1;
  at: number;
  url: string;
  mode: "paper";
  day: string;
  phase: "closed" | "pre" | "open" | "closing" | "after";
  bank: number;
  equity: number;
  dayStart: number;
  today: { pnlUsd: number; realizedUsd: number; status: "trading" | "done" | "stopped"; target: number; stop: number };
  stats: { wins: number; losses: number; pnlUsd: number; since: number };
  killSwitch: { active: boolean; reason: string };
  feedConnected: boolean;
  open: DayDeskOpen[];
  closedToday: DayDeskClosed[];
  lanes: DayDeskLane[];
  month: { month: string; sessions: number; trades: number; grossUsd: number; dataFeeUsd: number; hostingUsd: number; taxUsd: number; netUsd: number };
  days: DayDeskDay[];
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const str = (x: unknown): x is string => typeof x === "string" && x.length <= 200;
const nums = (o: Record<string, unknown>, ks: string[]) => ks.every((k) => num(o[k]));
const strs = (o: Record<string, unknown>, ks: string[]) => ks.every((k) => str(o[k]));
const side = (x: unknown) => x === 1 || x === -1;
const list = (x: unknown, max: number, ok: (o: Record<string, unknown>) => boolean) => Array.isArray(x) && x.length <= max && x.every((o) => isObj(o) && ok(o));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isDayDeskSummary(x: unknown): x is DayDeskSummary {
  if (!isObj(x) || x.v !== 1 || x.mode !== "paper" || !num(x.at)) return false;
  if (!str(x.url) || !x.url.startsWith("https://") || !str(x.day) || !DAY.test(x.day)) return false;
  if (!["closed", "pre", "open", "closing", "after"].includes(x.phase as string)) return false;
  if (!nums(x, ["bank", "equity", "dayStart"]) || typeof x.feedConnected !== "boolean") return false;
  const t = x.today, st = x.stats, k = x.killSwitch, m = x.month;
  if (!isObj(t) || !nums(t, ["pnlUsd", "realizedUsd", "target", "stop"]) || !["trading", "done", "stopped"].includes(t.status as string)) return false;
  if (!isObj(st) || !nums(st, ["wins", "losses", "pnlUsd", "since"])) return false;
  if (!isObj(k) || typeof k.active !== "boolean" || !str(k.reason)) return false;
  if (!isObj(m) || !str(m.month) || !nums(m, ["sessions", "trades", "grossUsd", "dataFeeUsd", "hostingUsd", "taxUsd", "netUsd"])) return false;
  return (
    list(x.open, 20, (o) => strs(o, ["sym", "lane"]) && side(o.side) && nums(o, ["qty", "entry", "last", "stop", "pnlUsd", "openedAt"])) &&
    list(x.closedToday, 50, (o) => strs(o, ["sym", "lane", "closeReason", "reason"]) && side(o.side) && nums(o, ["qty", "entry", "pnlUsd", "openedAt", "closedAt"])) &&
    list(x.lanes, 30, (o) => strs(o, ["key", "label", "exit"]) && typeof o.main === "boolean" && nums(o, ["trades", "wins", "pnlUsd", "tradesToday", "pnlToday"])) &&
    list(x.days, 60, (o) => str(o.day) && DAY.test(o.day as string) && nums(o, ["trades", "wins", "pnlUsd"]))
  );
}
