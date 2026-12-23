import { addLine } from "@/lib/money/activity";
import { watchProblems } from "@/lib/notify/problems";
import "server-only";
import { runNbaNews } from "@/lib/models/nba/news-store";
import { runSamCbbWatch } from "@/lib/models/cbb/sam-watch";
import { davidCbbIfDue } from "@/lib/models/cbb/david-store";
import { samCbbIfDue } from "@/lib/models/cbb/sam-store";
import { runCbb } from "@/lib/models/cbb/store";
import { recheckSam } from "@/lib/picks/nba-track-store";
import { runSplitsAlerts } from "@/lib/picks/splits-alert";
import { runPoolWatch } from "@/lib/picks/pool-watch";
import { runStakedPushes } from "@/lib/notify/staked";
import { redis } from "@/lib/redis/client";
import { buildReports, SEASON } from "@/lib/survivor/report";
import { revalidateGames } from "@/lib/survivor/odds";
import { revalidatePublicPicks } from "@/lib/survivor/ownership";
import { revalidateInjuries } from "@/lib/survivor/intel";
import { revalidateFeed } from "@/lib/jingles/feed";
import { ingestJingles } from "@/lib/jingles/ingest";
import { buildWeeklyLineups } from "@/lib/lineup/build";
import { revalidateProjections } from "@/lib/guillotine/projections";
import { buildWaivers } from "@/lib/waivers/build";
import { getMyLeagues } from "@/lib/league/discover";
import { getNflState } from "@/lib/sleeper/client";
import { alreadySent as sharedAlreadySent, sentLogWritable } from "@/lib/email/sent-log";
import { alreadySent as thursdayAlreadySent } from "@/lib/thursday/sent-log";
import { fcFormatFromProfile, revalidateFCValues } from "@/lib/fantasycalc/client";
import { revalidatePicks } from "@/lib/rosteraudit/client";
import { revalidateAllPlayers } from "@/lib/sleeper/client";
import { runFaabEmail, configuredSendDay } from "@/lib/guillotine/run";
import { runThursdayEmail, configuredSendDay as thursdaySendDay } from "@/lib/thursday/run";
import { runMidweekEmail } from "@/lib/midweek/run";
import { runLockAlarm, runSundayBrief } from "@/lib/sunday/run";
import { runLineupWatch } from "@/lib/watch/run";
import { refreshAllLeagues } from "@/lib/refresh/run";
import { archiveTracker } from "@/lib/picks/tracker";
import { lateCheckResting, runPicksEmail, runPicksToday, todayLogKey } from "@/lib/picks/run";
import { runPicksData } from "@/lib/picks/report";
import { tracked } from "@/lib/picks/ops";
import { reviewIfDue } from "@/lib/picks/learning/run";
import { harrisFeedIfDue } from "@/lib/picks/harris";
import { harrisCbbIfDue } from "@/lib/models/cbb/harris-store";
import { weekOf } from "@/lib/picks/parse";
import { buildPoolView } from "@/lib/picks/pool-store";
import { tempoFor, type PulseTier, type SendId, type Tempo, type TimedJobId } from "./tempo";
import { partialFailure } from "./outcome";

// The heartbeat.
//
// Everything in this app used to refresh only when a page was opened, which is
// fine for a tool you sit in front of and useless for one that is supposed to
// know something at 11:40 on a Sunday. GitHub Actions calls /api/pulse every
// fifteen minutes; tempo.ts decides what that call means; this file does it.
//
// Two rules hold the whole thing together:
//
//   One dead source never stops the others. Yahoo being down must not cost us
//   the odds refresh, so every job is settled independently and its failure is
//   reported rather than thrown.
//
//   The send log is the schedule. A due send is attempted on every run until
//   the log says it went, so a fifteen minute outage costs nothing and a two
//   hour one costs nothing either.

/** Long enough for a slow Sleeper, short enough to leave room for the rest. */
const JOB_TIMEOUT_MS = 25_000;

/**
 * The whole run's budget, against Vercel's 60 second ceiling.
 *
 * Fifty rather than sixty because being killed mid-send is the one outcome
 * with no receipt: the email may or may not have gone, and nothing knows
 * which. Stopping early and leaving it for the next run fifteen minutes later
 * costs nothing, because the send log is the schedule.
 */
const DEADLINE_MS = 50_000;

/** Below this there is no point starting another send. */
const MIN_SEND_MS = 8_000;

/** Where the last receipt lives, for /api/health to read. */
const LAST_KEY = "pulse:last";
const LAST_TTL = 60 * 60 * 24 * 3;

/**
 * How long a tier waits after doing its work before it will do it again.
 *
 * This is where "once an hour" actually lives. Four calls land in every hour
 * and GitHub can deliver them late, early or out of order, so gating on the
 * minute would drop a whole hour the moment a run slipped past its window.
 * Gating on what last ran cannot: a late run still does the work, and the
 * three calls behind it still do nothing.
 *
 * Forty-five minutes rather than sixty, because a run at :05 followed by one
 * at :59 is two runs in the same hour by the clock and an hour apart in fact,
 * and the second is the one worth keeping.
 */
const MIN_GAP_MS: Partial<Record<PulseTier, number>> = {
  hourly: 45 * 60 * 1000,
  overnight: 12 * 60 * 60 * 1000,
};

export interface JobResult {
  job: string;
  ok: boolean;
  ms: number;
  detail?: string;
  error?: string;
}

export interface SendOutcome {
  id: SendId;
  status: "sent" | "skipped" | "failed";
  detail?: string;
}

export interface PulseReceipt {
  at: string;
  tier: PulseTier;
  window: string;
  et: Tempo["et"];
  jobs: JobResult[];
  sends: SendOutcome[];
  ms: number;
  ok: boolean;
}

/** A lease, so two runs landing together cannot both claim the same tier. */
const LEASE_SECONDS = 90;

/**
 * Whether this run is the one that does the tier's work.
 *
 * Two keys, on purpose. `pulse:ran:<tier>` is written only AFTER the work
 * finishes, so a failed 4am overnight run does not block the 4:15 retry for
 * twelve hours; `pulse:lease:<tier>` is an atomic NX claim that expires on its
 * own, so two runs arriving together cannot both start.
 *
 * Live is never debounced: every fifteen minutes is the point of it. A Redis
 * failure resolves to yes, because a heartbeat that stops when the cache is
 * unreachable is the wrong failure: at worst the work runs twice.
 */
async function claimTier(tier: PulseTier): Promise<boolean> {
  const gap = MIN_GAP_MS[tier];
  if (!gap) return true;

  try {
    const last = await redis.get<number>(`pulse:ran:${tier}`);
    if (typeof last === "number" && Date.now() - last < gap) return false;
    const lease = await redis.set(`pulse:lease:${tier}`, Date.now(), {
      nx: true,
      ex: LEASE_SECONDS,
    });
    return lease === "OK";
  } catch {
    return true;
  }
}

/** Only a finished tier counts as done. */
async function recordTierRun(tier: PulseTier): Promise<void> {
  const gap = MIN_GAP_MS[tier];
  if (!gap) return;
  try {
    await redis.set(`pulse:ran:${tier}`, Date.now(), {
      ex: Math.ceil((gap * 4) / 1000),
    });
  } catch {
    /* Worst case the tier runs again sooner than it needed to. */
  }
}

const TIMED_JOB_GAP_MS = 12 * 60 * 60 * 1000;

// Separate leases prevent overlapping pulses from refreshing the same slot;
// only success blocks retries after the lease expires.
async function claimTimedJob(id: TimedJobId): Promise<boolean> {
  try {
    const last = await redis.get<number>(`pulse:ran:job:${id}`);
    if (typeof last === "number" && Date.now() - last < TIMED_JOB_GAP_MS) return false;
    const lease = await redis.set(`pulse:lease:job:${id}`, Date.now(), {
      nx: true,
      ex: LEASE_SECONDS,
    });
    return lease === "OK";
  } catch {
    return true;
  }
}

async function recordTimedJobRun(id: TimedJobId): Promise<void> {
  try {
    await redis.set(`pulse:ran:job:${id}`, Date.now(), {
      ex: Math.ceil((TIMED_JOB_GAP_MS * 4) / 1000),
    });
  } catch {
    /* Worst case the refresh runs again sooner than it needed to. */
  }
}

async function withTimeout<T>(work: Promise<T>, ms: number, name: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${name} took longer than ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function job(
  name: string,
  work: () => Promise<string>,
  budgetMs = JOB_TIMEOUT_MS,
): Promise<JobResult> {
  const started = Date.now();
  try {
    const detail = await withTimeout(work(), Math.min(JOB_TIMEOUT_MS, budgetMs), name);
    return { job: name, ok: true, ms: Date.now() - started, detail };
  } catch (e) {
    return {
      job: name,
      ok: false,
      ms: Date.now() - started,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * The survivor board.
 *
 * Forced means the three upstream caches are dropped first, so a live window
 * genuinely re-reads ESPN and Yahoo rather than serving a copy that is inside
 * its TTL. Unforced, this is nearly free: every fetcher behind it returns its
 * cached value and the report is rebuilt from that.
 */
async function refreshSurvivor(force: boolean): Promise<string> {
  // Games and injuries feed lineups and the guillotine board too, so they
  // refresh on the live windows whatever happens in survivor. Only Yahoo's
  // pick percentages are survivor's alone, and once Jack is out of every pool
  // nothing reads them, so that pull stops.
  const before = force ? await buildReports() : null;
  const out = (rs: Awaited<ReturnType<typeof buildReports>>) =>
    rs.length > 0 && rs.every((r) => !r.status.alive);
  if (force) {
    await Promise.allSettled([
      revalidateGames(SEASON),
      out(before!) ? Promise.resolve() : revalidatePublicPicks(SEASON),
      revalidateInjuries(),
    ]);
  }
  const reports = await buildReports();
  if (out(reports)) {
    return `out of every pool (${reports.map((r) => `${r.pool.name.replace(/-entry pool$/, "")}: wk ${r.status.endedBy?.week ?? "?"}`).join(", ")}), pick percentages not refreshed`;
  }
  return summarise(reports);
}

function summarise(reports: Awaited<ReturnType<typeof buildReports>>): string {
  const week = reports[0]?.week ?? "?";
  const picks = reports.map((r) => `${r.pool.name.replace(/-entry pool$/, "")}: ${r.status.alive ? (r.myPick ?? "none") : "out"}`);
  return `week ${week}, ${picks.join(", ")}`;
}

async function refreshJingles(force: boolean): Promise<string> {
  if (force) await revalidateFeed();
  const report = await ingestJingles();
  const weekly = report.weeklyIngested.filter((w) => w.changed).length;
  return `${report.postsSeen} posts, ${report.postsNew} new, ${weekly} weekly list${weekly === 1 ? "" : "s"} changed`;
}

/**
 * The four lineups, and the injury statuses inside them.
 *
 * Forced drops the week projections first. That feed is where a starter's
 * status actually comes from (getAllPlayers is slimmed and has no
 * injury_status), and at six hours of TTL an 11:30 inactive would not be
 * visible before a 13:00 lock, which would leave the Sunday alarm silent in
 * the one situation it exists for.
 */
async function refreshLineups(force = false): Promise<string> {
  let dropped = 0;
  if (force) {
    dropped = await revalidateProjections().catch(() => 0);
  }
  const lineups = await buildWeeklyLineups();
  // A league the builder could not advise is a failed refresh for that
  // league, not a quiet one. Blocked (no weekly list at all) is the state of
  // the world rather than a fault, and is said rather than thrown.
  const problem = partialFailure(
    "leagues advised",
    lineups.leagues.length,
    lineups.leagues.filter((l) => l.error).map((l) => `${l.leagueName}: ${l.error}`),
  );
  if (problem) throw new Error(problem);
  const changes = lineups.leagues.reduce((n, l) => n + l.advice.changes.length, 0);
  const statuses = force ? `, ${dropped} projection cache${dropped === 1 ? "" : "s"} dropped` : "";
  const blocked = lineups.blocked ? ` (blocked: ${lineups.blocked})` : "";
  return `${lineups.leagues.length} leagues, ${changes} change${changes === 1 ? "" : "s"}${statuses}${blocked}`;
}

async function refreshWaivers(): Promise<string> {
  const leagues = (await getMyLeagues()).filter(
    (l) => l.source !== "manual" && l.type !== "guillotine",
  );
  const results = await Promise.allSettled(leagues.map((l) => buildWaivers(l.id)));
  // Only a build that threw is a failure. `blocked` is also set when his
  // weekly list is stale, and the season claims still rebuild in that state;
  // counting it would rerun the hourly tier every fifteen minutes for as
  // long as he has not posted, which can be most of a week.
  const failed = results.flatMap((r, i) =>
    r.status === "rejected"
      ? [`${leagues[i].name}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`]
      : [],
  );
  const problem = partialFailure("leagues rebuilt", leagues.length, failed);
  if (problem) throw new Error(problem);
  const waiting = results.filter((r) => r.status === "fulfilled" && r.value.blocked).length;
  return `${leagues.length} leagues rebuilt${waiting ? `, ${waiting} waiting on this week's list` : ""}`;
}

/**
 * The slow-moving data, dropped rather than refetched.
 *
 * Values, traded picks and the player list are six to twenty-four hour caches
 * that nothing is waiting on at 4am. Dropping the keys means the first page
 * view of the day pays one fetch and sees today's numbers, which is cheaper
 * than warming four formats nobody may open.
 */
async function refreshValues(): Promise<string> {
  const leagues = (await getMyLeagues()).filter((l) => l.source !== "manual");
  const formats = [...new Set(leagues.map((l) => fcFormatFromProfile(l)))];
  await Promise.allSettled([
    ...formats.map((f) => revalidateFCValues(f)),
    revalidatePicks(),
    revalidateAllPlayers(),
  ]);
  return `${formats.length} value format${formats.length === 1 ? "" : "s"}, picks, players`;
}

/**
 * The two model boards behind the Picks tab.
 *
 * Not forced: the report keeps itself for three hours, so most hourly calls
 * are a Redis read and the two sites see a handful of requests a day.
 */
/**
 * The picks data operation: fresh quotes, kickoffs, pregame forecast
 * archive, settlement. In the live tier as well as hourly, so it never drops
 * out on game days; the slow core rebuild rides along on its own 3h cache.
 */
async function picksData(everyMinutes: number): Promise<string> {
  return tracked("data", everyMinutes, async () => {
    const out = await Promise.allSettled([runPicksData("nfl"), runPicksData("cfb")]);
    const lines = out.map((o) => (o.status === "fulfilled" ? o.value : `failed: ${o.reason instanceof Error ? o.reason.message : String(o.reason)}`));
    if (out.every((o) => o.status === "rejected")) throw new Error(lines.join("; "));
    // One league failing (or its quotes stale near kickoff, picks/freshness.ts) doesn't fail
    // the job, so watch it on its own: three runs in a row pushes to Jack's phone.
    await watchProblems("Picks board", out.flatMap((o) => (o.status === "rejected" ? [o.reason instanceof Error ? o.reason.message : String(o.reason)] : [])));
    return lines.join("; ");
  });
}


/**
 * Rebuild the Sleeper pool entry so its pick on each game is saved up to
 * kickoff even when nobody opens the page; Straight up > Results grades it.
 */
async function savePoolEntry(): Promise<string> {
  const v = await buildPoolView();
  return v ? `Week ${v.week} entry saved for ${v.games.length} open games` : "no open pool games";
}

function jobsFor(tier: PulseTier): { name: string; work: () => Promise<string> }[] {
  switch (tier) {
    case "live":
      return [
        { name: "survivor", work: () => refreshSurvivor(true) },
        { name: "jingles", work: () => refreshJingles(true) },
        { name: "lineups", work: () => refreshLineups(true) },
        { name: "picks-data", work: () => picksData(15) },
        { name: "pool-entry", work: () => savePoolEntry() },
      ];
    case "hourly":
      return [
        { name: "jingles", work: () => refreshJingles(false) },
        { name: "survivor", work: () => refreshSurvivor(false) },
        { name: "lineups", work: () => refreshLineups() },
        { name: "waivers", work: () => refreshWaivers() },
        { name: "picks-data", work: () => picksData(60) },
        { name: "pool-entry", work: () => savePoolEntry() },
        // Strategy review the morning after each slate (Fri, Sun, Mon, Tue 7am ET);
        // most hours this is a cheap "not due". The rule freezes after it.
        { name: "picks-review", work: () => tracked("review", 60, () => reviewIfDue()) },
        // John Harris's website feed (tracked only): his week's lines, every six hours at most.
        { name: "harris-feed", work: () => harrisFeedIfDue() },
        // His college basketball sheet (tracked only, feeds the CBB Harris slices): today hourly, yesterday until verified.
        { name: "harris-cbb", work: () => harrisCbbIfDue() },
        { name: "tracker", work: () => archiveTracker() },
      ];
    case "overnight":
      return [{ name: "values", work: () => refreshValues() }];
    default:
      return [];
  }
}

async function timedJob(id: TimedJobId): Promise<string> {
  switch (id) {
    case "refresh-all-early":
    case "refresh-all-late": {
      const result = await refreshAllLeagues();
      if (!result.ok) throw new Error(result.error ?? "League refresh failed");
      return `${result.refreshed} leagues refreshed`;
    }
  }
}

/** Each send, told to ignore its own day gate because tempo already applied it. */
async function runSend(id: SendId): Promise<Response> {
  switch (id) {
    case "faab":
      // Day gate only. A week with no usable report should stay silent rather
      // than spend the week's send on an apology.
      return runFaabEmail({ ignoreDayGate: true });
    case "midweek":
      return runMidweekEmail();
    case "thursday":
      // Day only. The waiver and rankings gates are the reason this send
      // waits, and the pulse is the caller that most needs them.
      return runThursdayEmail({ ignoreDayGate: true });
    case "watch":
      return runLineupWatch();
    case "sunday":
      return runSundayBrief();
    case "alarm":
      return runLockAlarm();
    case "picks":
      return runPicksEmail();
    case "picks-day":
      return runPicksToday();
  }
}

async function attemptSend(id: SendId, budgetMs: number): Promise<SendOutcome> {
  try {
    const res = await withTimeout(runSend(id), budgetMs, `${id} email`);
    const body = (await res.clone().json().catch(() => ({}))) as {
      sent?: boolean;
      skipped?: boolean;
      reason?: string;
      error?: string;
      subject?: string;
      id?: string;
    };
    if (body.sent) return { id, status: "sent", detail: body.subject };
    // The FAAB guide predates the shared shape and answers { ok, id }.
    if (body.id) return { id, status: "sent", detail: body.subject };
    if (body.error) return { id, status: "failed", detail: body.error };
    return { id, status: "skipped", detail: body.reason };
  } catch (e) {
    return { id, status: "failed", detail: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Has this email already gone out this week?
 *
 * Asked before the work, not after it. Every sender checks its own log, but
 * only once it has built the report the email is made of, and a send that
 * went at 08:00 stays "due" until midnight: that is sixty-four rebuilds of the
 * same report for one email. This is two Redis reads instead.
 *
 * Unknown means no. The FAAB guide's log is keyed by league as well as week
 * and is not worth resolving here, so it keeps checking itself.
 */
async function alreadyWentOut(id: SendId): Promise<boolean> {
  if (id === "faab") return false;
  // The alarm is one email per problem, not per week, and only it knows
  // which problems this week's earlier alarms covered. It checks itself.
  if (id === "alarm") return false;
  // The lineup check can send more than once a week and keeps its own log.
  if (id === "watch") return false;
  // The picks sends key on the calendar NFL week (Tuesday to Monday), which
  // is what the picks code itself uses. Sleeper's week may not have rolled
  // over by Tuesday evening, and asking it would read last week's log.
  if (id === "picks-day") {
    try {
      // After the 9am email the send stays due for late adds (run.ts), which
      // rest 30 minutes between looks; only a resting look is skipped here.
      const k = todayLogKey();
      return (await sharedAlreadySent(k.id, k.season, k.day)) !== null && (await lateCheckResting());
    } catch {
      return false;
    }
  }
  if (id === "picks") {
    try {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
      const season = new Date().getUTCMonth() <= 1 ? new Date().getUTCFullYear() - 1 : new Date().getUTCFullYear();
      return (await sharedAlreadySent(id, String(season), weekOf("nfl", day))) !== null;
    } catch {
      return false;
    }
  }
  try {
    const state = await getNflState();
    // Sleeper moves `week` on Tuesday but can leave `display_week` on last week
    // into Tuesday night (2026-11-10: week 10, display_week 9). Reading
    // display_week found week 9's log and skipped week 10's midweek email at
    // every pulse from 8pm. The senders build on the newer week, so check that.
    const week = Math.max(state.week ?? 0, state.display_week ?? 0);
    if (!week || !state.season) return false;
    if (id === "thursday") return (await thursdayAlreadySent(state.season, week)) !== null;
    return (await sharedAlreadySent(id, state.season, week)) !== null;
  } catch {
    return false;
  }
}

/** Pulse jobs that read or save pick sources, for the Picks line on Today's feed. */
const PICK_JOBS = new Set(["picks-data", "picks-review", "harris-feed", "harris-cbb", "tracker", "nba-sam", "splits-skip", "pool-watch", "cbb", "sam-cbb-watch", "david-cbb", "sam-cbb"]);

export async function runPulse(
  options: { now?: Date; tier?: PulseTier; sends?: boolean } = {},
): Promise<PulseReceipt> {
  const started = Date.now();
  const now = options.now ?? new Date();

  const tempo = tempoFor(now, {
    faabDay: configuredSendDay(),
    thursdayDay: thursdaySendDay(),
  });
  const requested = options.tier ?? tempo.tier;
  // An explicitly requested tier is somebody asking by hand, and being told
  // "already ran this hour" is not what they want to hear.
  const claimed = options.tier ? true : await claimTier(requested);
  const tier = claimed ? requested : "idle";
  const window = options.tier
    ? `forced ${options.tier}, clock says ${tempo.window}`
    : claimed
      ? tempo.window
      : `${tempo.window}, already done`;

  // NBA injury news runs on every pulse, whatever the tier: its value is in
  // minutes. It needs no claim; the day's status hash makes a second run in
  // the same window see no changes. Kept out of the tier's done check.
  // Sam's NBA reads ride along the same way: a cheap check most runs, a save only when one of today's games lacks his line.
  // The splits skip alert too: one policy read most runs; it only fetches splits when a live signal has a sent bet near kickoff.
  // The pick'em watch too: a push when the entry's pick flips on a game still to play.
  // College hoops too: our number saved for games within 36 hours of tip and finals graded, at most every 30 minutes (its own claim).
  // David Sasser's CBB page too (tracked only): today's games, at most every 25 minutes, so his pregame number is saved before he drops a game at tip.
  // Sam's CBB page the same way (tracked only, from 2026-11-25).
  // Staked props and NBA bets too: each pushed once, before lock (notify/staked.ts).
  const [jobs, news, sam, skips, pool, cbb, samCbb, davidCbb, samCbbRead, staked] = await Promise.all([Promise.all(jobsFor(tier).map((j) => job(j.name, j.work))), job("nba-news", () => runNbaNews(now)), job("nba-sam", () => recheckSam(now)), job("splits-skip", () => runSplitsAlerts(now)), job("pool-watch", () => runPoolWatch(now)), job("cbb", () => runCbb(now)), job("sam-cbb-watch", () => runSamCbbWatch(now)), job("david-cbb", () => davidCbbIfDue(now)), job("sam-cbb", () => samCbbIfDue(now)), job("staked-push", () => runStakedPushes(now))]);

  for (const id of tempo.dueJobs) {
    let left = DEADLINE_MS - (Date.now() - started);
    if (left < MIN_SEND_MS) continue;
    if (!(await claimTimedJob(id))) continue;
    // Claiming needs Redis, so account for that time before starting work.
    left = DEADLINE_MS - (Date.now() - started);
    if (left < MIN_SEND_MS) continue;
    const result = await job(id, () => timedJob(id), left);
    jobs.push(result);
    if (result.ok) await recordTimedJobRun(id);
  }

  // Sends run after the refresh on purpose: an email built from numbers this
  // run just pulled is the whole point of pulling them.
  const sends: SendOutcome[] = [];
  if (options.sends !== false && tempo.dueSends.length > 0) {
    // No log, no emails: without it every pulse would send the same one again.
    const logUp = await sentLogWritable();
    for (const id of tempo.dueSends) {
      if (!logUp) {
        sends.push({ id, status: "failed", detail: "held: the send log can't be reached, retrying next pulse" });
        continue;
      }
      // Sunday has two sends due at once and the request has 60 seconds in
      // total. Anything that will not fit is left for the run fifteen minutes
      // from now, which is what the send log makes safe.
      const left = DEADLINE_MS - (Date.now() - started);
      if (left < MIN_SEND_MS) {
        sends.push({ id, status: "skipped", detail: "no time left in this run" });
        continue;
      }
      if (await alreadyWentOut(id)) {
        sends.push({ id, status: "skipped", detail: "already went out this week" });
        continue;
      }
      sends.push(await attemptSend(id, Math.min(JOB_TIMEOUT_MS, left)));
    }
  }

  // A tier is done when its jobs are, and not before. Recording a run whose
  // job failed would put the retry an hour out, which for the hourly tier is
  // the difference between advice that is stale for fifteen minutes and
  // advice that is stale until lunch.
  if (claimed && jobs.every((j) => j.ok)) await recordTierRun(tier);
  jobs.push(news, sam, skips, pool, cbb, samCbb, davidCbb, samCbbRead, staked);
  // A job failing three pulses in a row pushes once (notify/problems.ts).
  await Promise.all(jobs.map((j) => watchProblems(`Pulse ${j.job}`, j.ok ? [] : [j.error ?? "failed"])));
  // One Picks line on Today's feed per pulse (Jack, 2026-11-09: every pick scan shows). Same text folds into one row.
  const pickJobs = jobs.filter((j) => PICK_JOBS.has(j.job));
  if (pickJobs.length) {
    const failed = pickJobs.filter((j) => !j.ok).map((j) => j.job);
    await addLine({
      at: new Date().toISOString(),
      desk: "picks",
      done: true,
      text: `Rechecked ${pickJobs.length} pick sources${failed.length ? `, ${failed.join(", ")} failed` : ""}${sam.ok && sam.detail ? `. NBA: ${sam.detail}` : ""}`.slice(0, 200),
    }).catch(() => {});
  }

  const receipt: PulseReceipt = {
    at: new Date().toISOString(),
    tier,
    window,
    et: tempo.et,
    jobs,
    sends,
    ms: Date.now() - started,
    ok: jobs.every((j) => j.ok) && sends.every((s) => s.status !== "failed"),
  };

  // Written even when the run failed: a receipt that only appears on a good
  // day cannot answer "is the heartbeat alive".
  try {
    await redis.set(LAST_KEY, receipt, { ex: LAST_TTL });
  } catch {
    /* The work happened. Losing the receipt is not worth failing the run. */
  }

  return receipt;
}

export async function lastPulse(): Promise<PulseReceipt | null> {
  try {
    return (await redis.get<PulseReceipt>(LAST_KEY)) ?? null;
  } catch {
    return null;
  }
}
