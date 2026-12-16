// JLCS (Jingles Labs Championship Series, 2027 season) points and schedule.
// Source: Jingles Labs, "INTRODUCING THE 2027 JLCS", Dec 15 2026
// (jingleslabs.com/p/introducing-the-2027-jlcs). Pure.
//
// Per event: the higher of a fixed place score and a percentile score. Majors
// multiply that by 1.25; finishing ahead of Jingles' own entry adds +10 after
// the multiplier. Season standing = best 4 event scores. Every event winner
// makes the 16-person Finals.

/** Place score for places 1..10 (index 0 = 1st). Below 10th the place table gives only the entry floor. */
export const PLACE_POINTS = [100, 85, 75, 65, 65, 55, 55, 55, 55, 55] as const;
/** Percentile score: finish in the top `top` share of the field. Checked best first. */
export const PERCENTILE_POINTS = [
  { top: 0.1, points: 45 },
  { top: 0.25, points: 30 },
  { top: 0.5, points: 15 },
] as const;
/** Every valid entry. */
export const ENTRY_POINTS = 5;
export const MAJOR_MULTIPLIER = 1.25;
export const BEAT_JINGLES_BONUS = 10;
export const FINALS_SIZE = 16;
export const BEST_OF = 4;

/** Last place (1-based) that counts as "top x" of a field of n: place / n <= x. */
export const topCut = (fieldSize: number, top: number) => Math.floor(fieldSize * top + 1e-9);

/**
 * Base event points for a finishing place (1-based) in a field of n entries,
 * before the Major multiplier and the Beat Jingles bonus: the higher of the
 * place score and the percentile score.
 *
 *   basePoints(1, 300)  -> 100
 *   basePoints(11, 300) -> 45   (place table gives 5; 11th of 300 is top 10%)
 *   basePoints(80, 300) -> 15   (top 26.7%: top 50%)
 *   basePoints(6, 20)   -> 55   (place 55 beats the top-50% 15)
 */
export function basePoints(place: number, fieldSize: number): number {
  const byPlace = place >= 1 && place <= PLACE_POINTS.length ? PLACE_POINTS[place - 1] : ENTRY_POINTS;
  let byPct = ENTRY_POINTS;
  for (const t of PERCENTILE_POINTS)
    if (place <= topCut(fieldSize, t.top)) {
      byPct = t.points;
      break;
    }
  return Math.max(byPlace, byPct);
}

/**
 * Final event points: base * 1.25 on a Major, then +10 for beating Jingles.
 *
 *   eventPoints({ place: 1, fieldSize: 300, major: true })                    -> 125
 *   eventPoints({ place: 1, fieldSize: 300, major: true, beatJingles: true }) -> 135
 *   eventPoints({ place: 7, fieldSize: 300, beatJingles: true })              -> 65
 */
export function eventPoints(x: { place: number; fieldSize: number; major?: boolean; beatJingles?: boolean }): number {
  const base = basePoints(x.place, x.fieldSize) * (x.major ? MAJOR_MULTIPLIER : 1);
  return base + (x.beatJingles ? BEAT_JINGLES_BONUS : 0);
}

/**
 * Season standing: the best 4 event scores.
 *
 *   bestFour([80, 60, 105, 30, 95, 50, 110])      -> { total: 390, counted: [110, 105, 95, 80] }
 *   bestFour([80, 60, 105, 30, 95, 50, 110, 100]) -> { total: 410, counted: [110, 105, 100, 95] }
 */
export function bestFour(scores: (number | null | undefined)[]): { total: number; counted: number[] } {
  const counted = scores
    .filter((s): s is number => typeof s === "number" && Number.isFinite(s))
    .sort((a, b) => b - a)
    .slice(0, BEST_OF);
  return { total: counted.reduce((a, b) => a + b, 0), counted };
}

/**
 * The base-points step function as breakpoints, for expected-value math:
 * base(place) = ENTRY_POINTS + sum of `drop` over breakpoints with place <= `place`.
 * Base points never rise as place gets worse, so this is exact.
 *
 *   pointSteps(300) -> [{ place: 1, drop: 15 }, { place: 2, drop: 10 }, { place: 3, drop: 10 },
 *                       { place: 5, drop: 10 }, { place: 10, drop: 10 }, { place: 30, drop: 15 },
 *                       { place: 75, drop: 15 }, { place: 150, drop: 10 }]
 */
export function pointSteps(fieldSize: number): { place: number; drop: number }[] {
  const last = Math.min(fieldSize, Math.max(PLACE_POINTS.length, topCut(fieldSize, PERCENTILE_POINTS[PERCENTILE_POINTS.length - 1].top)));
  const out: { place: number; drop: number }[] = [];
  for (let k = 1; k <= last; k++) {
    const d = basePoints(k, fieldSize) - (k + 1 > fieldSize ? ENTRY_POINTS : basePoints(k + 1, fieldSize));
    if (d > 0) out.push({ place: k, drop: d });
  }
  return out;
}

/* ---------------------------------------------------------------- schedule */

export interface JlcsEvent {
  n: number;
  name: string;
  /** Dates as Jingles wrote them. */
  when: string;
  /** First day, ISO date, when a day was given. */
  start: string | null;
  end: string | null;
  major: boolean;
  /** Last Chance Qualifier: top 3 unqualified make the Finals. */
  lastChance?: boolean;
  /** How it locks, when known. */
  lock: string | null;
  /** Lock time, ISO 8601, once known. */
  locksAt: string | null;
  /** Platform and group, once posted. */
  platform?: string;
  /** Cash to the top eligible paid Lab Rat. */
  labRatCash: number;
}

/** The 2027 JLCS regular season (from the Dec 15 2026 post). Lock times beyond Event #1 are not posted yet. */
export const JLCS_EVENTS: JlcsEvent[] = [
  {
    n: 1,
    name: "College Football Playoff",
    when: "Dec 18, 2026 to Jan 25, 2027",
    start: "2026-12-18",
    end: "2027-01-25",
    major: false,
    lock: "First CFP kickoff, Dec 18",
    // Kickoff time is not in the post; Lane 1 sets ContestData.locksAt from ESPN.
    locksAt: null,
    platform: 'ESPN CFP Bracket Challenge, group "JLCS Event #1", password Jingles',
    labRatCash: 250,
  },
  { n: 2, name: "NFL Playoffs", when: "Jan 16 to Feb 14, 2027", start: "2027-01-16", end: "2027-02-14", major: true, lock: null, locksAt: null, labRatCash: 500 },
  { n: 3, name: "March Madness", when: "Mar 16 to Apr 5, 2027", start: "2027-03-16", end: "2027-04-05", major: false, lock: null, locksAt: null, labRatCash: 250 },
  { n: 4, name: "The Masters", when: "Apr 8 to Apr 11, 2027", start: "2027-04-08", end: "2027-04-11", major: false, lock: null, locksAt: null, labRatCash: 250 },
  { n: 5, name: "NBA and NHL Playoffs (the NBHL)", when: "Mid-April through June 2027", start: null, end: null, major: true, lock: null, locksAt: null, labRatCash: 500 },
  { n: 6, name: "FIFA Women's World Cup", when: "Jun 24 to Jul 25, 2027", start: "2027-06-24", end: "2027-07-25", major: false, lock: null, locksAt: null, labRatCash: 250 },
  { n: 7, name: "MLB Home Run Derby", when: "Jul 12, 2027", start: "2027-07-12", end: "2027-07-12", major: false, lock: null, locksAt: null, labRatCash: 250 },
  { n: 8, name: "UFC (August card)", when: "August 2027", start: null, end: null, major: false, lock: null, locksAt: null, labRatCash: 250 },
  { n: 9, name: "US Open Tennis", when: "Late August through September 2027", start: null, end: null, major: false, lock: null, locksAt: null, labRatCash: 250 },
  {
    n: 10,
    name: "MLB Playoffs",
    when: "Late September through October 2027",
    start: null,
    end: null,
    major: true,
    lastChance: true,
    lock: null,
    locksAt: null,
    labRatCash: 500,
  },
];

/** Season prizes (cash only to eligible paid Lab Rats). */
export const JLCS_PRIZES = {
  perEvent: "Top eligible Lab Rat: $250 a normal event, $500 a Major. 1st overall: 2 free months; 2nd: 1 free month.",
  finals: [
    { place: "Champion", cash: 750, other: "The Jingle Belt, 1 year of Jingles Labs" },
    { place: "Runner-up", cash: 350, other: "6 months of Jingles Labs" },
    { place: "3rd", cash: 100, other: "3 months of Jingles Labs" },
  ],
  regularSeasonChamp: { cash: 200, other: "3 months of Jingles Labs" },
  finalsWhen: "Thanksgiving week 2027",
} as const;
