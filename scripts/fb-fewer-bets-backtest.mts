// Read-only: fewer First Basket bets a day without giving up profit? (Jack,
// 2026-12-02: "I can't bet 10 people a day for first basket"). Starts from the
// live policy (one bet per game: the tip-team edge with our highest chance) and
// tests tighter cuts on every graded game. In-sample: every rule here is
// picked after seeing the data, so a rule only counts if it holds in BOTH halves.
//   npx tsx --tsconfig scripts/tsconfig.json --env-file=.env.local scripts/fb-fewer-bets-backtest.mts
import { getRedis } from "../src/lib/redis/client";
import { fbGraded } from "../src/lib/models/nba/store";
import { FB_SLICES } from "../src/lib/models/learn";
import { primeParams } from "../src/lib/models/params-store";
import { implied } from "../src/lib/props/parse";

const client = getRedis() as unknown as { [k: string]: unknown };
for (const m of ["set", "hset", "hdel", "del", "rpush", "lpush", "sadd", "srem", "expire", "incr", "zadd", "eval", "evalsha", "setnx", "mset"]) Object.defineProperty(client, m, { value: () => { throw new Error(`read-only: ${m}`); } });

await primeParams();
const boards = await fbGraded(2026);
const tipOf = FB_SLICES.find(([s]) => s === "fb:tip")![2];
const etDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

type Pick = { day: string; at: string; game: string; net: number; p: number; price: number; tipConf: number; ratio: number };
// The live policy's one bet per game.
const base: Pick[] = [];
for (const b of boards) {
  const tip = b.bets.filter((x) => tipOf(b, x) && x.p !== undefined);
  const best = tip.reduce<(typeof tip)[number] | undefined>((m, y) => (!m || y.p! > m.p! ? y : m), undefined);
  if (best) base.push({ day: etDay(b.at), at: b.at, game: b.event, net: best.net, p: best.p!, price: best.price, tipConf: Math.max(b.tip, 1 - b.tip), ratio: best.p! / implied(best.price) });
}
const days = [...new Set(boards.map((b) => etDay(b.at)))].sort();
const topPerDay = (n: number, key: (x: Pick) => number) => {
  const by = new Map<string, Pick[]>();
  for (const x of base) by.set(x.day, [...(by.get(x.day) ?? []), x]);
  return [...by.values()].flatMap((xs) => [...xs].sort((a, b) => key(b) - key(a)).slice(0, n));
};
const rules: [string, Pick[]][] = [
  ["LIVE: one per game", base],
  ["top 3 a day by our chance", topPerDay(3, (x) => x.p)],
  ["top 2 a day by our chance", topPerDay(2, (x) => x.p)],
  ["top 3 a day by edge size", topPerDay(3, (x) => x.ratio)],
  ["top 3 a day by tip confidence", topPerDay(3, (x) => x.tipConf)],
  ["our chance 18%+", base.filter((x) => x.p >= 0.18)],
  ["our chance 20%+", base.filter((x) => x.p >= 0.2)],
  ["tip favorite 55%+", base.filter((x) => x.tipConf >= 0.55)],
  ["tip favorite 60%+", base.filter((x) => x.tipConf >= 0.6)],
  ["price +600 or shorter", base.filter((x) => x.price <= 600)],
  ["price +450 or shorter", base.filter((x) => x.price <= 450)],
  ["edge under 1.2x (small edges)", base.filter((x) => x.ratio < 1.2)],
];
const mid = days[Math.floor(days.length / 2)];
function stats(rows: Pick[]) {
  const n = rows.length;
  if (n < 2) return { bets: n, units: 0, roi: 0, t: 0 };
  const units = rows.reduce((a, r) => a + r.net, 0), mean = units / n;
  const sd = Math.sqrt(rows.reduce((a, r) => a + (r.net - mean) ** 2, 0) / (n - 1));
  return { bets: n, units: +units.toFixed(1), roi: +((100 * units) / n).toFixed(1), t: +(mean / (sd / Math.sqrt(n))).toFixed(2) };
}
console.log(`graded games ${boards.length}, ${days[0]} to ${days.at(-1)}, ${days.length} slate days, halves split at ${mid}`);
for (const [name, rows] of rules) {
  const all = stats(rows), a = stats(rows.filter((r) => r.day < mid)), z = stats(rows.filter((r) => r.day >= mid));
  console.log(JSON.stringify({ rule: name, perDay: +(rows.length / days.length).toFixed(1), ...all, wins: rows.filter((r) => r.net > 0).length, half1: `${a.bets} bets ${a.units}u t ${a.t}`, half2: `${z.bets} bets ${z.units}u t ${z.t}` }));
}
