// Jack's JLCS event scores, typed in by hand as each event finishes.
// Key = event number (1 to 10). Value = the JLCS points the event paid
// (Major multiplier and Beat Jingles bonus included), or null if not played yet.
//
// Examples:
//   Won Event #1 (CFP, not a Major) and beat Jingles:  1: 110   (100 + 10)
//   Top 10% at Event #2 (NFL, a Major), lost to Jingles:  2: 56.25 (45 x 1.25)
//   Top 50% at Event #3, beat Jingles:                  3: 25    (15 + 10)
//   Skipped an event or it hasn't happened:             leave it null
//
// The season card adds the best 4 with bestFour() from src/lib/contests.

export const JACK_SCORES: Record<number, number | null> = {
  1: null,
  2: null,
  3: null,
  4: null,
  5: null,
  6: null,
  7: null,
  8: null,
  9: null,
  10: null,
};
