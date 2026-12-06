// Read-only: would a cutoff on DraftKings' price make Anytime TD more money?
// (Jack, 2026-12-06: "anything above +1500 or longer than +2000 ... is there a
// cutoff where we would actually profit more"). Every graded game, 1u flat at
// DK's price, for the live slice (every value bet) and the staking rule
// (edge 5+). In-sample: a cutoff only counts if it holds in BOTH halves.
//   npx tsx --tsconfig scripts/tsconfig.json --env-file=.env.local scripts/attd-price-cap-backtest.mts
import { getRedis } from "../src/lib/redis/client";
import { attdGraded } from "../src/lib/models/nfl/ftd-store";
import { implied, payout } from "../src/lib/props/parse";

const client = getRedis() as unknown as { [k: string]: unknown };
for (const m of ["set", "hset", "hsetnx", "hdel", "del", "rpush", "lpush", "sadd", "srem", "expire", "incr", "zadd", "eval", "evalsha", "setnx", "mset"]) Object.defineProperty(client, m, { value: () => { throw new Error(`read-only: ${m}`); } });

const games = await attdGraded(2026);
const etDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
type B = { day: string; net: number; price: number; gap: number; p: number };
const all: B[] = games.flatMap((g) =>
  g.rows.flatMap((r): B[] => {
    const t = g.result[r.key];
    if (r.dk === undefined || t === null || t === undefined || !(r.anytime > implied(r.dk))) return [];
    return [{ day: etDay(g.at), net: t > 0 ? payout(r.dk) : -1, price: r.dk, gap: r.anytime - implied(r.dk), p: r.anytime }];
  }),
);
const days = [...new Set(all.map((x) => x.day))].sort();
const mid = days[Math.floor(days.length / 2)];
const stats = (rows: B[]) => {
  const n = rows.length;
  const units = rows.reduce((a, r) => a + r.net, 0);
  const mean = n ? units / n : 0;
  const sd = n > 1 ? Math.sqrt(rows.reduce((a, r) => a + (r.net - mean) ** 2, 0) / (n - 1)) : 0;
  return { n, wins: rows.filter((r) => r.net > 0).length, units: +units.toFixed(1), roi: n ? +((100 * units) / n).toFixed(1) : 0, t: sd ? +(mean / (sd / Math.sqrt(n))).toFixed(2) : 0 };
};
const caps = [400, 600, 800, 1000, 1200, 1500, 2000, 2500, 3000, Infinity];
const bands: [number, number][] = [[0, 400], [400, 800], [800, 1200], [1200, 1500], [1500, 2000], [2000, 3000], [3000, Infinity]];
for (const [name, base] of [["EVERY VALUE BET (attd:value)", all], ["EDGE 5+ (today's staking rule)", all.filter((x) => x.gap >= 0.05)]] as const) {
  console.log(`\n== ${name}: ${base.length} bets, ${days[0]} to ${days.at(-1)}, halves split at ${mid}`);
  console.log("cap,bets,wins,units,roi%,t,half1 units (bets),half2 units (bets)");
  for (const c of caps) {
    const rows = base.filter((x) => x.price <= c);
    const s = stats(rows), a = stats(rows.filter((r) => r.day < mid)), z = stats(rows.filter((r) => r.day >= mid));
    console.log([c === Infinity ? "no cap" : `<= +${c}`, s.n, s.wins, s.units, s.roi, s.t, `${a.units} (${a.n})`, `${z.units} (${z.n})`].join(","));
  }
  console.log("price band,bets,wins,units,roi%,half1,half2");
  for (const [lo, hi] of bands) {
    const rows = base.filter((x) => x.price > lo && x.price <= hi);
    const s = stats(rows), a = stats(rows.filter((r) => r.day < mid)), z = stats(rows.filter((r) => r.day >= mid));
    console.log([`+${lo + 1} to ${hi === Infinity ? "longer" : `+${hi}`}`, s.n, s.wins, s.units, s.roi, `${a.units} (${a.n})`, `${z.units} (${z.n})`].join(","));
  }
}
