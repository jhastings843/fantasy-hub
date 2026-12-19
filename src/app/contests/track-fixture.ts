import type { PoolId, TrackEntry, TrackFile, TrackGame, TrackPool, TrackTeam } from "@/lib/contests/track-types";

const field: [string, string, string][] = [
  ["61", "UGA", "Georgia"], ["254", "UTAH", "Utah"], ["87", "ND", "Notre Dame"],
  ["154", "WAKE", "Wake Forest"], ["251", "TEX", "Texas"], ["2633", "TENN", "Tennessee"],
  ["2390", "MIA", "Miami"], ["252", "BYU", "BYU"], ["84", "IU", "Indiana"],
  ["2641", "TTU", "Texas Tech"], ["2294", "IOWA", "Iowa"], ["68", "BOIS", "Boise State"],
];
const teams: TrackTeam[] = field.map(([id, abbr, name], i) => ({ id, abbr, name, seed: i + 1 }));
const id = (seed: number) => teams[seed - 1].id;

function game(slot: string, round: number, date: string, a?: number, b?: number, chance?: number): TrackGame {
  const final = slot === "R1-8v9";
  const live = slot === "R1-5v12";
  return {
    slot, round, date: date + ":00-05:00", points: [75, 75, 150, 300][round],
    teams: [a ? id(a) : null, b ? id(b) : null],
    status: final ? "final" : live ? "live" : "scheduled",
    winner: final ? id(8) : null,
    score: final ? [27, 24] : live ? [14, 10] : null,
    ourChance: a && b && chance ? { [id(a)]: chance, [id(b)]: 1 - chance } : {},
  };
}

const games = [
  game("R1-8v9", 0, "2026-12-18T20:00", 8, 9, 0.51),
  game("R1-5v12", 0, "2026-12-19T12:00", 5, 12, 0.81),
  game("R1-7v10", 0, "2026-12-19T16:00", 7, 10, 0.62),
  game("R1-6v11", 0, "2026-12-19T20:00", 6, 11, 0.68),
  game("QF-1", 1, "2026-12-31T19:30", 1, 8, 0.78),
  game("QF-4", 1, "2027-01-01T13:00", 4),
  game("QF-2", 1, "2027-01-01T17:00", 2),
  game("QF-3", 1, "2027-01-01T21:00", 3),
  game("SF-1", 2, "2027-01-14T19:30"),
  game("SF-2", 2, "2027-01-15T19:30"),
  game("F", 3, "2027-01-25T19:30"),
];

const first = ["Alex", "Blair", "Cam", "Drew", "Erin", "Finn", "Gabe", "Harper", "Izzy", "Jules", "Kai"];
const last = ["Banks", "Cole", "Davis", "Ellis", "Ford", "Green", "Hill", "Kent", "Long", "Reed"];
const names = ["Fourth & Long", "Bowl Patrol", "No Punt Club", "Red Zone", "Saturday Special", "The Hail Mary"];

function pool(poolId: PoolId, size: number): TrackPool {
  const cash = poolId === "tailgate";
  // Repeatable picks, with each round drawn from the prior round's winners.
  let state = cash ? 971 : 314;
  function pick(a: number, b: number, probability: number) {
    state = (state * 16807) % 2147483647;
    return state / 2147483647 < probability ? a : b;
  }

  const entries = Array.from({ length: size }, (_, i): TrackEntry => {
    const mine = i === 0 || (cash && i === 1);
    const isJingles = !cash && i === 1;
    const owner = mine ? "Jack H" : isJingles ? "Jingles" : first[i % first.length] + " " + last[Math.floor(i / first.length)];
    const r = [pick(8, 9, .42), pick(5, 12, .93), pick(7, 10, .74), pick(6, 11, .76)];
    const q = [1, 4, 2, 3].map((seed, j) => pick(seed, r[j], [.94, .32, .55, .81][j]));
    const s = [pick(q[0], q[1], .82), pick(q[2], q[3], .34)];
    const seeds = mine
      ? [8, 5, 7, 6, 1, 5, 7, 3, 5, 3, i === 0 ? 3 : 5]
      : isJingles ? [9, 5, 7, 6, 1, 5, 2, 3, 1, 3, 1]
      : [...r, ...q, ...s, pick(s[0], s[1], .74)];
    const points = seeds[0] === 8 ? 75 : 0;
    const champion = id(seeds[10]);
    return {
      id: poolId + i, mine, isJingles, owner,
      name: mine ? `Jack's ${i === 0 ? "1st" : "2nd"} Bracket` : isJingles ? "Jingles" : `${names[i % names.length]} (${owner})`,
      picks: Object.fromEntries(games.map((g, j) => [g.slot, id(seeds[j])])),
      tiebreak: cash ? null : 551 + i % 31,
      points, rank: 1, champion, championAlive: champion !== id(9),
      maxPoints: games.reduce((sum, g, j) => sum + (seeds[j] === 9 ? 0 : g.points), 0),
      pFirst: champion === id(9) ? 0 : mine ? (cash ? [0.086, 0.065][i] : .023) : .5 + pick(1, 0, .4),
    };
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, "en"));

  const pFirst = cash ? .151 : .023;
  const weight = entries.reduce((sum, e) => sum + (e.mine ? 0 : e.pFirst), 0);
  const pickShares: TrackPool["pickShares"] = {};
  for (const g of games) pickShares[g.slot] = {};
  entries.forEach((entry) => {
    entry.rank = entries.findIndex(e => e.points === entry.points) + 1;
    if (!entry.mine) entry.pFirst *= (1 - pFirst) / weight;
    for (const [slot, team] of Object.entries(entry.picks)) {
      const shares = pickShares[slot];
      shares[team] = (shares[team] ?? 0) + 1 / size;
    }
    entry.owner = entry.owner.split(" ").map((part, j) => j ? part[0] : part).join(" ");
  });

  const outcomes = cash ? [[65, 14], [62, 44], [52, 62], [51, 70]] : [[.027, .006], [.028, .015], [.021, .027], [.018, .041]];
  return {
    id: poolId, name: cash ? "$25 tailgate pool" : "JLCS Event #1", size, entries, pickShares,
    jack: {
      entryIds: entries.filter(e => e.mine).map(e => e.id), pFirst,
      ...(cash ? { cashEv: 55.30, pSecond: .127 } : { pTop10: .182, expEventPoints: 36.8, pBeatJingles: .611 }),
    },
    rooting: outcomes.map(([left, right], i) => {
      const { slot, teams } = games[i + 1];
      const [a, b] = teams as [string, string];
      return { slot, teams: [a, b], rootFor: left > right ? a : b, metric: cash ? "cashEv" : "pFirst", ifWins: { [a]: left, [b]: right } };
    }),
  };
}

export const TRACK_FIXTURE: TrackFile = {
  snapshotAt: "2026-12-18T20:05:00-05:00", resultsAt: "2026-12-19T13:12:00-05:00", sims: 50000,
  teams, games, pools: [pool("jlcs", 107), pool("tailgate", 20)],
  lessons: [
    { date: "2026-12-19", slot: "R1-8v9", text: "Both brackets picked BYU. The three-point win put Jack ahead of Jingles by 75 points." },
    { date: "2026-12-18", slot: null, text: "Both brackets have Texas in the final. A Boise State upset would hurt both entries in the cash pool." },
  ],
  notes: ["First-place chances include ties before the JLCS tiebreaker.", "The tailgate pool splits ties. Cash EV is the expected payout before entry fees."],
};
