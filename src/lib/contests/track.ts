// Track mode for Jack's CFP pools: standings and chances against the real,
// locked field. Pure: give it the bracket config, our CFP data (win chances),
// the post-lock entry snapshot and the results so far.
//
// Chances: simulate every game still to play T times with our head-to-head
// win chances (prepared.win), score every real entry in every sim.
// - pFirst: entry holds or shares the top score (before any tiebreaker).
// - JLCS: Jack's place with ties settled by a coin flip across the tied group
//   (ESPN breaks them on total points; we don't model that), then JLCS event
//   points from jlcs.eventPoints, +10 when he finishes above Jingles.
// - Tailgate: dollars from cash.splitPayouts (top score splits pot - $50,
//   next score splits $50, everyone tied splits all).
// - Rooting: the same sims split by who wins an upcoming game.
//
//   const t = buildTrack({ config, data, snapshot, results, lessons, now });
//   t.pools[0].jack.pFirst

import { gameTeams, mulberry32, picksFromRecord, pointTable, prepareBracket, type PreparedBracket } from "./bracket";
import { splitPayouts } from "./cash";
import { eventPoints } from "./jlcs";
import { scoringInUse } from "./scoring";
import type { ContestConfig, ContestData } from "./types";
import type { JackLine, PoolId, Rooting, TrackEntry, TrackFile, TrackGame, TrackLesson, TrackPool } from "./track-types";

export interface SnapshotPool {
  id: PoolId;
  name: string;
  groupId: string;
  size: number;
  /** Tailgate: buy-in per person by entry count, and the runner-up prize. */
  fee?: number[];
  second?: number;
  entries: {
    id: string;
    name: string;
    owner: string;
    memberId: string;
    picks: Record<string, string>;
    tiebreak: number | null;
    complete: boolean;
  }[];
}

export interface Snapshot {
  snapshotAt: string;
  jackEntryIds: string[];
  jinglesEntryId: string | null;
  pools: SnapshotPool[];
}

export interface ResultIn {
  status: "final" | "live" | "scheduled";
  teams: [string | null, string | null] | null;
  score: [number, number] | null;
  winner: string | null;
  date: string | null;
}

export interface TrackInput {
  config: ContestConfig;
  data: ContestData;
  snapshot: Snapshot;
  /** By slot. Missing slots are scheduled. */
  results: Record<string, ResultIn>;
  resultsAt: string;
  lessons?: TrackLesson[];
  T?: number;
  seed?: number;
}

/** Pot for a cash pool: each person pays fee[k - 1] for k entries. */
export function cashPot(pool: SnapshotPool): number {
  const fee = pool.fee ?? [25, 40];
  const per = new Map<string, number>();
  for (const e of pool.entries) per.set(e.memberId, (per.get(e.memberId) ?? 0) + 1);
  let pot = 0;
  for (const k of per.values()) pot += fee[Math.min(k, fee.length) - 1];
  return pot;
}

const ROUND_NAME: Record<string, string> = { R1: "First round", QF: "Quarterfinal", SF: "Semifinal", F: "Title game" };
/** "First round", "Quarterfinal · Rose Bowl": ESPN's generic labels dropped. */
export function gameLabel(slot: string, label?: string): string {
  const round = ROUND_NAME[slot.split("-")[0]] ?? slot;
  return label && !/college football playoff/i.test(label) ? `${round} · ${label}` : round;
}

export function buildTrack(inp: TrackInput): TrackFile {
  const { config, data, snapshot, results } = inp;
  const T = inp.T ?? 20_000;
  const rand = mulberry32(inp.seed ?? 18);
  const p: PreparedBracket = prepareBracket(config.bracket, data);
  const { G, n } = p;
  const scoring = scoringInUse(data, config.scoring);
  const pts = pointTable(p, scoring);
  const idx = new Map(p.teams.map((t, i) => [t.id, i]));

  // Known winners (team index per game, -1 when not final).
  const known = new Int16Array(G).fill(-1);
  for (let g = 0; g < G; g++) {
    const w = results[p.slots[g]]?.winner;
    if (w && results[p.slots[g]]?.status === "final" && idx.has(w)) known[g] = idx.get(w)!;
  }

  // Teams in each game so far (from the bracket and known winners), and who is out.
  const teamsOf = (g: number): [number, number] | null => {
    const sides: number[] = [];
    for (let s = 0; s < 2; s++) {
      const f = p.feed[2 * g + s];
      if (f < 0) sides.push(-f - 1);
      else if (known[f] >= 0) sides.push(known[f]);
      else return null;
    }
    return [sides[0], sides[1]];
  };
  const out = new Set<number>();
  for (let g = 0; g < G; g++) {
    if (known[g] < 0) continue;
    const tg = teamsOf(g);
    if (tg) for (const t of tg) if (t !== known[g]) out.add(t);
  }

  // Simulate the rest.
  const outcomes = new Uint8Array(T * G);
  for (let t = 0; t < T; t++) {
    const at = t * G;
    for (let g = 0; g < G; g++) {
      if (known[g] >= 0) {
        outcomes[at + g] = known[g];
        continue;
      }
      const [a, b] = gameTeams(p, g, outcomes, at);
      outcomes[at + g] = rand() < p.win[a * n + b] ? a : b;
    }
  }

  // Games for display.
  const games: TrackGame[] = data.games.map((dg) => {
    const g = p.slots.indexOf(dg.slot);
    const r = results[dg.slot];
    const tg = teamsOf(g);
    const teams: [string | null, string | null] = tg ? [p.teams[tg[0]].id, p.teams[tg[1]].id] : [null, null];
    const ourChance: Record<string, number> = {};
    if (tg) {
      ourChance[p.teams[tg[0]].id] = p.win[tg[0] * n + tg[1]];
      ourChance[p.teams[tg[1]].id] = p.win[tg[1] * n + tg[0]];
    }
    // Score in our teams order.
    let score: [number, number] | null = null;
    if (r?.score && r.teams && tg) {
      const i0 = r.teams.indexOf(teams[0]);
      score = i0 === 1 ? [r.score[1], r.score[0]] : r.score;
    }
    return {
      slot: dg.slot,
      round: p.roundOf[g],
      label: gameLabel(dg.slot, dg.label),
      date: r?.date ?? dg.date,
      teams,
      status: r?.status ?? "scheduled",
      score,
      winner: known[g] >= 0 ? p.teams[known[g]].id : null,
      ourChance,
      points: pts[g * n + 0],
    };
  });

  // Upcoming games with both teams known, soonest first (max 4).
  const upcoming = games
    .map((gm, g) => ({ gm, g }))
    .filter(({ gm }) => gm.status !== "final" && gm.teams[0] && gm.teams[1])
    .sort((a, b) => String(a.gm.date).localeCompare(String(b.gm.date)))
    .slice(0, 4);

  const pools: TrackPool[] = snapshot.pools.map((sp) => {
    const E = sp.entries.length;
    const picks = sp.entries.map((e) => picksFromRecord(p, e.picks).picks);
    const has = sp.entries.map((e) => Object.keys(e.picks).length > 0);
    const mine = sp.entries.map((e) => snapshot.jackEntryIds.includes(e.id));
    const jing = sp.entries.findIndex((e) => e.id === snapshot.jinglesEntryId);
    const pot = sp.id === "tailgate" ? cashPot(sp) : 0;
    const second = sp.second ?? 50;

    // Current and max points.
    const cur = new Float64Array(E);
    const max = new Float64Array(E);
    for (let e = 0; e < E; e++) {
      if (!has[e]) continue;
      for (let g = 0; g < G; g++) {
        const pk = picks[e][g];
        if (known[g] >= 0) {
          if (pk === known[g]) cur[e] += pts[g * n + pk];
        } else if (!out.has(pk)) max[e] += pts[g * n + pk];
      }
      max[e] += cur[e];
    }

    // Sims.
    const first = new Float64Array(E);
    const jackVal = new Float64Array(T); // per sim: JLCS pFirst indicator or tailgate dollars
    let jFirst = 0;
    let jTop10 = 0;
    let jPts = 0;
    let jBeat = 0;
    let jCash = 0;
    let jSecond = 0;
    const sc = new Array<number>(E);
    for (let t = 0; t < T; t++) {
      const at = t * G;
      let top = -1;
      for (let e = 0; e < E; e++) {
        let s = 0;
        if (has[e]) for (let g = 0; g < G; g++) if (picks[e][g] === outcomes[at + g]) s += pts[g * n + outcomes[at + g]];
        sc[e] = has[e] ? s : -1;
        if (sc[e] > top) top = sc[e];
      }
      let jackTop = false;
      for (let e = 0; e < E; e++)
        if (sc[e] === top) {
          first[e]++;
          if (mine[e]) jackTop = true;
        }
      if (jackTop) jFirst++;
      if (sp.id === "jlcs") {
        jackVal[t] = jackTop ? 1 : 0;
        const me = sp.entries.findIndex((_, e) => mine[e]);
        if (me >= 0) {
          let above = 0;
          let tie = 0;
          for (let e = 0; e < E; e++) {
            if (e === me) continue;
            if (sc[e] > sc[me]) above++;
            else if (sc[e] === sc[me]) tie++;
          }
          const place = 1 + above + Math.floor(rand() * (tie + 1));
          const beat = jing < 0 ? false : sc[me] > sc[jing] || (sc[me] === sc[jing] && rand() < 0.5);
          if (beat) jBeat++;
          if (place <= 10) jTop10++;
          jPts += eventPoints({ place, fieldSize: E, beatJingles: beat });
        }
      } else {
        const pay = splitPayouts(sc.map((s) => Math.max(s, -1)), pot, second);
        let d = 0;
        let gotSecond = false;
        const secScore = Math.max(...sc.filter((s) => s < top), -Infinity);
        for (let e = 0; e < E; e++)
          if (mine[e]) {
            d += pay[e];
            if (sc[e] === secScore && sc[e] < top) gotSecond = true;
          }
        jackVal[t] = d;
        jCash += d;
        if (gotSecond) jSecond++;
      }
    }

    const order = [...Array(E).keys()].sort((a, b) => cur[b] - cur[a] || sp.entries[a].name.localeCompare(sp.entries[b].name));
    const entries: TrackEntry[] = order.map((e) => {
      const champ = sp.entries[e].picks.F ?? null;
      return {
        id: sp.entries[e].id,
        name: sp.entries[e].name,
        owner: sp.entries[e].owner,
        mine: mine[e],
        isJingles: e === jing,
        picks: sp.entries[e].picks,
        tiebreak: sp.entries[e].tiebreak,
        points: cur[e],
        maxPoints: max[e],
        rank: 1 + order.filter((o) => cur[o] > cur[e]).length,
        champion: champ,
        championAlive: champ != null && idx.has(champ) ? !out.has(idx.get(champ)!) : false,
        pFirst: first[e] / T,
      };
    });

    const jack: JackLine = { entryIds: sp.entries.filter((_, e) => mine[e]).map((e) => e.id), pFirst: jFirst / T };
    if (sp.id === "jlcs") Object.assign(jack, { pTop10: jTop10 / T, expEventPoints: jPts / T, pBeatJingles: jing < 0 ? undefined : jBeat / T });
    else Object.assign(jack, { cashEv: jCash / T, pSecond: jSecond / T });

    const rooting: Rooting[] = upcoming.map(({ gm }) => {
      const g = p.slots.indexOf(gm.slot);
      const [a, b] = [gm.teams[0]!, gm.teams[1]!];
      const ia = idx.get(a)!;
      let sa = 0;
      let na = 0;
      let sb = 0;
      let nb = 0;
      for (let t = 0; t < T; t++)
        if (outcomes[t * G + g] === ia) {
          sa += jackVal[t];
          na++;
        } else {
          sb += jackVal[t];
          nb++;
        }
      const va = na ? sa / na : 0;
      const vb = nb ? sb / nb : 0;
      return { slot: gm.slot, teams: [a, b], rootFor: va >= vb ? a : b, ifWins: { [a]: va, [b]: vb }, metric: sp.id === "jlcs" ? "pFirst" : "cashEv" };
    });

    const pickShares: Record<string, Record<string, number>> = {};
    const withPicks = sp.entries.filter((e) => Object.keys(e.picks).length > 0);
    for (const slot of p.slots) {
      const c: Record<string, number> = {};
      for (const e of withPicks) if (e.picks[slot]) c[e.picks[slot]] = (c[e.picks[slot]] ?? 0) + 1;
      for (const k of Object.keys(c)) c[k] = withPicks.length ? c[k] / withPicks.length : 0;
      pickShares[slot] = c;
    }

    return { id: sp.id, name: sp.name, size: E, entries, jack, rooting, pickShares };
  });

  const notes = [
    `Chances: ${T.toLocaleString("en-US")} simulations of the games left, using our win chances (80% betting market + 20% our model in the first round, title futures after). Ties for 1st count as a share, before ESPN's total-points tiebreaker.`,
    "JLCS event points: place or percentile table, whichever is higher, plus 10 for finishing above Jingles' bracket. Ties for a place are settled by a coin flip.",
    ...snapshot.pools
      .filter((sp) => sp.id === "tailgate")
      .map((sp) => `$25 pool pot $${cashPot(sp)}: $25 for one bracket, $40 for two, counted from the ${sp.entries.length} brackets in the group at lock. 2nd place gets $${sp.second ?? 50}.`),
  ];

  return {
    snapshotAt: snapshot.snapshotAt,
    resultsAt: inp.resultsAt,
    sims: T,
    teams: p.teams.map((t) => ({ id: t.id, abbr: t.abbr, name: t.name, seed: t.seed, ...(t.logo ? { logo: t.logo } : {}) })),
    games,
    pools,
    lessons: [...(inp.lessons ?? [])].sort((a, b) => b.date.localeCompare(a.date)),
    notes,
  };
}
