import type { GuillotineLearning } from "./learn-build";
// Shared shapes for the FAAB advisor.

import type { Phase, BudgetPlan } from "./budget";
import type { ChopLineResult, PostureCall, TeamRisk } from "./chop-line";
import type { MarketModel, Tier } from "./market";
import type { SeasonOutlook } from "./outlook";
import type { LastWeek } from "./results";
import type { Fragility } from "./fragility";
import type { ProjectedClaim } from "./room-claims";

/**
 * The field after the room's likely claims, against the field as it stands.
 *
 * `risk` and the posture are drawn against the claimed field, because that is
 * the one that plays on Sunday. `before` keeps the as-is numbers so the email
 * can say how much the overnight claims moved things.
 */
export interface RoomOutlook {
  claims: ProjectedClaim[];
  before: { rank: number | null; chopProbability: number | null };
}

/** A player with everything the advisor needs to price him. */
export interface PoolPlayer {
  playerId: string;
  name: string;
  position: string;
  team: string | null;
  /** Projected points this week under the league's own scoring. */
  weekPoints: number;
  /** Average projected points per remaining week, same scoring. */
  rosPoints: number;
  /**
   * His status when it is anything other than active: the one availability.ts
   * landed on after crossing Sleeper with ESPN, so the card prints what the
   * price used.
   */
  injuryStatus: string | null;
  /** Sleeper's own tag, which is what decides IR slot eligibility. */
  sleeperStatus?: string | null;
  /** NFL weeks he misses from this one on, from ESPN's return date (injury-timeline.ts). */
  weeksOut?: number;
  /**
   * The chance he is in the lineup on Sunday, 0 to 1, crossed from Sleeper's
   * tag, ESPN's report and whether Sleeper still projects him. Absent means
   * nobody looked, which reads as available.
   */
  plays?: number;
  /** Set when the sources disagreed, so the card can say which way. */
  statusDisputed?: string | null;
  /** The beat note behind the status, where there is one. */
  statusNote?: string | null;
  /** The player's next bye, when it falls inside the horizon we care about. */
  byeWeek: number | null;
  /** True when this player came off the roster chopped this week. */
  fromChoppedRoster: boolean;
}

export interface BidTarget {
  player: PoolPlayer;
  tier: Tier;
  /** Points this player adds to your STARTING lineup, not his projection. */
  weekGain: number;
  /** The starter he would replace, when he replaces one. */
  displaces: { playerId: string; name: string; points: number } | null;
  slot: string | null;
  /** Submit this number. */
  bid: number;
  /** Never go past this number on this player. */
  walkAway: number;
  /** What the model expects the winning bid to be. */
  marketExpected: number;
  reason: string;
}

export interface BidChain {
  /** The hole this chain fills, in plain words. */
  need: string;
  /**
   * Every claim in a chain drops the same player, which makes them mutually
   * exclusive. Winning the first cancels the rest.
   */
  drop: { playerId: string; name: string } | null;
  targets: BidTarget[];
}

export interface BidCard {
  chains: BidChain[];
  /** Worst case if every claim you submit happens to win. */
  maxPossibleSpend: number;
  weeklyCap: number;
  /** True when the honest answer is to bid nothing meaningful. */
  sitOut: boolean;
  summary: string;
  /**
   * Starters that more than one chain plans to replace. Winning both claims is
   * legal and the drops differ, but the second upgrade is worth less than its
   * stated gain, because the first one already took that slot.
   */
  sharedDisplacement: string[];
}

export type ReportState =
  | "ok"
  | "not_guillotine"
  | "pre_draft"
  | "no_projections"
  /** Our own roster was chopped: nothing left to bid for. */
  | "eliminated";

export interface Wallet {
  rosterId: number;
  name: string;
  isMine: boolean;
  remaining: number;
}

export interface WeeklyFaabReport {
  state: ReportState;
  /** Set when state is anything but ok: why there is no advice. */
  message?: string;

  league: {
    id: string;
    name: string;
    season: string;
    teams: number;
    teamsAlive: number;
    budget: number;
    scoringNotes: string[];
    tradesDisabled: boolean;
  };
  week: number;
  generatedAt: string;

  posture: PostureCall;
  phase: Phase;
  risk: ChopLineResult;
  /** Absent on a fallback report. */
  roomOutlook?: RoomOutlook;
  /** The field, most at risk first. */
  field: TeamRisk[];

  me: {
    rosterId: number;
    name: string;
    faabRemaining: number;
    projected: number;
    starters: { slot: string; name: string; points: number; injuryStatus: string | null }[];
    weakSlots: string[];
    byeAlerts: string[];
    /** How last week actually went. Null before the first week is played. */
    lastWeek: LastWeek | null;
    /** How close the roster is to a bad week, looking forward. */
    fragility: Fragility;
  };

  budget: BudgetPlan;
  /** The same pacing rules, projected forward instead of asserted weekly. */
  season: SeasonOutlook;
  /** Every living team's FAAB, richest first. Who can outbid you, by name. */
  wallets: Wallet[];
  market: MarketModel;
  card: BidCard;
  /** What the room's record has taught us. Absent when it could not be read. */
  learning?: GuillotineLearning;

  /** Anything the report wants to caveat about its own inputs. */
  caveats: string[];
}
