// Anytime TD (NFL): our model (lib/models/nfl/anytime.ts) against DraftKings'
// Anytime and 2+ TD prices. Same layout as the other Props boards (week.tsx):
// tracked edges, every game, graded games, the four numbers and the gate.
// Paper only: edges are graded flat 1u until a learner slice clears its gate.
import { getOurFtdView, attdGraded, getAttdLearning, loadAttdParlays, loadNightParlays } from "@/lib/models/nfl/ftd-store";
import { loadVenomChances, loadVenomWeekPicks } from "@/lib/models/nfl/venom";
import { PARLAY_LEGS, SLATE_LABEL, tickets, type AttdParlay, type ParlayOutcome } from "@/lib/models/nfl/attd-parlay";
import { ParlayPicker } from "./ParlayPicker";
import { ATTD_EDGE, attdEdges, summarizeAttd, type AttdRow } from "@/lib/models/nfl/anytime";
import { implied, payout } from "@/lib/props/parse";
import { attdStaked } from "@/lib/models/sections";
import { Background, SecHead } from "../picks/board";
import { EdgeCard, Gate, GameTable, PropStats, endedOnEspn, type Edge, type GameRowData } from "./week";
import { LearnerLogBody } from "./top";
import { Tile } from "./ournba";
import { tvByEvent } from "@/lib/live/espn";
import s from "../picks/picks.module.css";
import { StakingBlock, betRecordTile } from "./learning";
import { PopLink } from "@/components/hh/PopLink";
import { stakedPropsToday } from "@/lib/props/staked";
import type { StakedBet } from "@/lib/props/staked-core";
import { BetsBox, boxSub, type BoxBet } from "@/components/hh/BetsBox";
import { stakedKey, stakedRef } from "@/lib/today/book-actions";
import { footballGameHref, playerPropHref } from "../picks/hrefs";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const am = (p: number) => (p > 0 ? `+${p}` : `${p}`);
const u = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}u`;
const TOP = 6;
/** A chance as fair American odds (no vig): 0.42 -> +138, 0.6 -> -150. */
export const fair = (p: number) => (p <= 0 || p >= 1 ? "·" : p >= 0.5 ? `${-Math.round((100 * p) / (1 - p))}` : `+${Math.round((100 * (1 - p)) / p)}`);
/** Venom's line under one of our numbers: his chance and its fair odds, or "not in his top 5". */
function VenomUnder({ p }: { p: number | undefined }) {
  return (
    <>
      <br />
      <span className={s.dim}>{p === undefined ? "Venom: not picked" : `Venom ${pct(p)} · ${fair(p)}`}</span>
    </>
  );
}
const nowMs = () => Date.now();

function Explainer() {
  return (
    <Background title="How the number is built, and how far to trust it">
      <p className={s.p}>
        Each team&apos;s rushing and receiving TDs are expected at 0.109 per implied point (from DraftKings&apos; total and spread: a
        24-point team expects 2.6). A player gets his share from his TD history this season and last, shrunk toward his share of the
        team&apos;s carries and targets, the same shares our First TD model uses. Anytime = at least one; 2+ = at least two.
      </p>
      <p className={s.p}>
        Tested walk forward on 2,852 player-games of 2025 weeks 10 to 18 and 1,801 of 2026 that the fit never saw: log loss 0.431 and
        0.448 against 0.474 and 0.487 for a flat rate. One known miss: players we give 30 to 50% scored about 8 points less often than
        we said in both test sets, so an edge has to clear DraftKings&apos; break-even by {Math.round(ATTD_EDGE * 100)} points to count.
      </p>
    </Background>
  );
}


type SavedParlay = Awaited<ReturnType<typeof loadAttdParlays>>[number];

/** A ticket's legs: price, our chance, Venom's, the chance used (ours from Nov 15, 2026; the blend before) and DK's break-even. */
/** `current`: this week's open ticket, so each leg's game opens its pop-up (past games have none). */
function ParlayLegs({ p, current = false }: { p: AttdParlay; current?: boolean }) {
  const gameHref = (slug: string) => {
    const [away, home] = slug.split("_").slice(2);
    return current && away && home ? footballGameHref("nfl", away, home) : undefined;
  };
  return (
    <div className={s.tw}>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Leg</th>
            <th>DK</th>
            <th>Ours</th>
            <th>Venom</th>
            <th>Chance / DK</th>
          </tr>
        </thead>
        <tbody>
          {p.legs.map((l) => (
            <tr key={l.key}>
              <td>
                <PopLink href={playerPropHref("nfl", l.team, l.name, l.slug)}>{l.name}</PopLink>
                {` ${l.team}`}
                {l.belowBar ? <span className={s.dim}> (below the bar)</span> : null}
                <br />
                <span className={s.dim}>{gameHref(l.slug) ? <PopLink href={gameHref(l.slug)!}>{l.game}</PopLink> : l.game}</span>
              </td>
              <td className={s.num}>{am(l.price)}</td>
              <td className={s.num}>{pct(l.ours)}</td>
              <td className={s.num}>
                {pct(l.venom)}
                <br />
                <span className={s.dim}>{fair(l.venom)}</span>
              </td>
              <td className={s.num}>{`${pct(l.chance)} / ${pct(implied(l.price))}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


/** Board: this Sunday's ticket, built at the Sunday morning capture. */
async function ParlayToday({ season, week }: { season: number; week: number | null }) {
  const all: SavedParlay[] = await loadAttdParlays(season).catch(() => []);
  const cur = all.find((x) => x.parlay.week === week);
  // Graded (or voided) tickets leave the Board; they live on Results (Jack, 2026-11-03).
  if (cur && cur.outcome.status !== "open") return null;
  return (
    <div className={s.pageFrame}>
      <SecHead title="Parlay of the day" aside={`Sundays · pick ${PARLAY_LEGS.min} to ${PARLAY_LEGS.max} anytime legs where our model beats DK's break-even by 5+ points and Venom agrees · only the count the model is most confident in is tracked · paper, 1u`} />
      {cur ? (
        <ParlayPicker
          tickets={tickets(cur.parlay.pool ?? cur.parlay.legs)}
          tracked={cur.parlay.legs.length}
          status=" · tracked"
        />
      ) : (
        <p className={s.calm}>No ticket yet this week. It is built Sunday morning from that day&apos;s games once DraftKings has prices; if fewer than {PARLAY_LEGS.min} games have a leg both sides agree on, there is none that Sunday.</p>
      )}
    </div>
  );
}

type SavedNight = Awaited<ReturnType<typeof loadNightParlays>>[number];
const outcomeText = (o: ParlayOutcome) => (o.status === "open" ? "tracked" : o.status === "won" ? `Won ${u(o.net)}` : o.status === "lost" ? `Lost ${u(o.net)}` : "Void");

/** Board: this week's TNF and MNF 2-leg tickets (Jack, 2026-11-02), tracked apart from Sunday's. */
async function NightToday({ season, week }: { season: number; week: number | null }) {
  const all: SavedNight[] = await loadNightParlays(season).catch(() => []);
  const week_ = all.filter((x) => x.parlay.week === week);
  // Graded (or voided) tickets leave the Board; they live on Results (Jack, 2026-11-03).
  const cur = week_.filter((x) => x.outcome.status === "open");
  if (week_.length && !cur.length) return null;
  return (
    <div className={s.pageFrame}>
      <SecHead title="TNF and MNF 2-leg" aside="Thursday and Monday · 2 anytime legs off that night's game where our model and Venom both beat DK's break-even · same game allowed · paper, 1u, its own record" />
      {cur.length ? (
        cur.map(({ parlay: p, outcome: o }) => (
          <div key={p.slate}>
            <p className={s.thin}>{`${SLATE_LABEL[p.slate ?? "sun"]} · 2 legs at ${am(p.price)} · chance ${(p.chance * 100).toFixed(1)}% · EV ${p.ev >= 0 ? "+" : "−"}${Math.abs(p.ev).toFixed(2)}u per 1u · ${outcomeText(o)}${p.voided ? `: ${p.voided}` : ""}`}</p>
            <ParlayLegs p={p} current />
          </div>
        ))
      ) : (
        <p className={s.calm}>No night ticket yet this week. Each is built the day of the game (1:30pm ET run, again before kickoff) once DraftKings has anytime prices and Venom&apos;s board is in; under 2 qualifying legs, there is none that night.</p>
      )}
      <p className={s.thin}>Priced as two singles multiplied. DraftKings&apos; same-game price for the pair can be lower.</p>
    </div>
  );
}

/** Results: TNF and MNF records, each its own line. */
async function NightRecord({ season }: { season: number }) {
  const all: SavedNight[] = await loadNightParlays(season).catch(() => []);
  const tile = (slate: "tnf" | "mnf") => {
    const done = all.filter((x) => x.parlay.slate === slate && (x.outcome.status === "won" || x.outcome.status === "lost"));
    const won = done.filter((x) => x.outcome.status === "won").length;
    const net = done.reduce((a, x) => a + ("net" in x.outcome ? x.outcome.net : 0), 0);
    const exp = done.reduce((a, x) => a + x.parlay.chance, 0);
    return <Tile key={slate} value={done.length ? u(net) : "·"} label={done.length ? `${SLATE_LABEL[slate]} ${won}-${done.length - won} · we expected ${exp.toFixed(2)} hits` : `${SLATE_LABEL[slate]} · first ticket pending`} />;
  };
  const rows: GameRowData[] = all.map(({ parlay: p, outcome: o }) => ({
    key: `night|${p.week}|${p.slate}`,
    title: `Week ${p.week} ${SLATE_LABEL[p.slate ?? "sun"]}`,
    when: p.legs[0]?.kickoff,
    final: o.status !== "open",
    cells: [
      ["Price", am(p.price)],
      ["Legs", `${p.legs.length}`],
      ["Blend", `${(p.chance * 100).toFixed(1)}%`],
    ],
    read: o.status === "open" ? ["Open", s.readTrack] : o.status === "won" ? [`Won ${u(o.net)}`, s.readW] : o.status === "lost" ? [`Lost ${u(o.net)}`, s.readL] : ["Void", s.readPass],
    body: <ParlayLegs p={p} />,
  }));
  return (
    <div className={s.pageFrame}>
      <SecHead title="TNF and MNF 2-leg" aside="Since Nov 2, 2026 · 1u a ticket · separate from Sunday's record" />
      <div className={s.tiles}>{(["tnf", "mnf"] as const).map(tile)}</div>
      {rows.length > 0 && <GameTable head={["Price", "Legs", "Blend"]} rows={rows} />}
    </div>
  );
}

/** Results: the parlay's record and every ticket. */
async function ParlayRecord({ season }: { season: number }) {
  const all: SavedParlay[] = await loadAttdParlays(season).catch(() => []);
  const done = all.filter((x): x is SavedParlay & { outcome: Extract<ParlayOutcome, { net: number }> } => x.outcome.status !== "open" && x.outcome.status !== "void");
  const won = done.filter((x) => x.outcome.status === "won").length;
  const net = done.reduce((a, x) => a + x.outcome.net, 0);
  const expected = done.reduce((a, x) => a + x.parlay.chance, 0);
  const rows: GameRowData[] = all.map(({ parlay: p, outcome: o }) => ({
    key: `parlay|${p.week}`,
    title: `Week ${p.week}`,
    when: p.legs[0]?.kickoff,
    final: o.status !== "open",
    cells: [
      ["Price", am(p.price)],
      ["Legs", `${p.legs.length}`],
      ["Blend", `${(p.chance * 100).toFixed(1)}%`],
    ],
    read: o.status === "open" ? ["Open", s.readTrack] : o.status === "won" ? [`Won ${u(o.net)}`, s.readW] : o.status === "lost" ? [`Lost ${u(o.net)}`, s.readL] : ["Void", s.readPass],
    body: <ParlayLegs p={p} />,
  }));
  return (
    <div className={s.pageFrame}>
      <SecHead title="Parlay of the day" aside="Sundays since Nov 1, 2026 · 1u a ticket · judge it over a season, not a month" />
      <div className={s.tiles}>
        <Tile value={done.length ? u(net) : "·"} label={done.length ? `${won}-${done.length - won} · we expected ${expected.toFixed(2)} hits` : "first ticket pending"} />
      </div>
      {rows.length > 0 && <GameTable head={["Price", "Legs", "Blend"]} rows={rows} />}
      <CountRecords all={all} />
    </div>
  );
}

/** Shadow record: every leg count off the same Sunday pool, 1u each. The posted record above is the tracked count only. */
function CountRecords({ all }: { all: SavedParlay[] }) {
  const by = new Map<number, { n: number; w: number; l: number; open: number; net: number; expected: number }>();
  for (const x of all)
    for (const { ticket: t, outcome: o } of x.byCount) {
      const n = t.legs.length;
      const r = by.get(n) ?? { n, w: 0, l: 0, open: 0, net: 0, expected: 0 };
      if (o.status === "open") r.open++;
      else if (o.status !== "void") {
        if (o.status === "won") r.w++;
        else r.l++;
        r.net += o.net;
        r.expected += t.chance;
      }
      by.set(n, r);
    }
  const rows = [...by.values()].sort((a, b) => a.n - b.n);
  if (!rows.length) return null;
  return (
    <>
      <p className={s.thin}>Every leg count, tracked off the same legs for comparison only. The posted record is the tracked ticket above.</p>
      <div className={s.tw}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>Legs</th>
              <th>Record</th>
              <th>Units</th>
              <th>Expected hits</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.n}>
                <td>{r.n}</td>
                <td className={s.num}>{`${r.w}-${r.l}${r.open ? ` · ${r.open} open` : ""}`}</td>
                <td className={`${s.num} ${r.net > 0 ? s.pos : r.net < 0 ? s.neg : ""}`}>{r.w + r.l ? u(r.net) : "·"}</td>
                <td className={s.num}>{r.w + r.l ? r.expected.toFixed(2) : "·"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** A graded anytime edge, 1u at DK's price: null when the player had no priced anytime edge or the bet was void. */
function anytimeBet(r: AttdRow, t: number | null | undefined): { won: boolean; net: number } | null {
  if (r.dk === undefined || t === null || t === undefined || !attdEdges(r).some((x) => x.side === "anytime")) return null;
  return { won: t > 0, net: t > 0 ? payout(r.dk) : -1 };
}

function edgeResult(r: AttdRow, t: number | null | undefined) {
  const b = anytimeBet(r, t);
  if (!b) return <span className={s.dim}>·</span>;
  return <b className={b.won ? s.pos : s.neg}>{`${b.won ? "Won" : "Lost"} ${u(b.net)}`}</b>;
}

/** Finished games, newest first: each game's anytime edges as a W-L record at 1u. */
function gradedRowsOf(graded: Awaited<ReturnType<typeof attdGraded>>, venom: Map<number, Map<string, number>>): GameRowData[] {
  return [...graded]
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((g) => {
      const bets = g.rows.map((r) => anytimeBet(r, g.result[r.key])).filter((b): b is { won: boolean; net: number } => !!b);
      const won = bets.filter((b) => b.won).length;
      const units = bets.reduce((a, b) => a + b.net, 0);
      const scorers = g.rows.filter((r) => (g.result[r.key] ?? 0) > 0).length;
      const record = `${won}-${bets.length - won}`;
      const [away, home] = g.slug.split("_").slice(2);
      return {
        key: g.slug,
        title: g.slug.split("_").slice(2).join(" at "),
        ...(away && home ? { match: { league: "nfl" as const, away, home } } : {}),
        when: g.at,
        final: true,
        cells: [
          ["Edges W-L", bets.length ? record : "none"],
          ["Units", bets.length ? u(units) : "·"],
          ["Scored", `${scorers} of ${g.rows.length}`],
        ],
        read: !bets.length ? ["No edges", s.readPass] : [`${record} · ${u(units)}`, units > 0 ? s.readW : units < 0 ? s.readL : s.readPass],
        body: <PlayerTable rows={g.rows} result={g.result} venom={venom.get(g.week)} game={g.slug} />,
      };
    });
}

/** Every player on a board, ours against DK, as the game row's body. */
function PlayerTable({ rows, result, venom, game }: { rows: AttdRow[]; result?: { [key: string]: number | null }; venom?: Map<string, number>; /** ESPN id or slug, for the player pop-up. */ game?: string }) {
  const v = venom?.size ? venom : null;
  return (
    <div className={s.tw}>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Player</th>
            <th>Ours</th>
            <th>DK</th>
            <th>Break-even</th>
            <th>2+ ours / DK</th>
            {result && <th>TDs</th>}
            {result && <th>Anytime edge</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const e = attdEdges(r);
            const t = result?.[r.key];
            return (
              <tr key={`${r.team}|${r.key}`} className={e.length > 0 ? s.rowEdge : undefined}>
                <td>
                  <PopLink href={playerPropHref("nfl", r.team, r.name, game)}>{r.name}</PopLink>{" "}
                  <span className={s.dim}>{r.team}</span>
                  {e.length > 0 && <b className={s.pos}>{` · edge ${e.map((x) => `${x.side === "two" ? "2+" : "ATTD"} +${Math.round(x.gap * 100)}`).join(", ")}`}</b>}
                </td>
                <td className={s.num}>
                  {`${pct(r.anytime)} · ${fair(r.anytime)}`}
                  {v && <VenomUnder p={v.get(r.key)} />}
                </td>
                <td className={s.num}>{r.dk !== undefined ? am(r.dk) : "·"}</td>
                <td className={s.num}>{r.dk !== undefined ? pct(implied(r.dk)) : "·"}</td>
                <td className={s.num}>{`${pct(r.two)} / ${r.dk2 !== undefined ? am(r.dk2) : "·"}`}</td>
                {result && <td className={s.num}>{t === null || t === undefined ? "void" : t}</td>}
                {result && <td className={s.num}>{edgeResult(r, t)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The tab's edges, plus the anytime side when a live slice bets a player under the tab's edge rule. */
const withBet = (r: AttdRow, bet: boolean) => {
  const es = attdEdges(r);
  return bet && !es.some((x) => x.side === "anytime") ? [...es, ...attdEdges(r, -1).filter((x) => x.side === "anytime")] : es;
};

export async function AttdWeek({ season }: { season: number }) {
  const [v, graded, learning] = await Promise.all([getOurFtdView(season).catch(() => null), attdGraded(season).catch(() => []), getAttdLearning(season).catch(() => null)]);
  if (!v || !learning) return <p className={s.calm}>The Anytime TD board couldn&apos;t be read just now.</p>;
  const now = nowMs();
  const [venom, venomPicks] = v.week
    ? await Promise.all([loadVenomChances(season, v.week).catch(() => new Map<string, number>()), loadVenomWeekPicks(season, v.week).catch(() => undefined)])
    : [new Map<string, number>(), undefined];
  // Same test the staked bets use (staked-core attdStakedBets): a live Venom slice can stake once his board is in.
  const staked = (kickoff: string | undefined, r: AttdRow) => attdStaked(learning.entries, kickoff, r.anytime, r.dk, venomPicks ? venomPicks.has(r.key) : undefined);
  const open = v.board.filter((g) => g.attd && !g.attdResult).sort((a, b) => (a.kickoff ?? "").localeCompare(b.kickoff ?? ""));
  const ahead = open.filter((g) => !g.kickoff || Date.parse(g.kickoff) > now);
  const edges: Edge[] = ahead
    .flatMap((g) =>
      g.attd!.rows.flatMap((r) =>
        withBet(r, staked(g.kickoff, r)).map(
          (x): Edge => ({
            staked: x.side === "anytime" && staked(g.kickoff, r),
            key: `${g.game.slug}|${r.key}|${x.side}`,
            player: `${r.name} ${r.team}`,
            game: `${g.game.away} at ${g.game.home}`,
            playerHref: playerPropHref("nfl", r.team, r.name, g.espnId ?? g.game.slug),
            gameHref: footballGameHref("nfl", g.game.away, g.game.home),
            when: g.kickoff,
            bet: x.side === "two" ? "2+ TDs" : "Anytime TD",
            ours: x.ours,
            mkt: implied(x.price),
            mktLabel: "DK break-even",
            price: am(x.price),
            gap: x.gap,
            more: [
              ["Expected TDs", r.m.toFixed(2)],
              ["Anytime ours / DK", `${pct(r.anytime)} / ${r.dk !== undefined ? am(r.dk) : "·"}`],
              ["Venom", venom.size ? (venom.has(r.key) ? `${pct(venom.get(r.key)!)} · ${fair(venom.get(r.key)!)}` : "not picked") : "no board yet"],
              ["2+ ours / DK", `${pct(r.two)} / ${r.dk2 !== undefined ? am(r.dk2) : "·"}`],
            ],
          }),
        ),
      ),
    )
    .sort((a, b) => Number(!!b.staked) - Number(!!a.staked) || b.gap - a.gap);
  const live = learning.entries.filter((e) => e.status === "active").map((e) => e.label);
  const priced = (rows: AttdRow[]) => rows.filter((r) => r.dk !== undefined).length;
  const [ended, tv] = await Promise.all([endedOnEspn(open.map((g) => ({ slug: g.game.slug, kickoff: g.kickoff, espnId: g.espnId, graded: g.attdResult })), "nfl"), tvByEvent("nfl")]);
  const rows: GameRowData[] = open.map((g) => {
    const e = g.attd!.rows.filter((r) => attdEdges(r).length);
    const top = g.attd!.rows[0];
    return {
      key: g.game.slug,
      title: `${g.game.away} at ${g.game.home}`,
      match: { league: "nfl", away: g.game.away, home: g.game.home, tv: g.espnId ? tv.get(g.espnId) : undefined, href: footballGameHref("nfl", g.game.away, g.game.home) },
      when: g.kickoff,
      live: !!g.kickoff && Date.parse(g.kickoff) <= now,
      final: ended.has(g.game.slug),
      cells: [
        ["Likeliest", top ? `${top.name} ${pct(top.anytime)}` : "·"],
        ["Priced", `${priced(g.attd!.rows)}`],
        ["Edges", priced(g.attd!.rows) ? `${e.length}` : "no prices"],
      ],
      read: e.length ? [`${e.length} edge${e.length === 1 ? "" : "s"}`, s.readTrack] : ["No edge", s.readPass],
      body: <PlayerTable rows={g.attd!.rows} venom={venom} game={g.espnId ?? g.game.slug} />,
    };
  });
  const anytime = summarizeAttd(graded).edges.bySide.anytime;
  // The bets box on top (Jack, 2026-12-02): the same staked list Today and the pushes read.
  const attdBets: BoxBet[] = (await stakedPropsToday(new Date(now)).catch(() => ({ bets: [] as StakedBet[] }))).bets
    .filter((b) => b.sectionName === "NFL Anytime TD")
    .map((b) => ({ key: stakedKey(b), kickoff: b.kickoff, bet: stakedRef(b), pick: b.pick, sub: boxSub(b.game, b.kickoff), stake: b.stake, priceText: b.priceText, stakeNote: b.stakeNote }));
  return (
    <section className={s.section} aria-labelledby="attd-week">
      <BetsBox label="Anytime TD bets" bets={attdBets} empty="No Anytime TD bets today. They show here on game day, once a live slice keeps a player." />
      <ParlayToday season={season} week={v.week} />
      <NightToday season={season} week={v.week} />
      <div className={s.pageFrame}>
        <SecHead id="attd-week" title="Tracked edges" aside={live.length ? `Bets live: ${live.join("; ")} · the rest tracked` : `Our chance beats DK's break-even by ${Math.round(ATTD_EDGE * 100)}+ points · no stakes`} />
        {edges.length > 0 ? (
          <ul className={s.edgeGrid} data-first-pick>
            {edges.slice(0, TOP).map((e) => (
              <EdgeCard key={e.key} e={e} />
            ))}
          </ul>
        ) : (
          <p className={s.calm}>{open.length ? "No edges on games still to play." : "No board yet: it is built at each First TD read once DraftKings posts a total and spread."}</p>
        )}
      </div>
      <div className={s.pageFrame}>
        <SecHead title="Every game" aside="Games still to finish, soonest first · open one for every player" />
        {rows.length ? <GameTable head={["Likeliest", "Priced", "Edges"]} rows={rows} /> : <p className={s.calm}>No games on the board.</p>}
      </div>
      <div className={s.pageFrame}>
        <SecHead title="How it is doing" aside={live.length ? "Edges at 1u; bets once a slice went live" : "Tracked, never staked"} />
        <PropStats edges={edges.length} graded={{ w: anytime.won, l: anytime.n - anytime.won, p: 0, units: anytime.net }} learning={learning} logHref="/props?m=attd&v=log" unit="on games still to play" />
      </div>
      <Gate learning={learning} label="Anytime TD" />
      <Explainer />
    </section>
  );
}

export async function AttdResults({ season }: { season: number }) {
  const [graded, learning] = await Promise.all([attdGraded(season).catch(() => null), getAttdLearning(season).catch(() => null)]);
  if (!graded) return <p className={s.calm}>Anytime TD results couldn&apos;t be read just now.</p>;
  const venomWeeks = new Map(await Promise.all([...new Set(graded.map((g) => g.week))].map(async (w) => [w, await loadVenomChances(season, w).catch(() => new Map<string, number>())] as const)));
  const sum = summarizeAttd(graded);
  const p = sum.priced;
  const e = sum.edges;
  return (
    <section className={s.section} aria-labelledby="attd-results">
      <div className={s.pageFrame}>
        <SecHead id="attd-results" title="Record" aside="Since Oct 26, 2026 · every priced player graded against the box score" />
        <div className={s.tiles}>
          <Tile {...betRecordTile(learning)} />
          <Tile value={e.n ? u(e.net) : "·"} label={e.n ? `Every edge, 1u · ${e.won} of ${e.n}` : "Every edge · first grades pending"} />
          <Tile value={e.bySide.anytime.n ? u(e.bySide.anytime.net) : "·"} label={`Anytime edges · ${e.bySide.anytime.won} of ${e.bySide.anytime.n}`} />
          <Tile value={e.bySide.two.n ? u(e.bySide.two.net) : "·"} label={`2+ TD edges · ${e.bySide.two.won} of ${e.bySide.two.n}`} />
          <Tile value={p.n ? `${p.hits} of ${p.n}` : "·"} label={p.n ? `priced players scored · we said ${p.ours.toFixed(0)}, DK ${p.dk.toFixed(0)}` : "priced players scored"} />
        </div>
      </div>
      {learning?.staking && (
        <div className={s.pageFrame}>
          <StakingBlock v={learning} />
        </div>
      )}
      <ParlayRecord season={season} />
      <NightRecord season={season} />
      {graded.length > 0 && (
        <div className={s.pageFrame}>
          <SecHead title="Game by game" aside="Newest first · each anytime edge 1u at DK's price · open a game for every player" />
          <GameTable head={["Edges W-L", "Units", "Scored"]} rows={gradedRowsOf(graded, venomWeeks)} />
        </div>
      )}
      {p.n > 0 && (
        <div className={s.pageFrame}>
          <SecHead title="Are our chances right?" aside="Priced players by the chance we gave them · DK's column carries its vig" />
          <div className={s.tw}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Our chance</th>
                  <th>Players</th>
                  <th>Scored</th>
                  <th>Ours said</th>
                  <th>DK said</th>
                </tr>
              </thead>
              <tbody>
                {sum.bands
                  .filter((b) => b.n)
                  .map((b) => (
                    <tr key={b.band}>
                      <td>{b.band}</td>
                      <td className={s.num}>{b.n}</td>
                      <td className={s.num}>{pct(b.hits / b.n)}</td>
                      <td className={s.num}>{pct(b.ours / b.n)}</td>
                      <td className={s.num}>{pct(b.dk / b.n)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Explainer />
    </section>
  );
}

export async function AttdLog({ season }: { season: number }) {
  const learning = await getAttdLearning(season).catch(() => null);
  if (!learning) return <p className={s.calm}>The Anytime TD learner couldn&apos;t be read just now.</p>;
  return <LearnerLogBody want="Anytime TD" items={[{ name: "Anytime TD", learning }]} gateText="30+ games over 3+ weeks, 100+ bets and 25+ winners" />;
}
