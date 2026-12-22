// Bowl pool tracker: grades our one entry in the bowl pool (every bowl plus
// the playoff, picked straight up, one point a game) against ESPN finals and
// writes the morning message Grok Bot sends Jack.
//
// The picks live in data/contests/bowl-pool-2026.json, copied from the pool
// sheet (Sheet1 row 24) with ESPN event and team ids. Pure scoring here; the
// one network read is readBowlResults().
//
//   const results = await readBowlResults();
//   const r = scoreBowlPool(results, { day: "2026-12-22" }); // day = "yesterday" (ET)
//   r.message -> "Bowl pool, Tue Dec 23\nYesterday: 2 for 3. ..."

import raw from "../../../data/contests/bowl-pool-2026.json";

export type Round = "bowl" | "cfp-r1" | "cfp-qf" | "cfp-sf" | "cfp-final";

export interface PoolGame {
  col: string;
  bowl: string;
  espnEventId: string;
  round: Round;
  pick: string;
  pickTeamId: string;
}

export interface PoolData {
  season: number;
  games: PoolGame[];
  top5: { team: string; teamId: string }[];
}

export const BOWL_POOL = raw as unknown as PoolData;

export interface GameResult {
  eventId: string;
  /** Kickoff, ISO UTC. */
  date: string;
  state: "pre" | "in" | "post";
  /** ESPN team id of the winner, once final. */
  winnerId?: string;
  teams: { id: string; name: string; score: number }[];
}

export interface GradedGame {
  bowl: string;
  pick: string;
  round: Round;
  /** ET calendar date of kickoff, YYYY-MM-DD. */
  day: string;
  kickoff: string;
  /** Kickoff, ISO UTC, for ordering. */
  at: string;
  status: "won" | "lost" | "live" | "upcoming" | "unknown";
  /** "Toledo 31-24" from our pick's side, once final. */
  score?: string;
  opponent?: string;
  top5: boolean;
}

export interface Tally {
  wins: number;
  graded: number;
  of: number;
}

export interface BowlPoolReport {
  day: string;
  yesterday: GradedGame[];
  today: GradedGame[];
  totals: { overall: Tally; bowls: Tally; playoff: Tally; top5: Tally; maxPossible: number };
  /** False when nothing was played on `day`: Grok Bot stays quiet. */
  send: boolean;
  message: string;
}

const ET = "America/New_York";

export function etDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ET, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

function etTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: ET, hour: "numeric", minute: "2-digit" })
    .format(new Date(iso))
    .replace(":00", "")
    .replace(" AM", " am")
    .replace(" PM", " pm");
}

function niceDay(day: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(",", "");
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Yesterday's date in Eastern time. */
export function yesterdayEt(now = new Date()): string {
  return addDays(etDay(now.toISOString()), -1);
}

const tally = (games: GradedGame[], of: number): Tally => ({
  wins: games.filter((g) => g.status === "won").length,
  graded: games.filter((g) => g.status === "won" || g.status === "lost").length,
  of,
});

const list = (gs: GradedGame[]) => (gs.length ? gs.map((g) => `${g.score ?? g.pick} (${g.bowl})`).join(", ") : "none");

export function scoreBowlPool(results: GameResult[], opts: { day: string; pool?: PoolData }): BowlPoolReport {
  const pool = opts.pool ?? BOWL_POOL;
  const byId = new Map(results.map((r) => [r.eventId, r]));
  const top5Ids = new Set(pool.top5.map((t) => t.teamId));

  // A playoff team that has lost a final playoff game can't win a later one.
  const eliminated = new Set<string>();
  for (const g of pool.games) {
    if (g.round === "bowl") continue;
    const r = byId.get(g.espnEventId);
    if (r?.state === "post" && r.winnerId) for (const t of r.teams) if (t.id !== r.winnerId) eliminated.add(t.id);
  }

  const graded: GradedGame[] = pool.games.map((g) => {
    const r = byId.get(g.espnEventId);
    const base = { bowl: g.bowl, pick: g.pick, round: g.round, top5: top5Ids.has(g.pickTeamId) };
    if (!r) return { ...base, day: "", kickoff: "", at: "", status: "unknown" as const };
    const mine = r.teams.find((t) => t.id === g.pickTeamId);
    const other = r.teams.find((t) => t.id !== g.pickTeamId);
    const known = r.teams.every((t) => t.id && t.name !== "TBD");
    const opponent = mine && known ? other?.name : undefined;
    const out = { ...base, day: etDay(r.date), kickoff: etTime(r.date), at: new Date(r.date).toISOString(), opponent };
    if (r.state === "post" && r.winnerId) {
      const won = r.winnerId === g.pickTeamId;
      const w = r.teams.find((t) => t.id === r.winnerId)!;
      const l = r.teams.find((t) => t.id !== r.winnerId)!;
      // Our pick's name first; if our pick wasn't even in the game, show who won.
      const score = mine ? `${mine.name} ${mine.score}-${(won ? l : w).score}` : `${g.pick} (out; ${w.name} won)`;
      return { ...out, status: won ? ("won" as const) : ("lost" as const), score };
    }
    return { ...out, status: r.state === "in" ? ("live" as const) : ("upcoming" as const) };
  });

  const alive = (g: GradedGame, i: number) =>
    g.status === "won" || ((g.status === "upcoming" || g.status === "live" || g.status === "unknown") && !eliminated.has(pool.games[i].pickTeamId));

  const bowls = graded.filter((g) => g.round === "bowl");
  const playoff = graded.filter((g) => g.round !== "bowl");
  const totals = {
    overall: tally(graded, graded.length),
    bowls: tally(bowls, bowls.length),
    playoff: tally(playoff, playoff.length),
    top5: tally(graded.filter((g) => g.top5), graded.filter((g) => g.top5).length),
    maxPossible: graded.filter(alive).length,
  };

  const byKickoff = (a: GradedGame, b: GradedGame) => a.at.localeCompare(b.at);
  const yesterday = graded.filter((g) => g.day === opts.day).sort(byKickoff);
  const today = graded.filter((g) => g.day === addDays(opts.day, 1)).sort(byKickoff);
  const won = yesterday.filter((g) => g.status === "won");
  const lost = yesterday.filter((g) => g.status === "lost");
  const notFinal = yesterday.filter((g) => g.status === "live" || g.status === "upcoming");

  const lines = [`Bowl pool, ${niceDay(addDays(opts.day, 1))}`];
  if (yesterday.length) {
    lines.push(`Yesterday: ${won.length} for ${won.length + lost.length}.`);
    lines.push(`Winners: ${list(won)}`);
    lines.push(`Losers: ${list(lost)}`);
    if (notFinal.length) lines.push(`Not final yet: ${notFinal.map((g) => `${g.pick} (${g.bowl})`).join(", ")}`);
  } else {
    lines.push("No games yesterday.");
  }
  const o = totals.overall;
  lines.push(`Total so far: ${o.wins} of ${o.graded} (playoff ${totals.playoff.wins} of ${totals.playoff.graded}, top 5 picks ${totals.top5.wins} of ${totals.top5.graded}). Best possible finish: ${totals.maxPossible} of ${o.of}.`);
  if (today.length) {
    lines.push(`Today: ${today.map((g) => `${g.pick}${g.opponent ? ` vs ${g.opponent}` : ""}, ${g.kickoff} (${g.bowl})`).join("; ")}`);
  }

  return { day: opts.day, yesterday, today, totals, send: yesterday.length > 0, message: lines.join("\n") };
}

const BOARD =
  "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?seasontype=3&week=1&limit=200&groups=80";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every bowl and playoff game on ESPN's postseason board (seasontype 3, week 1). */
export async function readBowlResults(season = BOWL_POOL.season): Promise<GameResult[]> {
  const res = await fetch(`${BOARD}&dates=${season}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`ESPN ${res.status} for the bowl board`);
  const d: Json = await res.json();
  return (d.events ?? []).map((e: Json): GameResult => {
    const c = e.competitions?.[0] ?? {};
    const teams = (c.competitors ?? []) as Json[];
    const state = c.status?.type?.state ?? e.status?.type?.state;
    const winner = teams.find((t) => t.winner === true);
    return {
      eventId: String(e.id),
      date: e.date,
      state: state === "post" || state === "in" ? state : "pre",
      winnerId: c.status?.type?.completed && winner ? String(winner.team?.id) : undefined,
      teams: teams.map((t) => ({ id: String(t.team?.id ?? ""), name: t.team?.shortDisplayName ?? "TBD", score: Number(t.score ?? 0) })),
    };
  });
}
