// The shapes the contest engine reads (src/lib/contests). Pure types, no
// server imports. Lane 1 (data) writes ContestData; the engine and the
// /contests page read it.
//
// Two halves:
// - BracketConfig: the bracket's structure, by seed. Fixed per contest
//   (cfp.ts holds the 2026-27 CFP one).
// - ContestData: this year's teams, our win chances, the public's picks,
//   scoring, tiebreaker inputs, Jingles' entry, and where each number came from.

/* ---------------------------------------------------------------- structure */

/** Where one side of a game comes from: a seeded team (first game or a bye), or the winner of an earlier game. */
export type BracketSide = { seed: number } | { winnerOf: string };

export interface BracketGameConfig {
  /** Stable id for the game, used everywhere picks are stored ("R1-5v12", "QF-1", "SF-1", "F"). */
  slot: string;
  /** 0 = first round. Points per round come from the scoring table. */
  round: number;
  sides: [BracketSide, BracketSide];
  /** True when side 0 hosts (CFP first round: the higher seed's campus). Otherwise neutral. */
  sideZeroHome?: boolean;
}

export interface BracketConfig {
  id: string;
  label: string;
  /** Round names, index = round ("First round", "Quarterfinals", ...). */
  rounds: string[];
  /** Games in play order: every feeder game is listed before the game it feeds. The last game is the title game. */
  games: BracketGameConfig[];
}

/* ---------------------------------------------------------------- scoring */

export interface ScoringConfig {
  /** Short id ("espn-cfp-2026", "default-doubling"). */
  id: string;
  label: string;
  /** Points for a correct pick in each round, index = round. */
  perRound: number[];
  /** Add the winner's seed to each correct pick (upset-bonus pools). Default false. */
  seedBonus?: boolean;
  /** True only when the table was read off the contest's own rules page. */
  verified: boolean;
  /** Where the table came from (a URL or "engine default"). */
  source: string;
}

/** How a pool breaks ties in bracket points. */
export interface TiebreakerConfig {
  /** "closest": nearest to the real number, over or under. "closest-under": nearest without going over. */
  rule: "closest" | "closest-under";
  /** What is being guessed ("Total points in all 11 games"). */
  label: string;
}

/* ---------------------------------------------------------------- data */

export interface ContestTeam {
  /** ESPN team id. */
  id: string;
  name: string;
  abbr: string;
  /** Contest seed (1 = top seed). Each seed appears once. */
  seed: number;
  /**
   * Neutral-field strength in points over an average FBS team. P(A beats B)
   * = phi((A.rating - B.rating + home edge) / sigma) unless a matchup override says otherwise.
   */
  rating: number;
  logo?: string;
}

/** A game as it stands today: the date and any teams already known. */
export interface ContestGameData {
  slot: string;
  /** Kickoff, ISO 8601 with offset. Null when not scheduled yet. */
  date: string | null;
  /** Bowl or site ("Cotton Bowl", "Campus site"). */
  label?: string;
  /** Team ids on each side once known (first-round games are known from the start). */
  teams?: [string | null, string | null];
  /** Market total points for this game when posted (tiebreaker input). */
  marketTotal?: number | null;
  /** Final winner's team id once the game is played. */
  winner?: string | null;
}

/**
 * Our chance one team beats another, when known better than the ratings say
 * (a market moneyline blended with our model). Applies to that pair wherever
 * they would meet; in a single-elimination bracket a pair meets at most once.
 */
export interface MatchupProb {
  a: string;
  b: string;
  /** Chance a beats b, site included. */
  pA: number;
  source?: string;
}

export interface PublicShares {
  /** "espn" when read off ESPN's challenge, "estimate" when we made it up. */
  source: "espn" | "yahoo" | "estimate" | string;
  /** When the shares were read. */
  fetchedAt: string | null;
  /** Brackets in the public pool the shares come from, if shown. */
  entries?: number | null;
  /** Share of brackets picking each team (by id) to win the title, 0..1. Teams missing are estimated. */
  champion: Record<string, number>;
  /**
   * Per game (by slot), the share of brackets picking each team to win that
   * game, 0..1 (ESPN's People's Bracket). Missing games or teams are estimated.
   */
  byGame?: Record<string, Record<string, number>>;
}

export interface TiebreakerInputs {
  /** Expected value of the tiebreak number (e.g. total points over all 11 games). */
  mean: number;
  /** Standard deviation of that number. */
  sd: number;
  /** Per-game expected totals behind the mean, for display. */
  perGame?: { slot: string; total: number; source: string }[];
  source: string;
}

export interface RivalEntry {
  /** Picks by game slot: the team id picked to win it. */
  picks: Record<string, string>;
  /** Their tiebreaker guess, if known. */
  tiebreak?: number | null;
  /** True when this is his posted official entry; false when we predicted it from his picks emails. */
  official: boolean;
  source: string;
}

export interface SourceNote {
  label: string;
  url?: string;
  fetchedAt?: string;
}

export interface ContestData {
  /** Matches ContestConfig.id ("jlcs-1-cfp-2026"). */
  contestId: string;
  /** True for placeholder data. The page must say so. */
  fixture?: boolean;
  /** Entries lock (first kickoff), ISO 8601. */
  locksAt: string;
  teams: ContestTeam[];
  games: ContestGameData[];
  /** Margin SD for the ratings formula (CFB model uses 17.5). */
  sigma: number;
  /** Home edge in points for games with a host (CFP first round). */
  homeEdge: number;
  /** Explicit win chances where the market knows better than the ratings. */
  matchups: MatchupProb[];
  public: PublicShares;
  /** The contest's real scoring once read off its rules page; null = use the config default (unverified). */
  scoring: ScoringConfig | null;
  tiebreaker: TiebreakerInputs;
  /** Jingles' entry (official, or predicted from his emails), or null when unknown. */
  jinglesPicks: RivalEntry | null;
  sources: SourceNote[];
  fetchedAt: string;
  notes?: string[];
}

/** A contest: its bracket, default scoring, and how it pays out in JLCS terms. */
export interface ContestConfig {
  id: string;
  name: string;
  bracket: BracketConfig;
  /** Used when ContestData.scoring is null. */
  scoring: ScoringConfig;
  tiebreaker: TiebreakerConfig;
  /** JLCS event number and Major flag; null for a contest outside JLCS. */
  jlcs: { event: number; major: boolean } | null;
  /** Default field size; an estimate until the group's entry count is known. */
  defaultFieldSize: number;
}
