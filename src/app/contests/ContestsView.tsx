"use client";

// The CFP bracket for JLCS Event #1: runs the contest optimizer in a Web
// Worker, then shows the recommended bracket (round list on phones, bracket on
// desktop), the champion against the public, the tiebreaker, why each
// off-chalk pick is there, the JLCS metrics and the points spread. Field size
// and the ranking objective rescore against the same sims in the worker.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BracketChoice, ChoiceRow, ContestConfig, ContestData, ContestResult, Objective } from "@/lib/contests";
import { JLCS_PAGE_RUN } from "@/lib/contests/tailgate";
import { Chip, Disclosure, Num, Section, Stat } from "@/components/hh/ui";
import { TeamLogo } from "@/components/TeamLogo";
import type { FromWorker, ResultView, ToWorker } from "./optimizer.worker";
import c from "./contests.module.css";

// Same run the tailgate pool's saved numbers assume (src/lib/contests/tailgate.ts).
const T_SIMS = JLCS_PAGE_RUN.T;
const K_OPP = JLCS_PAGE_RUN.K;
const SEED = JLCS_PAGE_RUN.seed;
const QUICK_SIZES = [100, 300, 600, 1000];

type TabId = "recommended" | "safe" | "balanced" | "maxWin";
const TABS: { id: TabId; label: string; blurb: string }[] = [
  { id: "recommended", label: "Recommended", blurb: "The one to enter." },
  { id: "safe", label: "Safe", blurb: "Best chance to finish in the top 25%." },
  { id: "balanced", label: "Balanced", blurb: "Top score on the ranking number, before the win-more tiebreak." },
  { id: "maxWin", label: "Max win", blurb: "Best chance to win the event outright." },
];

/* ---------------------------------------------------------------- format */

export const pct = (x: number) => {
  if (x >= 0.995) return ">99%";
  if (x > 0 && x < 0.001) return "<0.1%";
  if (x < 0.1) return `${(x * 100).toFixed(1)}%`;
  return `${Math.round(x * 100)}%`;
};
const pts = (x: number) => x.toFixed(1);
const times = (a: number, b: number) => (b > 0 ? a / b : Infinity);

/* ---------------------------------------------------------------- worker */

interface Run {
  status: "running" | "ready" | "error";
  result: ResultView | null;
  busy: boolean;
  error?: string;
  ms?: number;
}

function strip(r: ContestResult): ResultView {
  const { state: _s, ...rest } = r;
  void _s;
  return rest;
}

function useContest(config: ContestConfig, data: ContestData, fieldSize: number, objective: Objective): Run {
  const [run, setRun] = useState<Run>({ status: "running", result: null, busy: true });
  const worker = useRef<Worker | null>(null);
  const inline = useRef<null | ((n: number, o: Objective, id: number) => void)>(null);
  const reqId = useRef(0);
  const started = useRef(false);
  const latest = useRef({ fieldSize, objective });
  useEffect(() => {
    latest.current = { fieldSize, objective };
  }, [fieldSize, objective]);

  // One run per data set: sims, candidates, metrics.
  useEffect(() => {
    let alive = true;
    started.current = false;
    const onMsg = (m: FromWorker) => {
      if (!alive || m.id !== reqId.current) return;
      if (m.type === "result") setRun({ status: "ready", result: m.result, busy: false, ms: m.ms });
      else setRun((r) => ({ ...r, status: "error", busy: false, error: m.message }));
    };
    const { fieldSize: n, objective: o } = latest.current;
    const fs = n === config.defaultFieldSize ? undefined : n;
    const id = ++reqId.current;
    let w: Worker | null = null;
    try {
      w = new Worker(new URL("./optimizer.worker.ts", import.meta.url), { type: "module" });
    } catch {
      w = null;
    }
    if (w) {
      worker.current = w;
      w.onmessage = (e: MessageEvent<FromWorker>) => onMsg(e.data);
      w.onerror = () => alive && setRun((r) => ({ ...r, status: "error", busy: false, error: "The optimizer stopped. Reload the page to run it again." }));
      w.postMessage({ type: "run", id, config, data, fieldSize: fs ?? config.defaultFieldSize, objective: o, T: T_SIMS, K: K_OPP, seed: SEED } satisfies ToWorker);
      started.current = true;
    } else {
      // No workers: same work on the main thread, after first paint.
      import("@/lib/contests").then((lib) => {
        if (!alive) return;
        const t0 = performance.now();
        let full = lib.optimizeContest(config, data, { fieldSize: fs, objective: o, T: T_SIMS, K: K_OPP, seed: SEED });
        onMsg({ type: "result", id, result: strip(full), ms: performance.now() - t0 });
        inline.current = (nn, oo, rid) =>
          setTimeout(() => {
            if (!alive) return;
            const t1 = performance.now();
            full = lib.rescoreContest(full, nn, { objective: oo });
            onMsg({ type: "result", id: rid, result: strip(full), ms: performance.now() - t1 });
          }, 0);
        started.current = true;
      });
    }
    return () => {
      alive = false;
      w?.terminate();
      worker.current = null;
      inline.current = null;
    };
  }, [config, data]);

  // Field size or objective changed: rescore, debounced, same sims.
  useEffect(() => {
    if (!started.current || !run.result) return;
    if (run.result.fieldSize === fieldSize && run.result.objective === objective) return;
    const t = setTimeout(() => {
      const id = ++reqId.current;
      setRun((r) => ({ ...r, busy: true }));
      if (worker.current) worker.current.postMessage({ type: "rescore", id, fieldSize, objective } satisfies ToWorker);
      else inline.current?.(fieldSize, objective, id);
    }, 300);
    return () => clearTimeout(t);
  }, [fieldSize, objective, run.result]);

  return run;
}

/** "Chick-fil-A Peach Bowl" -> "Peach Bowl"; first-round games are on campus. */
function shortLabel(label: string | undefined, round: number, last: boolean): string {
  const bowl = label?.match(/[A-Z][a-z]+ Bowl/);
  if (bowl) return bowl[0];
  if (round === 0 || /first round/i.test(label ?? "")) return "Campus site";
  if (last) return "Title game";
  return label ?? "";
}

/* ---------------------------------------------------------------- bracket layout */

interface Place {
  slot: string;
  round: number;
  /** Grid row start (1-based) and span, in half-game units. */
  row: number;
}

/** Positions every game so each sits level with the games that feed it (works for any bracket with byes). */
function layout(config: ContestConfig): { places: Place[]; rows: number; cols: number } {
  const games = config.bracket.games;
  const by = new Map(games.map((g) => [g.slot, g]));
  const pos = new Map<string, number>();
  let leaf = 0;
  const visit = (slot: string): number => {
    const g = by.get(slot)!;
    const feeders = g.sides.filter((s): s is { winnerOf: string } => "winnerOf" in s).map((s) => visit(s.winnerOf));
    const p = feeders.length ? feeders.reduce((a, b) => a + b, 0) / feeders.length : leaf++;
    pos.set(slot, p);
    return p;
  };
  visit(games[games.length - 1].slot);
  const rows = leaf * 2;
  return {
    places: games.map((g) => ({ slot: g.slot, round: g.round, row: Math.round((pos.get(g.slot) ?? 0) * 2) + 1 })),
    rows,
    cols: config.bracket.rounds.length,
  };
}

/* ---------------------------------------------------------------- pieces */

export interface Teams {
  seed: Map<string, number>;
  name: Map<string, string>;
  logo: (id: string) => ReactNode;
}

/** One pick in a bracket view: shared by the JLCS optimizer and the cash pools. */
export type GridRow = Pick<ChoiceRow, "slot" | "round" | "roundName" | "teamId" | "teamAbbr" | "oppId" | "oppAbbr" | "h2h" | "model" | "pub" | "pubKnown" | "offChalk">;
type Marks = { slots: Set<string>; label: string };

export function useTeams(data: ContestData): Teams {
  return useMemo(() => {
    const real = data.teams.every((x) => /^\d+$/.test(x.id));
    return {
      seed: new Map(data.teams.map((x) => [x.id, x.seed])),
      name: new Map(data.teams.map((x) => [x.id, x.name])),
      logo: (id: string) => (real ? <TeamLogo league="cfb" espnId={id} size={18} /> : null),
    };
  }, [data]);
}

export function TeamTag({ id, abbr, t, strong }: { id: string; abbr: string; t: Teams; strong?: boolean }) {
  return (
    <span className={`${c.tag} ${strong ? c.tagStrong : ""}`}>
      <span className={c.seed}>{t.seed.get(id)}</span>
      {t.logo(id)}
      <span className={c.abbr}>{abbr}</span>
    </span>
  );
}

export function BracketGrid({ choice, config, data, t, marks, label = "Recommended bracket" }: { choice: { rows: GridRow[] }; config: ContestConfig; data: ContestData; t: Teams; marks?: Marks; label?: string }) {
  const L = useMemo(() => layout(config), [config]);
  const rowBySlot = new Map(choice.rows.map((r) => [r.slot, r]));
  const gameInfo = new Map(data.games.map((g) => [g.slot, g]));
  return (
    <div className={c.bracket} style={{ gridTemplateColumns: `repeat(${L.cols}, minmax(0, 1fr))`, gridTemplateRows: `auto repeat(${L.rows}, minmax(34px, auto))` }} role="list" aria-label={label}>
      {config.bracket.rounds.map((name, i) => (
        <div key={name} className={c.colHead} style={{ gridColumn: i + 1, gridRow: 1 }}>
          {name}
        </div>
      ))}
      {L.places.map((p) => {
        const r = rowBySlot.get(p.slot);
        if (!r) return null;
        const g = gameInfo.get(p.slot);
        const top = (t.seed.get(r.teamId) ?? 99) <= (t.seed.get(r.oppId) ?? 99);
        const lines = [
          { id: r.teamId, abbr: r.teamAbbr, win: true, h: r.h2h },
          { id: r.oppId, abbr: r.oppAbbr, win: false, h: 1 - r.h2h },
        ];
        if (!top) lines.reverse();
        const final = p.round === L.cols - 1;
        return (
          <div key={p.slot} role="listitem" className={`${c.cell} ${final ? c.cellFinal : ""}`} style={{ gridColumn: p.round + 1, gridRow: `${p.row + 1} / span 2` }}>
            <div className={`${c.game} ${r.offChalk ? c.gameOff : ""}`} aria-label={`${r.roundName}: ${r.teamAbbr} over ${r.oppAbbr}`}>
              {lines.map((l) => (
                <div key={l.id} className={`${c.line} ${l.win ? c.lineWin : c.lineOut}`}>
                  <TeamTag id={l.id} abbr={l.abbr} t={t} strong={l.win} />
                  <Num className={c.lineP}>{pct(l.h)}</Num>
                </div>
              ))}
            </div>
            <div className={c.gameMeta}>
              {shortLabel(g?.label, p.round, final)}
              {marks?.slots.has(p.slot) ? <span className={c.offTag}>{marks.label}</span> : r.offChalk && <span className={c.offTag}>off chalk</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function RoundList({ choice, config, t, marks }: { choice: { rows: GridRow[] }; config: ContestConfig; t: Teams; marks?: Marks }) {
  return (
    <div className="flex flex-col gap-5">
      {config.bracket.rounds.map((name, ri) => {
        const rows = choice.rows.filter((r) => r.round === ri);
        if (!rows.length) return null;
        return (
          <div key={name}>
            <h4 className="hh-label">{name}</h4>
            <ul>
              {rows.map((r) => (
                <li key={r.slot} className={c.listRow}>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <TeamTag id={r.teamId} abbr={r.teamAbbr} t={t} strong />
                    <span className="text-[13px] text-hh-muted">over</span>
                    <TeamTag id={r.oppId} abbr={r.oppAbbr} t={t} />
                    {marks?.slots.has(r.slot) ? <Chip tone="gold">{marks.label}</Chip> : r.offChalk && <Chip tone="gold">Off chalk</Chip>}
                  </div>
                  <div className={c.listNums}>
                    <span>
                      ours <Num className="text-hh-ink">{pct(r.model)}</Num>
                    </span>
                    <span>
                      public <Num>{pct(r.pub)}</Num>
                      {!r.pubKnown && <span className={c.estMini}>est</span>}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="text-[12.5px] leading-snug text-hh-muted">Ours: our chance the team wins that game. Public: share of brackets picking it to.</p>
    </div>
  );
}

export function offChalkWhy(r: ChoiceRow, champId: string): string {
  const base = `We give ${r.teamAbbr} ${pct(r.model)} to win this game (${pct(r.h2h)} head to head with ${r.oppAbbr}); ${pct(r.pub)} of brackets pick it${r.pubKnown ? "" : " (our estimate)"}.`;
  if (!r.upset) return `${base} The lower seed is our favorite here.`;
  if (r.teamId === champId) return `${base} It is the champion pick's path, and the public is light on it.`;
  if (r.lev > 0) return `${base} We like it more than the public does.`;
  return `${base} A leverage pick: the public is even heavier on ${r.oppAbbr}.`;
}

function Champion({ choice, result, t }: { choice: BracketChoice; result: ResultView; t: Teams }) {
  const topPub = [...result.odds].sort((a, b) => b.pub[b.pub.length - 1] - a.pub[a.pub.length - 1])[0];
  const top = topPub ? { id: topPub.id, abbr: topPub.abbr, share: topPub.pub[topPub.pub.length - 1] } : null;
  return <ChampionCard ch={choice.champion} top={top} t={t} />;
}

export function ChampionCard({
  ch,
  top,
  t,
}: {
  ch: { id: string; name: string; abbr: string; seed: number; model: number; pub: number; pubKnown?: boolean };
  top: { id: string; abbr: string; share: number } | null;
  t: Teams;
}) {
  const topPub = top;
  const topShare = top ? top.share : 0;
  const ratio = times(ch.model, ch.pub);
  const verdict =
    topPub && topPub.id !== ch.id
      ? `The public is on ${topPub.abbr} at ${pct(topShare)}. We take ${ch.abbr}: ${pct(ch.model)} to win it all, on ${pct(ch.pub)} of brackets.`
      : `${ch.abbr} is the public's pick too (${pct(ch.pub)} of brackets). We give it ${pct(ch.model)} to win it all.`;
  const bar = (x: number) => `${Math.min(100, Math.max(1.5, x * 100))}%`;
  return (
    <div className={c.champ}>
      <div className="flex min-w-0 items-center gap-4">
        {t.logo(ch.id) && <div className={c.champLogo}>{t.logo(ch.id)}</div>}
        <div className="min-w-0">
          <div className={c.champKicker}>Champion pick · {ch.seed} seed</div>
          <div className={c.champName}>{ch.name.replace(" (FIXTURE)", "")}</div>
        </div>
      </div>
      <div className={c.vs}>
        <div className={c.vsRow}>
          <span>Our title chance</span>
          <span className={c.vsTrack}>
            <span className={c.vsFill} style={{ width: bar(ch.model) }} />
          </span>
          <b>{pct(ch.model)}</b>
        </div>
        <div className={c.vsRow}>
          <span>Public share{ch.pubKnown === false ? " (est)" : ""}</span>
          <span className={c.vsTrack}>
            <span className={`${c.vsFill} ${c.vsPub}`} style={{ width: bar(ch.pub) }} />
          </span>
          <b>{pct(ch.pub)}</b>
        </div>
      </div>
      <p className={c.champVerdict}>
        {verdict}
        {Number.isFinite(ratio) && ratio > 1.15 && <> That is {ratio.toFixed(1)}x more often than the field picks it.</>}
      </p>
    </div>
  );
}

function Tiebreak({ result }: { result: ResultView }) {
  const tb = result.tiebreaker;
  return (
    <div className={c.tb}>
      <span className="text-xs text-hh-muted">Tiebreaker to enter</span>
      <Num className="text-[40px] font-semibold leading-none text-hh-ink">{tb.guess}</Num>
      <span className="text-[13px] leading-snug text-hh-ink-2">{tb.label}.</span>
      <span className="text-[12.5px] leading-snug text-hh-muted">
        Expected <Num>{Math.round(tb.mean)}</Num>, give or take <Num>{Math.round(tb.sd)}</Num>. {tb.note}
      </span>
    </div>
  );
}

function Distribution({ choice }: { choice: BracketChoice }) {
  const max = Math.max(...choice.metrics.dist.map((d) => d.p), 0.0001);
  return (
    <ul className={c.dist}>
      {choice.metrics.dist.map((d) => (
        <li key={d.label}>
          <span className={c.distLabel}>{d.label}</span>
          <Num className={c.distPts}>{d.points}</Num>
          <span className={c.distTrack}>
            <span className={`${c.distFill} ${d.points >= 45 ? c.distHot : ""}`} style={{ width: `${(d.p / max) * 100}%` }} />
          </span>
          <Num className={c.distP}>{pct(d.p)}</Num>
        </li>
      ))}
    </ul>
  );
}

function Skeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Running the optimizer">
      <div className="flex gap-2">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`${c.skel} h-9 w-24`} />
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <span className={`${c.skel} h-52`} />
        <span className={`${c.skel} h-52`} />
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={`${c.skel} h-16`} />
        ))}
      </div>
      <span className={`${c.skel} h-80`} />
      <p className="text-sm text-hh-muted">Playing the CFP {T_SIMS.toLocaleString("en-US")} times against the field…</p>
    </div>
  );
}

/* ---------------------------------------------------------------- page body */

export default function ContestsView({ config, data, aside }: { config: ContestConfig; data: ContestData; aside?: ReactNode }) {
  const [objective, setObjective] = useState<Objective>(JLCS_PAGE_RUN.objective);
  const [fieldSize, setFieldSize] = useState(config.defaultFieldSize);
  const [sizeText, setSizeText] = useState(String(config.defaultFieldSize));
  const [tab, setTab] = useState<TabId>("recommended");
  const run = useContest(config, data, fieldSize, objective);
  const r = run.result;

  const t = useTeams(data);

  const setSize = (txt: string) => {
    setSizeText(txt);
    const n = Math.round(Number(txt));
    if (Number.isFinite(n) && n >= 2 && n <= 100000) setFieldSize(n);
  };

  const choiceOf = (id: TabId): BracketChoice | null => (r ? (id === "recommended" ? r.recommended : r.alternates[id]) : null);
  const choice = choiceOf(tab);

  return (
    <div className={c.layout}>
      <div className="flex min-w-0 flex-col gap-10">
        <Section label="JLCS Event #1 bracket" aside={r ? <span>{`${r.sims.T.toLocaleString("en-US")} sims, ${r.fieldSize.toLocaleString("en-US")} entries`}</span> : undefined}>
          <div className={c.controls}>
            <div className={c.ctl}>
              <span className={c.ctlLabel}>Rank by</span>
              <div className={c.seg} role="group" aria-label="Rank brackets by">
                <button type="button" aria-pressed={objective === "best4"} onClick={() => setObjective("best4")}>
                  Best-4 points
                </button>
                <button type="button" aria-pressed={objective === "expected"} onClick={() => setObjective("expected")}>
                  Expected points
                </button>
              </div>
            </div>
            <div className={c.ctl}>
              <label htmlFor="field-size" className={c.ctlLabel}>
                Field size <span className={c.est}>estimate</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input id="field-size" type="number" inputMode="numeric" min={2} max={100000} value={sizeText} onChange={(e) => setSize(e.target.value)} className={c.input} />
                <div className={c.quick}>
                  {QUICK_SIZES.map((n) => (
                    <button key={n} type="button" aria-pressed={fieldSize === n} onClick={() => setSize(String(n))}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {run.status === "error" && (
            <p className="mt-4 border-l-2 border-hh-neg py-1 pl-3 text-sm text-hh-neg" role="alert">
              {run.error}
            </p>
          )}

          {!r ? (
            run.status !== "error" && (
              <div className="mt-5">
                <Skeleton />
              </div>
            )
          ) : (
            <div className={`mt-5 flex flex-col gap-6 ${run.busy ? c.busy : ""}`}>
              <div>
                <div className={c.tabs} role="tablist" aria-label="Bracket options">
                  {TABS.map((x) => {
                    const ch = choiceOf(x.id)!;
                    const same = x.id !== "recommended" && ch.index === r.recommended.index;
                    return (
                      <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)}>
                        <span>{x.label}</span>
                        <small>
                          {ch.champion.abbr}
                          {same ? " · same" : ""}
                        </small>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-[13px] text-hh-muted">
                  {TABS.find((x) => x.id === tab)!.blurb}
                  {tab !== "recommended" && choice && choice.index === r.recommended.index && " Same bracket as the recommended one."}
                </p>
              </div>

              {choice && (
                <>
                  <div className={c.top}>
                    <Champion choice={choice} result={r} t={t} />
                    <Tiebreak result={r} />
                  </div>

                  <div>
                    <div className={c.stats}>
                      <Stat
                        label={`Points above the ${r.bar} bar`}
                        value={pts(choice.metrics.expAbove)}
                        sub={objective === "best4" ? "Sets the ranking" : "Best-4 view"}
                        tone={objective === "best4" ? "accent" : undefined}
                      />
                      <Stat
                        label="Expected JLCS points"
                        value={pts(choice.metrics.expPoints)}
                        sub={objective === "expected" ? "Sets the ranking" : "This event, for reference"}
                        tone={objective === "expected" ? "accent" : undefined}
                      />
                      <Stat label="Win the event" value={pct(choice.metrics.pFirst)} sub={`1 in ${Math.max(1, Math.round(1 / Math.max(choice.metrics.pFirst, 1e-9))).toLocaleString("en-US")}`} />
                      <Stat label="Top 10" value={pct(choice.metrics.pTop10)} />
                      <Stat label="Top 10%" value={pct(choice.metrics.pTop10pct)} />
                      <Stat
                        label="Beat Jingles"
                        value={pct(choice.metrics.pBeatRival)}
                        sub={choice.metrics.rivalEstimated ? "Estimated: his bracket isn't known, so vs a random entry" : r.rival && !r.rival.official ? "His bracket is predicted" : "vs his posted bracket"}
                      />
                    </div>
                    <p className={c.driver}>
                      {objective === "best4" ? (
                        <>
                          <b>What sets the pick:</b> expected JLCS points above a {r.bar}-point bar ({r.bar} is our estimate of what your 4th-best event will clear, so points under it likely never count). Expected JLCS points are shown for reference.
                        </>
                      ) : (
                        <>
                          <b>What sets the pick:</b> expected JLCS points for this event. Switch to Best-4 points to rank by what would count toward your season.
                        </>
                      )}{" "}
                      When the sims can&apos;t separate the top brackets, the one that wins the event more often gets the nod.
                    </p>
                  </div>

                  <div>
                    <h3 className={c.subhead}>The bracket</h3>
                    <div className="hidden md:block">
                      <BracketGrid choice={choice} config={config} data={data} t={t} />
                      <p className="mt-2 text-[12.5px] text-hh-muted">Highlighted: your pick. Percent: our head-to-head chance in that matchup.</p>
                    </div>
                    <div className="md:hidden">
                      <RoundList choice={choice} config={config} t={t} />
                    </div>
                  </div>

                  <div>
                    <h3 className={c.subhead}>Where it leaves chalk</h3>
                    {choice.rows.some((x) => x.offChalk) ? (
                      <ul className="flex flex-col">
                        {choice.rows
                          .filter((x) => x.offChalk)
                          .map((x) => (
                            <li key={x.slot} className={c.why}>
                              <span className="font-semibold text-hh-ink">
                                {x.teamAbbr} over {x.oppAbbr}
                              </span>
                              <span className="text-hh-muted"> · {x.roundName}</span>
                              <p className="mt-0.5 text-sm leading-snug text-hh-ink-2">{offChalkWhy(x, choice.champion.id)}</p>
                            </li>
                          ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-hh-ink-2">Every pick is the better seed.</p>
                    )}
                  </div>

                  <div>
                    <h3 className={c.subhead}>How it scores in JLCS points</h3>
                    <p className="mb-2 text-[13px] leading-snug text-hh-muted">
                      Chance of each finish in a field of {r.fieldSize.toLocaleString("en-US")}, before the +10 for beating Jingles. Chance every pick is right: {pct(choice.perfect)}.
                    </p>
                    <Distribution choice={choice} />
                  </div>
                </>
              )}
            </div>
          )}
        </Section>
      </div>

      <aside className="flex min-w-0 flex-col gap-10">
        {r && <WhyContrarian result={r} />}
        {r && <Estimates result={r} data={data} />}
        {aside}
      </aside>
    </div>
  );
}

function WhyContrarian({ result }: { result: ResultView }) {
  const rec = result.recommended.metrics;
  const safe = result.alternates.safe.metrics;
  const same = result.recommended.index === result.alternates.safe.index;
  const dExp = rec.expPoints - safe.expPoints;
  const ratio = times(rec.pFirst, safe.pFirst);
  return (
    <Section label="Why we go contrarian">
      <p className="text-[15px] leading-relaxed text-hh-ink-2">
        Only your best 4 of 10 event scores count, so a miss here costs little: the recommended bracket lands outside the top 10% <Num className="text-hh-ink">{pct(1 - rec.pTop10pct)}</Num> of the time, and a score under about {result.bar} points likely never makes your best 4.
      </p>
      <p className="mt-3 text-[15px] leading-relaxed text-hh-ink-2">
        Any event win locks a Finals spot, and{" "}
        {same ? (
          <>
            here the safest bracket is also the pick, winning the event <Num className="text-hh-ink">{pct(rec.pFirst)}</Num> of the time.
          </>
        ) : (
          <>
            this bracket wins the event <Num className="text-hh-ink">{pct(rec.pFirst)}</Num> of the time against <Num className="text-hh-ink">{pct(safe.pFirst)}</Num> for the safe one
            {Number.isFinite(ratio) && ratio >= 1.5 ? <> ({ratio.toFixed(1)}x as often)</> : null}, for{" "}
            {dExp < 0 ? (
              <>
                <Num className="text-hh-ink">{pts(-dExp)}</Num> fewer expected points this event.
              </>
            ) : (
              <>
                <Num className="text-hh-ink">{pts(dExp)}</Num> more expected points too.
              </>
            )}
          </>
        )}
      </p>
    </Section>
  );
}

function Estimates({ result, data }: { result: ResultView; data: ContestData }) {
  const items = [...result.estimates];
  if (!items.some((e) => e.startsWith("Field size"))) items.push(`Field size ${result.fieldSize.toLocaleString("en-US")} is an estimate until the group's entry count shows.`);
  items.push(`Best-4 bar of ${result.bar} points is an estimate.`);
  return (
    <Section label="What's estimated">
      <ul className="flex flex-col gap-2 text-[13.5px] leading-snug text-hh-ink-2">
        {items.map((e) => (
          <li key={e} className={c.bullet}>
            {e}
          </li>
        ))}
        {result.warnings.map((w) => (
          <li key={w} className={`${c.bullet} text-hh-neg`}>
            {w}
          </li>
        ))}
      </ul>
      {(data.notes?.length || data.sources.length) > 0 && (
        <Disclosure summary="Where the numbers come from" className="mt-2">
          <ul className="flex flex-col gap-2">
            {(data.notes ?? []).map((n) => (
              <li key={n} className={c.bullet}>
                {n}
              </li>
            ))}
            {data.sources.map((x) => (
              <li key={x.label} className={c.bullet}>
                {x.url ? (
                  <a href={x.url} className="underline decoration-hh-line underline-offset-2 hover:text-hh-accent-ink" rel="noreferrer" target="_blank">
                    {x.label}
                  </a>
                ) : (
                  x.label
                )}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </Section>
  );
}
