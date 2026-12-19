// Track mode: the contract between the tracker (src/lib/contests/track.ts,
// fed by the post-lock entry snapshot and ESPN results) and the Live panel
// on /contests (src/app/contests/TrackPanel.tsx). Pure types.
//
// After brackets lock, every entry in Jack's two CFP pools is known, so
// standings and chances are figured against the real field, not a sampled
// public. Chances come from simulating the games still to play with our win
// chances (ContestData.matchups / ratings).

export type PoolId = "jlcs" | "tailgate";

export interface TrackTeam {
  id: string;
  abbr: string;
  name: string;
  seed: number;
  logo?: string;
}

export interface TrackGame {
  /** "R1-8v9", "QF-1", ..., "F". */
  slot: string;
  /** 0 = first round, 1 = quarterfinals, 2 = semifinals, 3 = title game. */
  round: number;
  label?: string;
  /** Kickoff ISO, or null when not set. */
  date: string | null;
  /** Team ids once known. */
  teams: [string | null, string | null];
  status: "final" | "live" | "scheduled";
  /** Score in teams order, when live or final. */
  score: [number, number] | null;
  winner: string | null;
  /** Our chance each team wins this game, before kickoff (team id -> 0..1). Empty until both teams are known. */
  ourChance: Record<string, number>;
  /** Points a correct pick of this game is worth. */
  points: number;
}

export interface TrackEntry {
  id: string;
  /** Bracket name as entered ("Jack's 1st Bracket"). */
  name: string;
  /** Owner's display name ("Jack H"). */
  owner: string;
  /** One of Jack's brackets. */
  mine: boolean;
  /** Jingles' own entry (JLCS only). */
  isJingles: boolean;
  /** Picks by slot: team id picked to win. */
  picks: Record<string, string>;
  tiebreak: number | null;
  points: number;
  /** Points if every pick still alive comes in. */
  maxPoints: number;
  /** 1-based, ties share a rank. */
  rank: number;
  /** Champion pick (team id) and whether that team is still alive. */
  champion: string | null;
  championAlive: boolean;
  /** Chance this entry finishes alone or shares 1st (ties counted as shares, before any tiebreaker). */
  pFirst: number;
}

export interface JackLine {
  /** Jack's entry ids in this pool. */
  entryIds: string[];
  /** P(one of Jack's entries holds or shares 1st). */
  pFirst: number;
  /** JLCS only: chance of a top-10 finish and expected JLCS event points (place / percentile table, Beat Jingles bonus included). */
  pTop10?: number;
  expEventPoints?: number;
  /** JLCS only: chance Jack finishes above Jingles. */
  pBeatJingles?: number;
  /** Tailgate only: expected dollars back (pot split rules) and chance of the $50 runner-up prize. */
  cashEv?: number;
  pSecond?: number;
}

/** What each result of an upcoming game does to Jack's main number in a pool. */
export interface Rooting {
  slot: string;
  teams: [string, string];
  /** Team Jack should root for (bigger main number). */
  rootFor: string;
  /** Jack's main number if each team wins (team id -> value): P(1st) for JLCS, cash EV for tailgate. */
  ifWins: Record<string, number>;
  /** "pFirst" or "cashEv", so the panel can format it. */
  metric: "pFirst" | "cashEv";
}

export interface TrackPool {
  id: PoolId;
  name: string;
  size: number;
  /** Sorted by rank, then name. */
  entries: TrackEntry[];
  jack: JackLine;
  /** Next unplayed games with both teams known, soonest first. */
  rooting: Rooting[];
  /** Pool's pick share per slot (slot -> team id -> 0..1), from the real entries. */
  pickShares: Record<string, Record<string, number>>;
}

export interface TrackLesson {
  /** ISO date. */
  date: string;
  /** Game slot it's about, or null for pool-wide. */
  slot: string | null;
  text: string;
}

export interface TrackFile {
  /** When entries were pulled (after lock). */
  snapshotAt: string;
  /** When results were last read. */
  resultsAt: string;
  /** Sims behind the chances. */
  sims: number;
  teams: TrackTeam[];
  games: TrackGame[];
  pools: TrackPool[];
  /** What we learned, newest first (written by hand or by the review script after each round). */
  lessons: TrackLesson[];
  notes: string[];
}
