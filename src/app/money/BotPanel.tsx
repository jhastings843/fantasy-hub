import { Disclosure } from "@/components/hh/ui";
import type { DaytradeBot } from "@/lib/money/types";
import { LineChart } from "./Chart";
import { Stats } from "./desks";
import s from "../picks/picks.module.css";
import m from "./money.module.css";

// The $200 Alpaca day-trade bot (trade-bot tradebot/daytrade.py, on Railway since 2026-12-03). Unlike the
// breakout desk below it, this one trades a real account: paper until one clean session proves the plumbing,
// then live, all-in on each signal, stopped for good if the balance reaches the $50 brake.

const usd = (n: number, signed = false) =>
  `${signed && n > 0 ? "+" : n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "-" : ""}${Math.abs(n * 100).toFixed(1)}%`;
const tone = (n: number | null | undefined) => (n == null ? s.muted : n > 0 ? s.pos : n < 0 ? s.neg : "");
const shortDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const clock = (hm: string) => {
  const [h, mm] = hm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
};
const asOfText = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

function status(d: DaytradeBot): { chip: string; cls: string; line: string } {
  if (d.killed) return { chip: "Stopped", cls: s.readL, line: `Stopped by the brake or the kill switch. Nothing trades until it is restarted on purpose.` };
  if (d.mode === "live") return { chip: "Live", cls: s.readW, line: `Trading the real account${d.goliveSince ? ` since ${shortDay(d.goliveSince)}` : ""}. Every buy and sell is also emailed.` };
  if (d.mode === "paper") return { chip: "Paper dry run", cls: s.readTrack, line: "Trading play money until one session has a full buy and sell that matches the nightly replay. Then it switches to the real account on its own and emails you." };
  return { chip: "Off", cls: s.readTrack, line: "Switched off (DAYTRADE_MODE=off in Railway)." };
}

function BrakeTrack({ d }: { d: DaytradeBot }) {
  const top = Math.max(d.start * 1.5, d.equity * 1.1);
  const at = (v: number) => `${Math.min(100, Math.max(0, (v / top) * 100))}%`;
  const fill = d.equity >= d.start ? "var(--pos)" : d.equity - d.floor < (d.start - d.floor) / 3 ? "var(--neg)" : "color-mix(in srgb, var(--neg) 55%, var(--track))";
  return (
    <div className={m.botTrack} role="img" aria-label={`Balance ${usd(d.equity)}, deposited ${usd(d.start)}, brake at ${usd(d.floor)}`}>
      <span className={m.botFill} style={{ width: at(d.equity), background: fill }} />
      <span className={`${m.botMark} ${m.botBrake}`} style={{ left: at(d.floor) }}><span>{`brake ${usd(d.floor)}`}</span></span>
      <span className={m.botMark} style={{ left: at(d.start) }}><span>{`deposited ${usd(d.start).replace(".00", "")}`}</span></span>
      <span className={`${m.botMark} ${m.botNow}`} style={{ left: at(d.equity) }}><span>{usd(d.equity)}</span></span>
    </div>
  );
}

export function BotPanel({ d }: { d: DaytradeBot }) {
  const st = status(d);
  const ret = d.equity / d.start - 1;
  const todayTrips = d.trades.filter((t) => t.day === d.today.day);
  const todayPnl = todayTrips.reduce((a, t) => a + (t.pnl ?? 0), 0);
  const curve = d.days.filter((x) => x.end != null);
  const trips = [...d.trades].reverse().slice(0, 12);
  const ps = d.pickStats;

  return (
    <section className={s.section}>
      <div className={m.panel}>
        <div className={m.panelHead}>
          <h2 className={m.panelTitle}>Alpaca bot</h2>
          <span className={`${s.readChip} ${st.cls}`}>{st.chip}</span>
        </div>
        <p className={m.sub}>
          {`Funded from Fidelity ($200 to start, then $25 a week), run by trade-bot on Railway. ${st.line}`}
          {d.lane && <><br />{`Strategy: ${d.lane.label}.`}</>}
          {d.leverFrom != null && (
            <><br />{d.lever && d.lever > 1
              ? `Betting ${d.lever}x the balance (borrowed intraday from Alpaca, always sold by 3:55pm).`
              : `Betting 1x the balance; ${d.leverMax ?? 1.25}x once it reaches ${usd(d.leverFrom).replace(".00", "")}.`}</>
          )}
        </p>

        <Stats
          label="Alpaca bot at a glance"
          items={[
            { k: d.mode === "live" ? "Balance" : "Paper balance", v: usd(d.equity), sub: `${pct(ret)} on ${usd(d.start).replace(".00", "")} ${d.mode === "live" ? "deposited" : "of play money"}`, tone: ret > 0 ? "up" : ret < 0 ? "down" : undefined },
            { k: "Above the brake", v: usd(d.equity - d.floor), sub: `stops at ${usd(d.floor).replace(".00", "")}, 25% of deposits` },
            {
              k: "Today",
              v: d.today.holding ? `Holding ${d.today.holding}` : todayTrips.length ? usd(todayPnl, true) : "Flat",
              sub: todayTrips.length ? `${todayTrips.length} round ${todayTrips.length === 1 ? "trip" : "trips"}` : d.today.holding ? "sells by 3:55pm" : "no trades yet",
              tone: !d.today.holding && todayTrips.length ? (todayPnl > 0 ? "up" : todayPnl < 0 ? "down" : undefined) : undefined,
              small: !!d.today.holding,
            },
            ...(d.liveAccount && d.mode !== "live" ? [{ k: "Real account", v: usd(d.liveAccount.equity), sub: "untouched until go-live" }] : []),
          ]}
        />

        <BrakeTrack d={d} />

        {curve.length >= 2 && (
          <LineChart
            series={[{ label: "Balance at the close", points: curve.map((x) => ({ x: Date.parse(`${x.day}T21:00:00Z`), y: x.end! })), tone: "auto" }]}
            baseline={d.start}
            format={(y) => `$${y.toFixed(0)}`}
            height={200}
            width={900}
            ariaLabel="The Alpaca bot's balance at each close"
          />
        )}

        <div>
          <h3 className={m.subHead}>Trades</h3>
          {trips.length === 0 ? (
            <p className={m.sub}>No trades yet. The strategy only checks at 10:30, 11:30, 12:30, 1:30, 2:30 and 3:30, and many days it never gets a signal.</p>
          ) : (
            <ul className={m.grades}>
              {trips.map((t) => (
                <li key={`${t.day}${t.in}${t.symbol}`} className={m.grade}>
                  <span><b>{t.symbol}</b> <span className={`${s.num} ${s.muted}`}>{shortDay(t.day)}</span></span>
                  <span className={`${s.num} ${tone(t.pnl)}`}>{t.pnl != null ? `${usd(t.pnl, true)} (${pct(t.pnl / (t.cost || 1))})` : "·"}</span>
                  <span className={m.why}>{`Bought ${t.cost != null ? usd(t.cost) : ""} at ${clock(t.in)}, sold${t.proceeds != null ? ` for ${usd(t.proceeds)}` : ""} at ${clock(t.out)}`}</span>
                </li>
              ))}
            </ul>
          )}
          {d.today.holding && <p className={s.thin}>{`Holding ${d.today.holding} now. It sells at the next check that says so, or at 3:55pm at the latest.`}</p>}
        </div>

        <Disclosure summary={`What the learner is watching (${d.variants} strategy versions)`}>
          <p>
            {`Every night at 4:10 the bot replays all ${d.variants} versions on the day's real bars. ${d.passedCount} of them passed the backtest; on Saturdays the learner can switch the bot to one of those only after 30+ forward trades that clearly beat the current one, at most once every 14 days.`}
          </p>
          {d.learner && <p>{`Last Saturday review (${shortDay(d.learner.date)}): ${d.learner.action}${d.learner.why ? `, ${d.learner.why}` : ""}.`}</p>}
          {d.board.length === 0 ? (
            <p className={s.thin}>No forward record yet. It starts with tonight&apos;s replay; the first Saturday review fills this in.</p>
          ) : (
            <ul className={m.grades}>
              {d.board.map((b) => (
                <li key={b.key} className={m.grade}>
                  <span>{b.passed && <span className={`${m.tag} ${m.tagOpen}`}>passed</span>}{b.label}{b.key === d.lane?.key ? " (live)" : ""}</span>
                  <span className={`${s.num} ${tone(b.meanBp)}`}>{b.meanBp != null ? `${b.meanBp > 0 ? "+" : ""}${(b.meanBp / 100).toFixed(2)}% avg` : "·"}</span>
                  <span className={m.why}>{`${b.n} forward ${b.n === 1 ? "trade" : "trades"}`}</span>
                </li>
              ))}
            </ul>
          )}
          <p className={s.thin}>{`Forward record: ${d.forwardDays} ${d.forwardDays === 1 ? "session" : "sessions"}.`}</p>
        </Disclosure>

        {ps && (
          <Disclosure summary="How the live strategy did in the backtest">
            <p>
              {`2016 to 2026, ${ps.n.toLocaleString("en-US")} trades, all-in each time: $200 grew to ${usd(ps.allIn200).replace(/\.\d\d$/, "")}, with a worst drop of ${Math.abs(ps.allInMaxDD)}% along the way. Since 2025 (data it never saw while being picked): $200 to ${usd(ps.holdoutAllIn200)}.`}
            </p>
            <p className={s.thin}>A backtest is the best case. Real fills, bad weeks and a strategy that stops working are why the brake exists.</p>
          </Disclosure>
        )}

        <p className={s.thin}>{`Updated ${asOfText(d.asOf)} ET. Refreshes hourly during the session and after the close.`}</p>
      </div>
    </section>
  );
}
