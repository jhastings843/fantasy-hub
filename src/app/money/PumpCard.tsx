import type { PumpSummary } from "@/lib/money/pump";
import s from "../picks/picks.module.css";
import m from "./money.module.css";

const usd = (n: number, signed = false) => {
  const d = Math.abs(n) < 100 ? 2 : 0;
  return `${signed && n > 0 ? "+" : n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
const tone = (n: number) => (n > 0 ? s.pos : n < 0 ? s.neg : "");

function ago(ms: number) {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)}h ago`;
  return `${Math.round(min / 1440)}d ago`;
}

function Row({ name, total, today, detail, note }: { name: string; total: number | null; today: number | null; detail: string; note?: string }) {
  return (
    <div className={m.pumpRow}>
      <div className={m.pumpName}>
        <strong>{name}</strong>
        <span className={m.pumpDetail}>{note ?? detail}</span>
      </div>
      {total === null || today === null ? (
        <span className={m.pumpDetail}>No numbers</span>
      ) : (
        <div className={m.pumpNums}>
          <span className={m.pumpBig}><span className={tone(total)}>{usd(total, true)}</span><small>total</small></span>
          <span className={m.pumpMid}><span className={tone(today)}>{usd(today, true)}</span><small>today</small></span>
        </div>
      )}
    </div>
  );
}

/** A small Money overview card: Pump Desk's two paper desks, P&L and a link. `now` is read per request by the caller. */
export function PumpCard({ p, now }: { p: PumpSummary | null; now: number }) {
  const age = p ? now - p.at : null;
  const stale = age !== null && age > 15 * 60_000;
  const { script: sc, grok: g } = p ?? {};
  return (
    <section className={`${m.panel} ${m.pump}`} aria-label="Pump Desk">
      <div className={m.panelHead}>
        <h2 className={m.panelTitle}>Pump Desk <span className={`${m.pumpPill}`}>Paper</span></h2>
        <span className={`${m.pumpAge} ${stale ? m.stale : ""}`}>{p && age !== null ? `updated ${ago(age)}` : "no data yet"}</span>
      </div>
      {p && sc && g ? (
        <>
          <Row
            name="Script"
            total={sc.pnlTotalUsd}
            today={sc.pnlTodayUsd}
            detail={`${sc.wins}-${sc.losses} W-L, ${sc.open} open`}
            note={sc.killSwitch ? `Kill switch on, ${sc.wins}-${sc.losses} W-L, ${sc.open} open` : !sc.feedConnected ? `Feed down, ${sc.wins}-${sc.losses} W-L, ${sc.open} open` : undefined}
          />
          <Row
            name="Grok Bot"
            total={g.connected ? g.pnlTotalUsd : null}
            today={g.connected ? g.pnlTodayUsd : null}
            detail={`${g.buysToday} buys, ${g.sellsToday} sells today`}
            note={g.connected ? undefined : "Not connected"}
          />
          <a className={m.pumpLink} href={p.url} target="_blank" rel="noopener noreferrer">Open dashboard<span aria-hidden="true"> &#8599;</span></a>
        </>
      ) : (
        <p className={m.sub}>Pump Desk posts a summary here every 5 minutes once it is connected.</p>
      )}
    </section>
  );
}
