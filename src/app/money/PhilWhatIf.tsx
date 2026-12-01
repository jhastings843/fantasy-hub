import { Disclosure } from "@/components/hh/ui";
import type { PhilSized, PhilTop3, PhilWhatIf as WhatIf } from "@/lib/money/types";
import s from "../picks/picks.module.css";
import m from "./money.module.css";

// Two folded "what ifs" under Phil's real record (trade-bot tradebot/phil_whatif.py,
// 2026-12-01). Paper replays of his own journal; nothing here was placed and
// neither changes what Phil does. Kept folded so they never lead the page.

const usd = (n: number, signed = false) =>
  `${signed && n > 0 ? "+" : n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: Math.abs(n) < 100 ? 2 : 0, maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 })}`;
const pct0 = (n: number) => `${Math.round(n * 100)}%`;
const cents = (p: number) => `${Math.round(p * 100)}¢`;
const tone = (n: number | null | undefined) => (n == null ? s.muted : n > 0 ? s.pos : n < 0 ? s.neg : "");
const shortDay = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const isErr = (x: object): x is { error: string } => "error" in x;
const RESULT: Record<string, string> = { won: "won", lost: "lost", open: "open", void: "void" };

function Sized({ d }: { d: PhilSized }) {
  const best = d.runs.reduce((a, b) => (b.pnl > a.pnl ? b : a), d.runs[0]);
  return (
    <div className={m.panel}>
      <h2 className={m.panelTitle}>Same bets, sized by confidence</h2>
      <p className={m.sub}>
        {`Phil's ${d.bets} real bets (${d.wins}-${d.losses}), same prices and results, but each stake set by how far his probability sat above the price (the Kelly rule), with no cap, on a ${usd(d.bankroll)} paper bankroll. A stake can't exceed cash not already in open bets.`}
      </p>
      <div className={m.scroll}><table className={s.table}>
        <thead><tr><th>Sizing</th><th>P&amp;L</th><th>Worst drop</th><th>Biggest bet</th></tr></thead>
        <tbody>
          <tr>
            <td>{d.actual.label}</td>
            <td className={`${s.num} ${tone(d.actual.pnl)}`}>{usd(d.actual.pnl, true)}</td>
            <td className={`${s.num} ${s.muted}`}>·</td>
            <td className={s.num}>$5</td>
          </tr>
          {d.runs.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              <td className={`${s.num} ${tone(r.pnl)}`}>{usd(r.pnl, true)}</td>
              <td className={`${s.num} ${s.neg}`}>{pct0(r.maxDrop)}</td>
              <td className={s.num}>{usd(r.biggest)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <p className={s.notice}>
        {`Read this with care: ${d.bets} bets is a tiny sample, and Kelly assumes Phil's probabilities are right. ${best.label} single bets reached ${usd(best.biggest)} of ${usd(d.bankroll)}, so two or three results decide the whole line. Phil's bet gate still treats none of his bet types as proven.`}
      </p>
      <Disclosure summary={`Every bet at full Kelly (${d.detail.length})`}>
        <div className={m.scroll}><table className={s.table}>
          <thead><tr><th>Market</th><th>Kelly</th><th>Stake</th><th>P&amp;L</th><th>At $5</th></tr></thead>
          <tbody>
            {[...d.detail].reverse().map((b) => (
              <tr key={`${b.ts}${b.question}`}>
                <td>
                  <span className={s.muted}>{shortDay(b.ts)} </span>
                  {b.question}
                  <span className={s.muted}>{` · ${b.outcome} at ${cents(b.entry)}, Phil said ${pct0(b.est)}`}</span>
                </td>
                <td className={s.num}>{pct0(b.kellyPct)}</td>
                <td className={s.num}>{b.stake != null ? usd(b.stake) : "·"}</td>
                <td className={`${s.num} ${tone(b.pnl)}`}>{b.pnl != null ? usd(b.pnl, true) : RESULT[b.status] ?? b.status}</td>
                <td className={`${s.num} ${tone(b.flatPnl)}`}>{b.flatPnl != null ? usd(b.flatPnl, true) : "·"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </Disclosure>
    </div>
  );
}

function Top3({ d }: { d: PhilTop3 }) {
  const settled = d.wins + d.losses;
  return (
    <div className={m.panel}>
      <h2 className={m.panelTitle}>{`Forced to open his top ${d.perDay} every day`}</h2>
      <p className={m.sub}>
        {`Each day Phil opens the ${d.perDay} markets with the most edge at the price he could get, out of everything he researched that day (bets and passes), ${usd(d.stake)} each, held until they settle. He has to open ${d.perDay} even on a day with no edge.`}
      </p>
      <div className={m.trackStrip}>
        <span><b className={`${s.num} ${tone(d.pnl)}`}>{usd(d.pnl, true)}</b>{`on ${usd(d.staked)} settled`}</span>
        <span><b className={s.num}>{`${d.wins}-${d.losses}`}</b>{`of ${settled} settled`}</span>
        <span><b className={s.num}>{d.open}</b>open</span>
        <span><b className={s.num}>{d.days}</b>days</span>
        <span><b className={`${s.num} ${s.neg}`}>{pct0(d.maxDrop)}</b>worst drop</span>
      </div>
      <p className={s.notice}>
        {`${d.picks} picks so far. ${d.negEdgePicks} had no edge at all and were opened only to make ${d.perDay}${d.shortDays ? `; on ${d.shortDays} ${d.shortDays === 1 ? "day" : "days"} he researched fewer than ${d.perDay} fillable markets` : ""}. Fills follow Phil's own rules (Yes at the ask, No at 1 minus the bid, no prices above 95¢).`}
      </p>
      <Disclosure summary={`Last ${d.recent.length} picks`}>
        <div className={m.scroll}><table className={s.table}>
          <thead><tr><th>Market</th><th>Edge</th><th>Result</th><th>P&amp;L</th></tr></thead>
          <tbody>
            {d.recent.map((p, i) => (
              <tr key={`${p.day}${i}`}>
                <td>
                  <span className={s.muted}>{shortDay(p.day)} </span>
                  {p.question}
                  <span className={s.muted}>{` · ${p.side} at ${cents(p.price)}${p.est != null ? `, Phil said ${pct0(p.est)}` : ""}${p.wasBet ? ", a real bet" : ""}`}</span>
                </td>
                <td className={`${s.num} ${tone(p.edge)}`}>{`${p.edge > 0 ? "+" : ""}${Math.round(p.edge * 100)}`}</td>
                <td>{RESULT[p.result]}</td>
                <td className={`${s.num} ${tone(p.result === "open" ? null : p.pnl)}`}>{p.result === "open" ? "·" : usd(p.pnl, true)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </Disclosure>
    </div>
  );
}

export function PhilWhatIf({ w }: { w: WhatIf }) {
  return (
    <>
      <Disclosure summary="What if: sized by confidence">
        {isErr(w.sized) ? <p className={s.notice}>{w.sized.error}</p> : <Sized d={w.sized} />}
      </Disclosure>
      <Disclosure summary="What if: top 3 a day">
        {isErr(w.top3) ? <p className={s.notice}>{w.top3.error}</p> : <Top3 d={w.top3} />}
      </Disclosure>
    </>
  );
}
