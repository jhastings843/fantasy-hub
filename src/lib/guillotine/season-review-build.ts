import "server-only";
import { redis } from "@/lib/redis/client";
import { getAllPlayers, getLeague, getLeagueRosters, getNflState, getUser } from "@/lib/sleeper/client";
import { profileFromSleeper } from "@/lib/league/detect";
import { getMyLeagues } from "@/lib/league/discover";
import { fcFormatFromProfile, getFCValues } from "@/lib/fantasycalc/client";
import { seasonAuctions, savedWeeks, seasonPoints } from "./learn-build";
import { isEliminated } from "./roster-diff";
import { buildSeasonReview, weekClock, type SeasonReview } from "./season-review";
import { saveLessons } from "./lessons";
import { renderSeasonEmail, seasonSubject } from "./season-review-email";
import { sendEmail } from "./send";

// The IO half of season-review.ts, and the job that runs it once.
//
// The review is built once, the first time the daily FAAB cron finds our team
// chopped (or the league finished), then kept: the page reads the saved copy,
// the email goes once, and the lessons it earns are saved for next season.
// Sleeper keeps everything it grades from, so a rebuild (?force=1) gives the
// same answer.

const reviewKey = (leagueId: string, season: string) => `guillotine:v1:season-review:${leagueId}:${season}`;

export interface FcNow {
  value: number;
  overallRank: number;
  positionRank: number;
}

export interface SavedSeasonReview {
  leagueId: string;
  leagueName: string;
  season: string;
  builtAt: string;
  emailedAt: string | null;
  review: SeasonReview;
  /** FantasyCalc's value today for every player the review names. */
  fc: Record<string, FcNow>;
  /** Weeks a card was saved for; the card replay starts at the first. */
  cardWeeks: number[];
}

export async function readSeasonReview(leagueId: string, season: string): Promise<SavedSeasonReview | null> {
  try {
    return (await redis.get<SavedSeasonReview>(reviewKey(leagueId, season))) ?? null;
  } catch {
    return null;
  }
}

/** Is the season over for us: our roster chopped, or the league finished? */
export async function seasonOverFor(leagueId: string): Promise<{ over: boolean; myRosterId: number | null }> {
  const username = process.env.SLEEPER_USERNAME;
  if (!username) return { over: false, myRosterId: null };
  const [league, rosters, me] = await Promise.all([getLeague(leagueId), getLeagueRosters(leagueId), getUser(username)]);
  const mine = rosters.find((r) => r.owner_id === me.user_id);
  if (!mine) return { over: false, myRosterId: null };
  return { over: isEliminated(mine) || league.status === "complete", myRosterId: mine.roster_id };
}

export async function buildSavedReview(leagueId: string, myRosterId: number): Promise<SavedSeasonReview> {
  const league = await getLeague(leagueId);
  const profile = profileFromSleeper(league);
  const budget = profile.faab ?? 0;
  const LAST_LEG = 18;
  const [{ auctions, chopped }, weeks, saved, players, fcValues, nfl] = await Promise.all([
    seasonAuctions(leagueId, LAST_LEG, budget),
    seasonPoints(leagueId, LAST_LEG),
    savedWeeks(leagueId, profile.season, LAST_LEG),
    getAllPlayers(),
    getFCValues(fcFormatFromProfile(profile)).catch(() => ({}) as Awaited<ReturnType<typeof getFCValues>>),
    getNflState(),
  ]);
  // Sleeper's season start (2026: Wednesday Sep 9). Only right for the season
  // in progress, which is the only one this runs for.
  const start = (nfl as { season_start_date?: string }).season_start_date;
  const clock = start && (nfl as { season?: string }).season === profile.season ? weekClock(start) : null;
  const positionOf = (id: string) => {
    const p = players[id];
    return p?.position ?? p?.fantasy_positions?.[0] ?? null;
  };
  const nameOf = (id: string) => {
    const p = players[id];
    return p?.full_name ?? ([p?.first_name, p?.last_name].filter(Boolean).join(" ") || (p ? id : `DEF ${id}`));
  };

  const review = buildSeasonReview({
    myRosterId,
    teams: profile.teams,
    budget,
    weeks,
    chopped,
    auctions,
    cards: saved.map((s) => s.card),
    calls: saved.map((s) => s.call),
    positionOf,
    nameOf,
    playsFrom: (a) => (clock && a.at ? clock.weekAfter(a.at) : a.leg + 1),
    runWeekOf: (c) => (clock ? clock.weekAfter(Date.parse(c.savedAt)) : c.week),
  });

  const named = new Set<string>([
    ...review.buys.map((b) => b.playerId),
    ...review.hindsight.buys.map((b) => b.playerId),
    ...review.cardRoutes.flatMap((r) => r.buys.map((b) => b.playerId)),
  ]);
  const fc: Record<string, FcNow> = {};
  for (const id of named) {
    const v = fcValues[id];
    if (v) fc[id] = { value: v.value, overallRank: v.overallRank, positionRank: v.positionRank };
  }

  return {
    leagueId,
    leagueName: profile.name,
    season: profile.season,
    builtAt: new Date().toISOString(),
    emailedAt: null,
    review,
    fc,
    cardWeeks: saved.map((s) => s.card.week).sort((a, b) => a - b),
  };
}

export interface SeasonReviewRun {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  leagueId?: string;
  emailed?: boolean;
  applied?: string | null;
  error?: string;
}

/**
 * Once a season, when it is over for us. `force` rebuilds and re-saves an
 * existing review (and its lessons) without sending a second email; `dry`
 * builds and returns without saving or sending.
 */
export async function runSeasonReviewIfDue(options: { force?: boolean; dry?: boolean; leagueId?: string } = {}): Promise<SeasonReviewRun & { saved?: SavedSeasonReview }> {
  const { force = false, dry = false } = options;
  let leagueId = options.leagueId ?? "";
  try {
    if (!leagueId) {
      const guillotine = (await getMyLeagues()).filter((l) => l.type === "guillotine");
      if (!guillotine.length) return { ok: true, skipped: true, reason: "No guillotine league this season." };
      leagueId = guillotine[0].id;
    }
    const { over, myRosterId } = await seasonOverFor(leagueId);
    if (myRosterId === null) return { ok: true, skipped: true, reason: "Could not find our roster.", leagueId };
    if (!over && !force && !dry) return { ok: true, skipped: true, reason: "Still alive: the review waits for the chop or the end of the season.", leagueId };

    const league = await getLeague(leagueId);
    const season = profileFromSleeper(league).season;
    const existing = await readSeasonReview(leagueId, season);
    if (existing && !force && !dry) {
      return { ok: true, skipped: true, reason: `Already built ${existing.builtAt}.`, leagueId };
    }

    const saved = await buildSavedReview(leagueId, myRosterId);
    if (dry) return { ok: true, leagueId, saved, applied: saved.review.applied?.value ?? null };

    saved.emailedAt = existing?.emailedAt ?? null;
    await saveLessons({ fromSeason: season, fromLeague: leagueId, savedAt: saved.builtAt, applied: saved.review.applied });

    let emailed = false;
    if (!saved.emailedAt) {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://fantasy-hub-tan.vercel.app";
      const res = await sendEmail(seasonSubject(saved), renderSeasonEmail(saved, appUrl), `season-review:${leagueId}:${season}`);
      if (res.sent) {
        saved.emailedAt = new Date().toISOString();
        emailed = true;
      }
    }
    await redis.set(reviewKey(leagueId, season), saved);
    return { ok: true, leagueId, emailed, applied: saved.review.applied?.value ?? null };
  } catch (e) {
    return { ok: false, leagueId, error: e instanceof Error ? e.message : String(e) };
  }
}
