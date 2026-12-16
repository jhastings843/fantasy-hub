"use client";

// Jack's $25 friends' pool ("Still Never Lost a Tailgate", ESPN CFP Bracket
// Challenge group). Reads the saved cash-pool run (scripts/contests-tailgate.mts
// -> data/contests/tailgate-2026.json); the field toggle and pot input redo the
// dollars exactly from each option's linear stats, no re-simulating.

import { useMemo, useState } from "react";
import { netVsA, optionNet, type CashBracket, type CashOption, type CashOptionId } from "@/lib/contests/cash";
import { TAILGATE_ASSUMPTIONS, TAILGATE_POOL, type TailgateFile } from "@/lib/contests/tailgate";
import { Chip, Num, Section, Stat } from "@/components/hh/ui";
import { TeamLogo } from "@/components/TeamLogo";
import c from "./contests.module.css";
import t from "./tailgate.module.css";

const pct = (x: number) => (x >= 0.995 ? ">99%" : x > 0 && x < 0.001 ? "<0.1%" : x < 0.1 ? `${(x * 100).toFixed(1)}%` : `${Math.round(x * 100)}%`);
const usd = (x: number) => `${x < -0.005 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;
const signed = (x: number) => `${x > 0.005 ? "+" : x < -0.005 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;

type TabId = "partner" | "best" | "jlcs";

function Rounds({ b, rounds, showChanges }: { b: CashBracket; rounds: string[]; showChanges: boolean }) {
  return (
    <div className={t.rounds}>
      {rounds.map((name, ri) => {
        const rows = b.rows.filter((r) => r.round === ri);
        if (!rows.length) return null;
        return (
          <div key={name} className="min-w-0">
            <h4 className="hh-label">{name}</h4>
            <ul>
              {rows.map((r) => (
                <li key={r.slot} className={`${c.listRow} ${showChanges && r.changed ? t.changed : ""}`}>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`${c.tag} ${c.tagStrong}`}>
                      <TeamLogo league="cfb" espnId={r.teamId} size={18} />
                      <span className={c.abbr}>{r.teamAbbr}</span>
                    </span>
                    <span className="text-[13px] text-hh-muted">over {r.oppAbbr}</span>
                    {showChanges && r.changed && <Chip tone="gold">Change</Chip>}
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
    </div>
  );
}

const ORDER: CashOptionId[] = ["B", "A", "current", "C", "Bsimple", "freePair"];
const NOTE: Record<CashOptionId, string> = {
  B: "JLCS bracket in both groups, a Georgia bracket in your other slot.",
  A: "Best single bracket for this pool, JLCS bracket kept out of it.",
  current: "Your Georgia bracket alone (rest of it assumed).",
  C: "Only the JLCS bracket in this pool.",
  Bsimple: "Two entries with the best single as the partner: it overlaps the JLCS bracket.",
  freePair: "Best two brackets for this pool alone. Not possible: one slot has to hold the JLCS bracket.",
};

export default function TailgatePool({ run, stale, rounds }: { run: TailgateFile; stale: boolean; rounds: string[] }) {
  const [si, setSi] = useState(0);
  const [potText, setPotText] = useState(String(run.scenarios[0].pot));
  const [tab, setTab] = useState<TabId>("partner");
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

  return (
    <Section id="tailgate" label="$25 tailgate pool" aside={<span>{TAILGATE_POOL.name} · ESPN group</span>}>
      {stale && (
        <p className="mb-4 border-l-2 border-hh-gold bg-[var(--hh-gold-soft)] py-2 pl-3 pr-3 text-sm text-hh-ink-2" role="status">
          <b className="font-semibold text-hh-ink">Out of date.</b> The CFP data changed since these numbers were run. Rerun scripts/contests-tailgate.mts.
        </p>
      )}

      <div className={t.head}>
        <div className={c.champ}>
          <div className={c.champKicker}>The call · locks 8 PM ET Fri Dec 18</div>
          <div className={t.callLine}>{two ? `Pay $${run.fee[1]} for two entries` : `Stick to one $${run.fee[0]} entry`}</div>
          <p className={c.champVerdict}>
            {two ? (
              <>
                Put the JLCS bracket ({jl.abbr} champion) in this group too, and {partnerIsCurrent ? "keep" : "use"} a Georgia bracket in your other slot. The second entry adds <b>{signed(dB.mean)}</b> in expected profit after its ${extra} (give or take ${dB.se.toFixed(2)}).
              </>
            ) : (
              <>
                A second entry with the JLCS bracket changes expected profit by {signed(dB.mean)} after its ${extra}. Not worth it. Enter the best single bracket below.
              </>
            )}
          </p>
        </div>

        <div className={c.tb}>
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
          <span className="text-[12.5px] leading-snug text-hh-muted">{si === 0 ? "Devin fills his bracket and pays." : "Devin sits out."}</span>
          <label htmlFor="tailgate-pot" className={`${c.ctlLabel} mt-2`}>
            Pot with your $25 <span className={c.est}>estimate</span>
          </label>
          <div className="flex items-center gap-2">
            <span className="text-hh-muted">$</span>
            <input id="tailgate-pot" type="number" inputMode="numeric" min={50} max={5000} value={potText} onChange={(e) => setPotText(e.target.value)} className={c.input} />
          </div>
          <span className="text-[12.5px] leading-snug text-hh-muted">A second entry adds ${extra}.</span>
        </div>
      </div>

      <div className={`${c.stats} mt-5`}>
        <Stat label="Expected profit" value={signed(pn.net)} sub={`${usd(pn.ev)} back on $${plan.cost}, give or take $${pn.se.toFixed(2)}`} tone="accent" />
        <Stat label="Finish 1st, ties included" value={pct(plan.pSole1 + plan.pShare1)} sub={`Alone ${pct(plan.pSole1)}, shared ${pct(plan.pShare1)}`} />
        <Stat label="Finish 2nd ($50)" value={pct(plan.pSecond)} sub="Ties for 2nd split it" />
      </div>
      <p className={c.driver}>
        <b>
          {two ? "Two entries" : "One entry"}, {sc.nOpp + (two ? 2 : 1)} brackets in all, ${pot + plan.potOffset} pot.
        </b> 2nd place gets $50, 1st gets the rest, and a tie for 1st splits it. Ties are common here: every bracket scores in steps of 75.
      </p>

      <div className="mt-8">
        <h3 className={c.subhead}>The brackets</h3>
        <div className={c.tabs} style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }} role="tablist" aria-label="Tailgate brackets">
          {TABS.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)}>
              <span>{x.label}</span>
              <small>{x.sub}</small>
            </button>
          ))}
        </div>
        <p className="mb-4 mt-2 max-w-[72ch] text-[13.5px] leading-snug text-hh-ink-2">
          {tab === "partner" &&
            (partnerIsCurrent
              ? "Best partner for the JLCS bracket. It matches what we assume your Georgia bracket is (we can only see its champion), so check your ESPN picks against it."
              : "Best partner for the JLCS bracket. Gold rows differ from the Georgia bracket we assume you have.")}
          {tab === "best" && (
            <>
              Best single bracket if you only enter once. {bestChanges} pick{bestChanges === 1 ? " differs" : "s differ"} from your Georgia bracket; it is worth <Num className="text-hh-ink">{signed(-dCur.mean)}</Num> more than yours (give or take <Num>${dCur.se.toFixed(2)}</Num>).
            </>
          )}
          {tab === "jlcs" && "The JLCS Event #1 pick from above (default settings). In the two-entry plan it goes in this group too."}
        </p>
        <Rounds b={shown} rounds={rounds} showChanges={tab !== "partner" || !partnerIsCurrent} />
        <p className="mt-2 text-[12.5px] leading-snug text-hh-muted">Ours: our chance the team wins that game. Public: share of ESPN brackets picking it to.</p>
      </div>

      <div className="mt-8">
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

      <div className={t.foot}>
        <div>
          <h3 className={c.subhead}>How to enter</h3>
          <ol className={t.steps}>
            {two ? (
              <>
                <li>Keep your Georgia bracket in {TAILGATE_POOL.name}. Match it to the picks above.</li>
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
        </div>
        <div>
          <h3 className={c.subhead}>What&apos;s assumed</h3>
          <ul className="flex flex-col gap-2 text-[13.5px] leading-snug text-hh-ink-2">
            {TAILGATE_ASSUMPTIONS.map((x) => (
              <li key={x} className={c.bullet}>
                {x}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}
