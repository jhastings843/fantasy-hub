// FIXTURE: placeholder CFP 2026-27 data so the /contests page can be built
// before Lane 1's real file (data/contests/cfp-2026.json) exists. Team ids,
// seeds, ratings, lines, totals and dates are made up. The six champion
// shares are the ESPN People's Bracket numbers from the Dec 16 2026 brief;
// every other share is left for the engine to estimate. Never show these
// numbers as real: data.fixture is true and the page must say so.

import type { ContestData } from "./types";

export const FIXTURE_CFP_2026: ContestData = {
  contestId: "jlcs-1-cfp-2026",
  fixture: true,
  locksAt: "2026-12-18T20:00:00-05:00",
  teams: [
    { id: "fx-uga", name: "Georgia (FIXTURE)", abbr: "UGA", seed: 1, rating: 24 },
    { id: "fx-osu", name: "Ohio State (FIXTURE)", abbr: "OSU", seed: 2, rating: 23 },
    { id: "fx-tex", name: "Texas (FIXTURE)", abbr: "TEX", seed: 3, rating: 19.5 },
    { id: "fx-utah", name: "Utah (FIXTURE)", abbr: "UTAH", seed: 4, rating: 17 },
    { id: "fx-nd", name: "Notre Dame (FIXTURE)", abbr: "ND", seed: 5, rating: 21.5 },
    { id: "fx-mia", name: "Miami (FIXTURE)", abbr: "MIA", seed: 6, rating: 18 },
    { id: "fx-ore", name: "Oregon (FIXTURE)", abbr: "ORE", seed: 7, rating: 19 },
    { id: "fx-ttu", name: "Texas Tech (FIXTURE)", abbr: "TTU", seed: 8, rating: 16 },
    { id: "fx-miss", name: "Ole Miss (FIXTURE)", abbr: "MISS", seed: 9, rating: 16.5 },
    { id: "fx-wake", name: "Wake Forest (FIXTURE)", abbr: "WAKE", seed: 10, rating: 12 },
    { id: "fx-ind", name: "Indiana (FIXTURE)", abbr: "IND", seed: 11, rating: 15 },
    { id: "fx-bsu", name: "Boise State (FIXTURE)", abbr: "BSU", seed: 12, rating: 9 },
  ],
  games: [
    { slot: "R1-8v9", date: "2026-12-18T20:00:00-05:00", label: "Campus site", teams: ["fx-ttu", "fx-miss"], marketTotal: 55.5 },
    { slot: "R1-5v12", date: "2026-12-19T12:00:00-05:00", label: "Campus site", teams: ["fx-nd", "fx-bsu"], marketTotal: 51.5 },
    { slot: "R1-7v10", date: "2026-12-19T16:00:00-05:00", label: "Campus site", teams: ["fx-ore", "fx-wake"], marketTotal: 54.5 },
    { slot: "R1-6v11", date: "2026-12-19T20:00:00-05:00", label: "Campus site", teams: ["fx-mia", "fx-ind"], marketTotal: 49.5 },
    { slot: "QF-1", date: "2027-01-01T17:00:00-05:00", label: "Rose Bowl", teams: ["fx-uga", null] },
    { slot: "QF-4", date: "2026-12-31T19:30:00-05:00", label: "Peach Bowl", teams: ["fx-utah", null] },
    { slot: "QF-2", date: "2027-01-01T20:45:00-05:00", label: "Sugar Bowl", teams: ["fx-osu", null] },
    { slot: "QF-3", date: "2027-01-01T13:00:00-05:00", label: "Fiesta Bowl", teams: ["fx-tex", null] },
    { slot: "SF-1", date: "2027-01-08T19:30:00-05:00", label: "Orange Bowl", teams: [null, null] },
    { slot: "SF-2", date: "2027-01-09T19:30:00-05:00", label: "Cotton Bowl", teams: [null, null] },
    { slot: "F", date: "2027-01-25T19:30:00-05:00", label: "National Championship", teams: [null, null] },
  ],
  sigma: 17.5,
  homeEdge: 2.5,
  matchups: [
    { a: "fx-ttu", b: "fx-miss", pA: 0.52, source: "FIXTURE market line" },
    { a: "fx-nd", b: "fx-bsu", pA: 0.86, source: "FIXTURE market line" },
  ],
  public: {
    source: "espn",
    fetchedAt: "2026-12-16T12:00:00-05:00",
    entries: null,
    champion: {
      "fx-uga": 0.6024,
      "fx-nd": 0.1256,
      "fx-utah": 0.0904,
      "fx-tex": 0.0439,
      "fx-mia": 0.0363,
      "fx-wake": 0.0275,
    },
    byGame: {
      "R1-8v9": { "fx-ttu": 0.48, "fx-miss": 0.52 },
    },
  },
  scoring: null,
  tiebreaker: {
    mean: 572,
    sd: 46,
    perGame: [
      { slot: "R1-8v9", total: 55.5, source: "FIXTURE" },
      { slot: "R1-5v12", total: 51.5, source: "FIXTURE" },
      { slot: "R1-7v10", total: 54.5, source: "FIXTURE" },
      { slot: "R1-6v11", total: 49.5, source: "FIXTURE" },
    ],
    source: "FIXTURE: about 52 points a game times 11, SD 14 a game",
  },
  jinglesPicks: null,
  sources: [{ label: "FIXTURE placeholder data (champion shares from the Dec 16 brief)" }],
  fetchedAt: "2026-12-16T12:00:00-05:00",
  notes: ["FIXTURE: replace with data/contests/cfp-2026.json from Lane 1."],
};
