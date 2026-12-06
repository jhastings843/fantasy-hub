// Read-only: fewer Anytime TD bets a slate without giving up profit? (Jack,
// 2026-12-06: "36 bets ... too much work to bet one by one"). Starts from the
// live slice attd:value (every player our chance puts above DK's break-even,
// 1u at DK's price) and tests tighter cuts on every graded game. A slate is an
// Eastern day (Thursday, Sunday, Monday). In-sample: every rule here is picked
// after seeing the data, so a rule only counts if it holds in BOTH halves.
//   npx tsx --tsconfig scripts/tsconfig.json --env-file=.env.local scripts/attd-fewer-bets-backtest.mts
import { getRedis } from "../src/lib/redis/client";
import { attdGraded } from "../src/lib/models/nfl/ftd-store";
import { implied, payout } from "../src/lib/props/parse";

const client = getRedis() as unknown as { [k: string]: unknown };
for (const m of ["set", "hset", "hsetnx", "hdel", "del", "rpush", "lpush", "sadd", "srem", "expire", "incr", "zadd", "eval", "evalsha", "setnx", "mset"]) Object.defineProperty(client, m, { value: () => { throw new Error(`read-only: ${m}`); } });

const games = await attdGraded(2026);
const etDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

type Pick = { day: string; week: number; game: string; team: string; net: number; p: number; price: number; gap: number; ratio: number };
const base: Pick[] = games.flatMap((g) =>
  g.rows.flatMap((r): Pick[] => {
    const t = g.result[r.key];
    if (r.dk === undefined || t === null || t === undefined || !(r.anytime > implied(r.dk))) return [];
    return [{ day: etDay(g.at), week: g.week, game: g.slug, team: r.team, net: t > 0 ? payout(r.dk) : -1, p: r.anytime, price: r.dk, gap: r.anytime - implied(r.dk), ratio: r.anytime / implied(r.dk) }];
  }),
);
const days = [...new Set(base.map((x) => x.day))].sort();
const group = (key: (x: Pick) => string) => {
  const by = new Map<string, Pick[]>();
  for (const x of base) by.set(key(x), [...(by.get(key(x)) ?? []), x]);
  return [...by.values()];
};
const topPer = (scope: (x: Pick) => string, n: number, rank: (x: Pick) => number) => group(scope).flatMap((xs) => [...xs].sort((a, b) => rank(b) - rank(a)).slice(0, n));
const byDay = (x: Pick) => x.day;
const byGame = (x: Pick) => x.game;
const rules: [string, Pick[]][] = [
  ["LIVE: every edge (attd:value)", base],
  ["one per game, our highest chance", topPer(byGame, 1, (x) => x.p)],
  ["one per game, biggest edge", topPer(byGame, 1, (x) => x.gap)],
  ["top 3 a slate by our chance", topPer(byDay, 3, (x) => x.p)],
  ["top 5 a slate by our chance", topPer(byDay, 5, (x) => x.p)],
  ["top 8 a slate by our chance", topPer(byDay, 8, (x) => x.p)],
  ["top 3 a slate by edge points", topPer(byDay, 3, (x) => x.gap)],
  ["top 5 a slate by edge points", topPer(byDay, 5, (x) => x.gap)],
  ["top 8 a slate by edge points", topPer(byDay, 8, (x) => x.gap)],
  ["top 5 a slate by edge ratio", topPer(byDay, 5, (x) => x.ratio)],
  ["edge 5+ points", base.filter((x) => x.gap >= 0.05)],
  ["edge 10+ points", base.filter((x) => x.gap >= 0.1)],
  ["our chance 40%+", base.filter((x) => x.p >= 0.4)],
  ["our chance 50%+", base.filter((x) => x.p >= 0.5)],
  ["price +200 or shorter", base.filter((x) => x.price <= 200)],
  ["price +150 or shorter", base.filter((x) => x.price < 150)],
  ["price +300 or longer", base.filter((x) => x.price >= 300)],
  ["edge 5+ and top 5 a slate by edge", topPer(byDay, 5, (x) => x.gap).filter((x) => x.gap >= 0.05)],
  ["chance 40%+, top 5 a slate by edge", (() => { const keep = base.filter((x) => x.p >= 0.4); const by = new Map<string, Pick[]>(); for (const x of keep) by.set(x.day, [...(by.get(x.day) ?? []), x]); return [...by.values()].flatMap((xs) => xs.sort((a, b) => b.gap - a.gap).slice(0, 5)); })()],
  ["edge 5+, then one per game (biggest edge)", (() => { const by = new Map<string, Pick>(); for (const x of base.filter((y) => y.gap >= 0.05)) if (!by.has(x.game) || by.get(x.game)!.gap < x.gap) by.set(x.game, x); return [...by.values()]; })()],
  ["one per game (biggest edge), then top 5 a slate", (() => { const one = topPer(byGame, 1, (x) => x.gap); const by = new Map<string, Pick[]>(); for (const x of one) by.set(x.day, [...(by.get(x.day) ?? []), x]); return [...by.values()].flatMap((xs) => xs.sort((a, b) => b.gap - a.gap).slice(0, 5)); })()],
  ["edge 5+, one per game, top 5 a slate", (() => { const by = new Map<string, Pick>(); for (const x of base.filter((y) => y.gap >= 0.05)) if (!by.has(x.game) || by.get(x.game)!.gap < x.gap) by.set(x.game, x); const d = new Map<string, Pick[]>(); for (const x of by.values()) d.set(x.day, [...(d.get(x.day) ?? []), x]); return [...d.values()].flatMap((xs) => xs.sort((a, b) => b.gap - a.gap).slice(0, 5)); })()],
];
const mid = days[Math.floor(days.length / 2)];
function stats(rows: Pick[]) {
  const n = rows.length;
  if (n < 2) return { bets: n, units: 0, roi: 0, t: 0 };
  const units = rows.reduce((a, r) => a + r.net, 0), mean = units / n;
  const sd = Math.sqrt(rows.reduce((a, r) => a + (r.net - mean) ** 2, 0) / (n - 1));
  return { bets: n, units: +units.toFixed(1), roi: +((100 * units) / n).toFixed(1), t: +(mean / (sd / Math.sqrt(n))).toFixed(2) };
}
const perSlate = (rows: Pick[]) => { const c = group(byDay).map((xs) => rows.filter((r) => r.day === xs[0].day).length); return { avg: +(rows.length / days.length).toFixed(1), max: Math.max(...c) }; };
console.log(`graded games ${games.length}, ${days[0]} to ${days.at(-1)}, ${days.length} slates, halves split at ${mid}`);
for (const [name, rows] of rules) {
  const all = stats(rows), a = stats(rows.filter((r) => r.day < mid)), z = stats(rows.filter((r) => r.day >= mid));
  const ps = perSlate(rows);
  console.log(JSON.stringify({ rule: name, perSlate: ps.avg, maxSlate: ps.max, ...all, wins: rows.filter((r) => r.net > 0).length, half1: `${a.bets} ${a.units}u t${a.t}`, half2: `${z.bets} ${z.units}u t${z.t}` }));
}
// Sunday alone is where the volume is.
const sun = days.filter((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0);
console.log(`Sundays: ${sun.length}, live bets per Sunday avg ${(base.filter((x) => sun.includes(x.day)).length / sun.length).toFixed(1)}`);
