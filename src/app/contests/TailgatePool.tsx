"use client";

// Jack's $25 friends' pool ("Still Never Lost a Tailgate", ESPN CFP Bracket
// Challenge group). Reads the saved cash-pool run (scripts/contests-tailgate.mts
// -> data/contests/tailgate-2026.json); the field toggle and pot input redo the
// dollars exactly from each option's linear stats, no re-simulating.

import { useMemo, useState } from "react";
import type { ContestConfig, ContestData } from "@/lib/contests";
import { netVsA, optionNet, type CashBracket, type CashOption, type CashOptionId } from "@/lib/contests/cash";
import { TAILGATE_ASSUMPTIONS, TAILGATE_POOL, type TailgateFile } from "@/lib/contests/tailgate";
import { Chip, Num, Section, Stat } from "@/components/hh/ui";
import { BracketGrid, ChampionCard, RoundList, offChalkWhy, pct, useTeams, type GridRow, type Teams } from "./ContestsView";
import c from "./contests.module.css";
import t from "./tailgate.module.css";

/** A cash-pool bracket as bracket-view rows: off chalk = the worse seed picked. */
function gridRows(b: CashBracket, tm: Teams): GridRow[] {
  return b.rows.map((r) => ({ ...r, offChalk: (tm.seed.get(r.teamId) ?? 99) > (tm.seed.get(r.oppId) ?? 99) }));
}
const usd = (x: number) => `${x < -0.005 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;
const signed = (x: number) => `${x > 0.005 ? "+" : x < -0.005 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;

type TabId = "partner" | "best" | "jlcs";

const ORDER: CashOptionId[] = ["B", "A", "current", "C", "Bsimple", "freePair"];
const NOTE: Record<CashOptionId, string> = {
  B: "JLCS bracket in both groups, a Georgia bracket in your other slot.",
  A: "Best single bracket for this pool, JLCS bracket kept out of it.",
  current: "Your Georgia bracket alone (rest of it assumed).",
  C: "Only the JLCS bracket in this pool.",
  Bsimple: "Two entries with the best single as the partner: it overlaps the JLCS bracket.",
  freePair: "Best two brackets for this pool alone. Not possible: one slot has to hold the JLCS bracket.",
};

export default function TailgatePool({ run, stale, config, data }: { run: TailgateFile; stale: boolean; config: ContestConfig; data: ContestData }) {
  const [si, setSi] = useState(0);
  const [potText, setPotText] = useState(String(run.scenarios[0].pot));
  const [tab, setTab] = useState<TabId>("partner");
  const tm = useTeams(data);
  const sc = run.scenarios[si];
  const potNum = Math.round(Number(potText));
  const pot = Number.isFinite(potNum) && potNum >= 50 && potNum <= 5000 ? potNum : sc.pot;
  const extra = run.fee[1] - run.fee[0];

  const opt = useMemo(() => Object.fromEntries(sc.options.map((o) => [o.id, o])) as Record<CashOptionId, CashOption>, [sc]);
  const A = opt.A;
  const B = opt.B;
  const dB = netVsA(B, A, pot)!;
  const two = dB.mean > 2 * dB.se;
  const plan = two ? B : A;
  const pn = optionNet(plan, pot);
  const dCur = netVsA(opt.current, A, pot)!;
  const partnerIsCurrent = sc.partner.rows.every((r) => !r.changed);
  const bestChanges = sc.best.rows.filter((r) => r.changed).length;
  const jl = sc.jlcs.champion;

  const top = useMemo(() => {
    const [id, share] = Object.entries(data.public.champion).sort((a, b) => b[1] - a[1])[0] ?? [];
    const team = data.teams.find((x) => x.id === id);
    return team && share != null ? { id: team.id, abbr: team.abbr, share } : null;
  }, [data]);

  const pickScenario = (i: number) => {
    setSi(i);
    setPotText(String(run.scenarios[i].pot));
  };

  const TABS: { id: TabId; label: string; sub: string }[] = [
    { id: "partner", label: two ? "Your other slot" : "2-entry partner", sub: `${sc.partner.champion.abbr} champion` },
    { id: "best", label: "If 1 entry", sub: `${sc.best.champion.abbr} champion` },
    { id: "jlcs", label: "JLCS bracket", sub: `${jl.abbr} champion` },
  ];
  const shown = tab === "partner" ? sc.partner : tab === "best" ? sc.best : sc.jlcs;
  const rows = gridRows(shown, tm);
  const changed = new Set(shown.rows.filter((r) => r.changed).map((r) => r.slot));
  const showChanges = changed.size > 0 && (tab !== "partner" || !partnerIsCurrent);
  const marks = showChanges ? { slots: changed, label: "change" } : undefined;
  const pubKnown = shown.rows.find((r) => r.round === config.bracket.rounds.length - 1)?.pubKnown;

  return (
    <div className={c.layout}>
      <div className="flex min-w-0 flex-col gap-10">
        <Section label="$25 tailgate pool bracket" aside={<span>{`${TAILGATE_POOL.name} · ${sc.nOpp + (two ? 2 : 1)} brackets, $${pot + plan.potOffset} pot`}</span>}>
          {stale && (
            <p className="mb-4 border-l-2 border-hh-gold bg-[var(--hh-gold-soft)] py-2 pl-3 pr-3 text-sm text-hh-ink-2" role="status">
              <b className="font-semibold text-hh-ink">Out of date.</b> The CFP data changed since these numbers were run. Rerun scripts/contests-tailgate.mts.
            </p>
          )}

          <div className={c.controls}>
            <div className={c.ctl}>
              <span className={c.ctlLabel}>
                Field <span className={c.est}>estimate</span>
              </span>
              <div className={c.seg} role="group" aria-label="Brackets in the pool">
                {run.scenarios.map((s, i) => (
                  <button key={s.id} type="button" aria-pressed={si === i} onClick={() => pickScenario(i)}>
                    {s.nOpp + 1} brackets
                  </button>
                ))}
              </div>
            </div>
            <div className={c.ctl}>
              <label htmlFor="tailgate-pot" className={c.ctlLabel}>
                Pot with your $25 <span className={c.est}>estimate</span>
              </label>
              <div className="flex items-center gap-2">
                <span className="text-hh-muted">$</span>
                <input id="tailgate-pot" type="number" inputMode="numeric" min={50} max={5000} value={potText} onChange={(e) => setPotText(e.target.value)} className={c.input} />
                <span className="text-[12.5px] text-hh-muted">{si === 0 ? "All 19 pay." : "Wyatt and Devin out."} A 2nd entry adds ${extra}.</span>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-6">
            <div>
              <div className={c.tabs} style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }} role="tablist" aria-label="Tailgate brackets">
                {TABS.map((x) => (
                  <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)}>
                    <span>{x.label}</span>
                    <small>{x.sub}</small>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[13px] text-hh-muted">
                {tab === "partner" &&
                  (partnerIsCurrent
                    ? "Best partner for the JLCS bracket. It matches what we assume your Georgia bracket is (we can only see its champion), so check your ESPN picks against it."
                    : "Best partner for the JLCS bracket. Picks marked change differ from the Georgia bracket we assume you have.")}
                {tab === "best" && (
                  <>
                    Best single bracket if you only enter once. {bestChanges} pick{bestChanges === 1 ? " differs" : "s differ"} from your Georgia bracket; it is worth <Num className="text-hh-ink">{signed(-dCur.mean)}</Num> more than yours (give or take <Num>${dCur.se.toFixed(2)}</Num>).
                  </>
                )}
                {tab === "jlcs" && "The JLCS Event #1 pick (default settings). In the two-entry plan it goes in this group too."}
              </p>
            </div>

            <div className={c.top}>
              <ChampionCard ch={{ ...shown.champion, pubKnown }} top={top} t={tm} />
              <div className={c.tb}>
                <span className="text-xs text-hh-muted">The call · no tiebreaker, ties split</span>
                <Num className="text-[34px] font-semibold leading-none text-hh-ink">{two ? `$${run.fee[1]}` : `$${run.fee[0]}`}</Num>
                <span className="text-[13px] leading-snug text-hh-ink-2">
                  {two ? (
                    <>Two entries: the JLCS bracket ({jl.abbr}) in both groups and a Georgia bracket in your other slot. The 2nd entry adds <b>{signed(dB.mean)}</b> after its ${extra}.</>
                  ) : (
                    <>One entry. A 2nd entry changes expected profit by {signed(dB.mean)} after its ${extra}: not worth it.</>
                  )}
                </span>
                <span className="text-[12.5px] leading-snug text-hh-muted">Give or take ${dB.se.toFixed(2)}. Venmo {TAILGATE_POOL.venmo} before 8 PM ET Fri Dec 18.</span>
              </div>
            </div>

            <div>
              <div className={c.stats}>
                <Stat label="Expected profit" value={signed(pn.net)} sub={`${usd(pn.ev)} back on $${plan.cost}, give or take $${pn.se.toFixed(2)}`} tone="accent" />
                <Stat label="Finish 1st, ties included" value={pct(plan.pSole1 + plan.pShare1)} sub={`Alone ${pct(plan.pSole1)}, shared ${pct(plan.pShare1)}`} />
                <Stat label="Finish 2nd ($50)" value={pct(plan.pSecond)} sub="Ties for 2nd split it" />
              </div>
              <p className={c.driver}>
                <b>These are for the whole plan ({two ? "both entries" : "one entry"}), not just the bracket on screen.</b> 2nd place gets $50, 1st gets the rest, and a tie for 1st splits it. Ties are common here: every bracket scores in steps of 75.
              </p>
            </div>

            <div>
              <h3 className={c.subhead}>The bracket</h3>
              <div className="hidden md:block">
                <BracketGrid choice={{ rows }} config={config} data={data} t={tm} marks={marks} label={`${TABS.find((x) => x.id === tab)!.label} bracket`} />
                <p className="mt-2 text-[12.5px] text-hh-muted">Highlighted: your pick. Percent: our head-to-head chance in that matchup.{showChanges ? " Change: differs from the Georgia bracket we assume you have." : ""}</p>
              </div>
              <div className="md:hidden">
                <RoundList choice={{ rows }} config={config} t={tm} marks={marks} />
              </div>
            </div>

            <div>
              <h3 className={c.subhead}>Where it leaves chalk</h3>
              {rows.some((x) => x.offChalk) ? (
                <ul className="flex flex-col">
                  {rows
                    .filter((x) => x.offChalk)
                    .map((x) => (
                      <li key={x.slot} className={c.why}>
                        <span className="font-semibold text-hh-ink">
                          {x.teamAbbr} over {x.oppAbbr}
                        </span>
                        <span className="text-hh-muted"> · {x.roundName}</span>
                        <p className="mt-0.5 text-sm leading-snug text-hh-ink-2">{offChalkWhy(x as Parameters<typeof offChalkWhy>[0], shown.champion.id)}</p>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="text-sm text-hh-ink-2">Every pick is the better seed.</p>
              )}
            </div>

            <div>
              <h3 className={c.subhead}>Every way to play it</h3>
              <p className="mb-2 text-[13px] leading-snug text-hh-muted">Expected profit after the buy-in. The last column is against one entry with the best single bracket, on the same sims.</p>
              <ul className={t.opts}>
                {ORDER.map((id) => {
                  const o = opt[id];
                  const n = optionNet(o, pot);
                  const d = netVsA(o, A, pot);
                  return (
                    <li key={id} className={`${t.opt} ${o === plan ? t.optPick : ""}`}>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-hh-ink">{o.label}</span>
                          {o === plan && <Chip tone="accent">The call</Chip>}
                          {id === "freePair" && <Chip>Reference</Chip>}
                        </div>
                        <p className="mt-0.5 text-[13px] leading-snug text-hh-muted">
                          {NOTE[id]} ${o.cost}. 1st {pct(o.pSole1 + o.pShare1)}, 2nd {pct(o.pSecond)}.
                        </p>
                      </div>
                      <div className={t.optNums}>
                        <Num className={`text-[17px] font-semibold ${n.net >= 0 ? "text-hh-ink" : "text-hh-neg"}`}>{signed(n.net)}</Num>
                        <span>±{n.se.toFixed(2)}</span>
                      </div>
                      <div className={t.optNums}>
                        {d ? (
                          <>
                            <Num className={`text-[15px] ${d.mean > 0 ? "text-hh-accent-ink" : "text-hh-ink-2"}`}>{signed(d.mean)}</Num>
                            <span>±{d.se.toFixed(2)}</span>
                          </>
                        ) : (
                          <span className="text-[13px]">base</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-[12.5px] leading-snug text-hh-muted">± is one standard error, from {run.sims.report.toLocaleString("en-US")} simulated playoffs. The brackets were picked on a separate {run.sims.search.toLocaleString("en-US")}, out of {run.searched} candidates.</p>
            </div>
          </div>
        </Section>
      </div>

      <aside className="flex min-w-0 flex-col gap-10">
        <Section label="How to enter">
          <ol className={t.steps}>
            {two ? (
              <>
                <li>Keep your Georgia bracket in {TAILGATE_POOL.name}. Match it to the &ldquo;Your other slot&rdquo; picks.</li>
                <li>Your second ESPN bracket is the JLCS bracket. Join it to JLCS Event #1 and to this group.</li>
                <li>Venmo Zach ({TAILGATE_POOL.venmo}) ${run.fee[1]} for two entries.</li>
              </>
            ) : (
              <>
                <li>Change your bracket in {TAILGATE_POOL.name} to the &ldquo;If 1 entry&rdquo; picks.</li>
                <li>Keep the JLCS bracket in JLCS Event #1 only.</li>
                <li>Venmo Zach ({TAILGATE_POOL.venmo}) ${run.fee[0]}.</li>
              </>
            )}
            <li>All before 8 PM ET Friday, Dec 18 (first CFP game).</li>
          </ol>
        </Section>
        <Section label="What's assumed">
          <ul className="flex flex-col gap-2 text-[13.5px] leading-snug text-hh-ink-2">
            {TAILGATE_ASSUMPTIONS.map((x) => (
              <li key={x} className={c.bullet}>
                {x}
              </li>
            ))}
          </ul>
        </Section>
      </aside>
    </div>
  );
}
