import { Disclosure } from "@/components/hh/ui";
import type { DayDeskClosed, DayDeskOpen, DayDeskSummary } from "@/lib/money/daydesk-shape";
import { Stats } from "./desks";
import s from "../picks/picks.module.css";
import m from "./money.module.css";

// Day Desk (~/Projects/day-desk, on Railway since 2026-12-07): a $25,000 paper desk that scans the whole
// US stock and ETF market, runs every signal past four gates, and stops for the day at +$1,000 or -$500.
// It posts this summary every 5 minutes (/api/money/daydesk).

const usd = (n: number, signed = false) => {
  const d = Math.abs(n) < 1000 ? 2 : 0;
  return `${signed && n > 0 ? "+" : n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
const tone = (n: number) => (n > 0 ? s.pos : n < 0 ? s.neg : "");
const etTime = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).replace(" ", "").toLowerCase();
const shortDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

/** Plain names for the desk's strategy keys (labels from the desk win when sent). */
const LANE: Record<string, string> = {
  emaPullback: "EMA pullback", gapGo: "Gap and go", orb5: "Opening-range breakout", noise: "Noise breakout",
  vwapTrend: "VWAP trend", lastHalfHour: "Last half hour", vwapReclaim: "VWAP reclaim", gapFade: "Gap fade", rsi2: "RSI(2) dip", powerHour: "Power hour",
};
const laneName = (key: string, label?: string) => LANE[key] ?? label ?? key;
const CLOSE: Record<string, string> = {
  EOD: "sold at the close", STOP: "stopped out", BREAKEVEN: "stopped at break-even", TARGET1: "took part at the first target", TARGET: "hit target",
  TRAIL: "trailing stop", VWAP_LOSS: "lost VWAP", LANE_EXIT: "setup broke", TIME_STOP: "time stop", DAY_DONE: "day target reached",
  DAY_STOP: "day stop hit", KILL_SWITCH: "kill switch", HALT: "trading halt", MANUAL: "closed by hand",
};
const closeText = (r: string) => CLOSE[r] ?? r.toLowerCase().replace(/_/g, " ");

function ago(ms: number) {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)}h ago`;
  return `${Math.round(min / 1440)}d ago`;
}

function chip(d: DayDeskSummary, stale: boolean): { text: string; cls: string } {
  if (stale) return { text: "Not reporting", cls: s.readL };
  if (d.today.status === "done") return { text: "Done for the day", cls: s.readW };
  if (d.today.status === "stopped") return { text: "Day stop hit", cls: s.readL };
  if (d.phase === "open" || d.phase === "closing") return d.killSwitch.active ? { text: "Paused", cls: s.readL } : { text: "Trading", cls: s.readW };
  if (d.phase === "pre") return { text: "Pre-market scan", cls: s.readTrack };
  return { text: "Market closed", cls: s.readTrack };
}

/** -$500 stop on the left, +$1,000 target on the right, today's P&L between. */
function DayTrack({ d }: { d: DayDeskSummary }) {
  const lo = d.today.stop;
  const hi = d.today.target;
  const at = (v: number) => Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100));
  const zero = at(0);
  const now = at(d.today.pnlUsd);
  const fill = d.today.pnlUsd >= 0 ? "var(--pos)" : "var(--neg)";
  return (
    <div className={m.botTrack} role="img" aria-label={`Today ${usd(d.today.pnlUsd, true)}: stops buying at ${usd(lo)} or ${usd(hi, true)}`}>
      <span className={m.botFill} style={{ left: `${Math.min(zero, now)}%`, width: `${Math.abs(now - zero)}%`, background: fill }} />
      <span className={`${m.botMark} ${m.botBrake}`} style={{ left: "0%" }}><span>{`stop ${usd(lo)}`}</span></span>
      <span className={m.botMark} style={{ left: `${zero}%` }}><span>$0</span></span>
      <span className={`${m.botMark} ${m.ddTarget}`} style={{ left: "100%" }}><span>{`done ${usd(hi, true)}`}</span></span>
      <span className={`${m.botMark} ${m.botNow}`} style={{ left: `${now}%` }}><span>{usd(d.today.pnlUsd, true)}</span></span>
    </div>
  );
}

const sideWord = (side: 1 | -1) => (side > 0 ? "Long" : "Short");

function OpenRow({ p }: { p: DayDeskOpen }) {
  return (
    <li className={m.grade}>
      <span><b>{p.sym}</b> <span className={`${m.tag} ${m.tagOpen}`}>{`${sideWord(p.side)} · open`}</span></span>
      <span className={`${s.num} ${tone(p.pnlUsd)}`}>{usd(p.pnlUsd, true)}</span>
      <span className={m.why}>{`${laneName(p.lane)}: ${p.qty} sh at ${usd(p.entry)}, now ${usd(p.last)}, stop ${usd(p.stop)}. Since ${etTime(p.openedAt)}`}</span>
    </li>
  );
}

function ClosedRow({ p }: { p: DayDeskClosed }) {
  return (
    <li className={m.grade}>
      <span><b>{p.sym}</b> <span className={m.tag}>{sideWord(p.side)}</span></span>
      <span className={`${s.num} ${tone(p.pnlUsd)}`}>{usd(p.pnlUsd, true)}</span>
      <span className={m.why}>{`${laneName(p.lane)}, ${etTime(p.openedAt)} to ${etTime(p.closedAt)}, ${closeText(p.closeReason)}. Why: ${p.reason}`}</span>
    </li>
  );
}

export function DayDeskPanel({ d, now }: { d: DayDeskSummary | null; now: number }) {
  if (!d) {
    return (
      <section className={s.section}>
        <div className={m.panel}>
          <div className={m.panelHead}><h2 className={m.panelTitle}>Day Desk <span className={m.pumpPill}>Paper</span></h2></div>
          <p className={m.sub}>Day Desk posts here every 5 minutes once it is connected.</p>
        </div>
      </section>
    );
  }
  const age = now - d.at;
  const stale = age > 20 * 60_000;
  const c = chip(d, stale);
  const total = d.equity - d.bank;
  const winsToday = d.closedToday.filter((p) => p.pnlUsd > 0).length;
  const main = d.lanes.filter((l) => l.main);
  const shadow = d.lanes.filter((l) => !l.main);
  const mo = d.month;
  const days = [...d.days].reverse().slice(0, 10);

  return (
    <section className={s.section} aria-label="Day Desk">
      <div className={m.panel}>
        <div className={m.panelHead}>
          <h2 className={m.panelTitle}>Day Desk <span className={m.pumpPill}>Paper</span></h2>
          <span className={`${s.readChip} ${c.cls}`}>{c.text}</span>
        </div>
        <p className={m.sub}>
          {`Scans the whole US stock and ETF market on real-time data and runs every signal past four gates (tradable, in play, trend, setup) before it buys. $${(d.bank / 1000).toFixed(0)}k of play money, up to $125 risked a trade. It stops buying for the day at ${usd(d.today.target, true)} or ${usd(d.today.stop)} and is always out by 3:55pm.`}
          {d.killSwitch.active && (d.phase === "open" || d.phase === "closing") && <><br />{`Paused: ${d.killSwitch.reason}.`}</>}
          {!d.feedConnected && (d.phase === "open" || d.phase === "closing") && <><br />The market data feed is down; it will not buy until it is back.</>}
        </p>

        <Stats
          label="Day Desk at a glance"
          items={[
            { k: "Balance", v: usd(d.equity), sub: `${usd(total, true)} on ${usd(d.bank)}`, tone: total > 0 ? "up" : total < 0 ? "down" : undefined },
            {
              k: d.phase === "after" || d.phase === "closed" ? `Last session (${shortDay(d.day)})` : "Today",
              v: usd(d.today.pnlUsd, true),
              sub: d.closedToday.length || d.open.length ? `${d.closedToday.length} closed (${winsToday} won), ${d.open.length} open` : "no trades yet",
              tone: d.today.pnlUsd > 0 ? "up" : d.today.pnlUsd < 0 ? "down" : undefined,
            },
            { k: "All time", v: `${d.stats.wins}-${d.stats.losses}`, sub: `won-lost, ${usd(d.stats.pnlUsd, true)}` },
            { k: `${monthName(mo.month)} after costs`, v: usd(mo.netUsd, true), sub: `$${mo.dataFeeUsd} data plan, $${mo.hostingUsd} hosting${mo.taxUsd ? `, ${usd(mo.taxUsd)} tax` : ""}`, tone: mo.netUsd > 0 ? "up" : mo.netUsd < 0 ? "down" : undefined },
          ]}
        />

        <DayTrack d={d} />

        <div>
          <h3 className={m.subHead}>{d.phase === "after" || d.phase === "closed" ? `Trades on ${shortDay(d.day)}` : "Today's trades"}</h3>
          {d.open.length === 0 && d.closedToday.length === 0 ? (
            <p className={m.sub}>No trades yet. It starts looking at 9:35am and buys only when a signal clears all four gates.</p>
          ) : (
            <ul className={m.grades}>
              {d.open.map((p) => <OpenRow key={`o${p.sym}${p.openedAt}`} p={p} />)}
              {d.closedToday.map((p) => <ClosedRow key={`c${p.sym}${p.openedAt}`} p={p} />)}
            </ul>
          )}
        </div>

        <div>
          <h3 className={m.subHead}>Strategies trading</h3>
          <ul className={m.grades}>
            {main.map((l) => (
              <li key={l.key} className={m.grade}>
                <span><b>{laneName(l.key, l.label)}</b></span>
                <span className={`${s.num} ${tone(l.pnlUsd)}`}>{l.trades ? usd(l.pnlUsd, true) : "·"}</span>
                <span className={m.why}>{l.trades ? `${l.trades} ${l.trades === 1 ? "trade" : "trades"}, ${l.wins} won${l.tradesToday ? `; ${l.tradesToday} today ${usd(l.pnlToday, true)}` : ""}` : "no trades yet"}</span>
              </li>
            ))}
          </ul>
        </div>

        {shadow.length > 0 && (
          <Disclosure summary={`What it is testing on the side (${shadow.length} strategies, no money)`}>
            <p>Each of these runs on its own $25,000 of pretend money with the same gates. Every Friday at 4:30pm the learner moves one onto the real desk after 30+ trades that clearly beat it, and benches a desk strategy that keeps losing. Every change shows on the dashboard and can be undone.</p>
            <ul className={m.grades}>
              {shadow.map((l) => (
                <li key={l.key} className={m.grade}>
                  <span>{laneName(l.key, l.label)}</span>
                  <span className={`${s.num} ${tone(l.pnlUsd)}`}>{l.trades ? usd(l.pnlUsd, true) : "·"}</span>
                  <span className={m.why}>{`${l.trades} ${l.trades === 1 ? "trade" : "trades"}${l.trades ? `, ${l.wins} won` : ""}`}</span>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}

        <Disclosure summary={`${monthName(mo.month)} statement`}>
          <ul className={m.grades}>
            <li className={m.grade}><span>Trading profit</span><span className={`${s.num} ${tone(mo.grossUsd)}`}>{usd(mo.grossUsd, true)}</span><span className={m.why}>{`${mo.trades} trades over ${mo.sessions} ${mo.sessions === 1 ? "session" : "sessions"}`}</span></li>
            <li className={m.grade}><span>Alpaca data plan</span><span className={`${s.num} ${s.neg}`}>{usd(-mo.dataFeeUsd)}</span><span className={m.why}>Algo Trader Plus, all on Day Desk</span></li>
            <li className={m.grade}><span>Railway hosting</span><span className={`${s.num} ${s.neg}`}>{usd(-mo.hostingUsd)}</span><span className={m.why}>estimate</span></li>
            <li className={m.grade}><span>Tax set-aside</span><span className={`${s.num} ${mo.taxUsd ? s.neg : ""}`}>{mo.taxUsd ? usd(-mo.taxUsd) : "$0"}</span><span className={m.why}>30% of a profitable month, nothing on a losing one</span></li>
            <li className={m.grade}><span><b>Net</b></span><span className={`${s.num} ${tone(mo.netUsd)}`}><b>{usd(mo.netUsd, true)}</b></span><span className={m.why}>Paper money: what the month would have cleared</span></li>
          </ul>
        </Disclosure>

        {days.length > 1 && (
          <Disclosure summary="Session by session">
            <ul className={m.grades}>
              {days.map((x) => (
                <li key={x.day} className={m.grade}>
                  <span>{shortDay(x.day)}</span>
                  <span className={`${s.num} ${tone(x.pnlUsd)}`}>{usd(x.pnlUsd, true)}</span>
                  <span className={m.why}>{`${x.trades} ${x.trades === 1 ? "trade" : "trades"}, ${x.wins} won`}</span>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}

        <a className={m.pumpLink} href={d.url} target="_blank" rel="noopener noreferrer">Open the live dashboard<span aria-hidden="true"> &#8599;</span></a>
        <p className={`${s.thin} ${stale ? m.stale : ""}`}>{`Updated ${ago(age)}. Posts every 5 minutes.`}</p>
      </div>
    </section>
  );
}
