"use client";

// The "Next lock" banner: which event locks next, a live countdown, and the
// entry checklist (ticks are kept on this device only).

import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { Check, Lock } from "lucide-react";
import { Num, Spotlight } from "@/components/hh/ui";
import c from "./contests.module.css";

const STEPS: { key: string; text: ReactNode }[] = [
  { key: "sub", text: <>Be subscribed to Jingles Labs on Substack.</> },
  {
    key: "group",
    text: (
      <>
        Join the ESPN group <b>JLCS Event #1</b> (password: <b>Jingles</b>).
      </>
    ),
  },
  { key: "one", text: <>Put exactly 1 bracket in the group.</> },
  { key: "name", text: <>Name the bracket your Substack username.</> },
  {
    key: "comment",
    text: (
      <>
        Comment <b className="hh-num">JLCS ENTRY: &lt;bracket name&gt;</b> on the JLCS post.
      </>
    ),
  },
  { key: "time", text: <>Do all of it before the first kickoff.</> },
];

/* ---- clock: one tick a second on the client, null on the server ---- */
function subscribeClock(cb: () => void) {
  const id = setInterval(cb, 1000);
  return () => clearInterval(id);
}
const clockNow = () => Math.floor(Date.now() / 1000);
const clockServer = () => null;

/* ---- checklist ticks in localStorage ---- */
const STORE_KEY = "contests:jlcs-1:checklist";
const STORE_EVENT = "contests-checklist";
function subscribeTicks(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(STORE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STORE_EVENT, cb);
  };
}
const readTicks = () => {
  try {
    return localStorage.getItem(STORE_KEY) ?? "";
  } catch {
    return "";
  }
};

function parts(sec: number) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return { d, h, m, s };
}

const lockLabel = (iso: string) =>
  `${new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`;

export default function NextLock({ locksAt, fixture }: { locksAt: string; fixture: boolean }) {
  const now = useSyncExternalStore(subscribeClock, clockNow, clockServer);
  const raw = useSyncExternalStore(subscribeTicks, readTicks, () => "");
  const done = new Set(raw.split(",").filter(Boolean));
  const toggle = useCallback((key: string) => {
    const s = new Set(readTicks().split(",").filter(Boolean));
    if (s.has(key)) s.delete(key);
    else s.add(key);
    try {
      localStorage.setItem(STORE_KEY, [...s].join(","));
    } catch {
      // private mode: ticks just won't stick
    }
    window.dispatchEvent(new Event(STORE_EVENT));
  }, []);

  const lockSec = Math.floor(Date.parse(locksAt) / 1000);
  const left = now === null ? null : lockSec - now;
  const t = left !== null && left > 0 ? parts(left) : null;
  const doneCount = STEPS.filter((s) => done.has(s.key)).length;

  return (
    <Spotlight
      label="Next lock"
      aside={
        <span>
          {doneCount} of {STEPS.length} steps done
        </span>
      }
    >
      <div className={c.lockGrid}>
        <div className="flex min-w-0 flex-col gap-3">
          <div>
            <p className="text-[13px] text-hh-muted">JLCS Event #1 · ESPN CFP Bracket Challenge</p>
            <p className="mt-1 font-[family-name:var(--font-barlow)] text-[28px] font-bold uppercase leading-none tracking-[0.01em] text-hh-ink sm:text-[32px]">
              Locks at first kickoff
            </p>
            <p className="mt-1.5 text-sm text-hh-ink-2">
              <Lock size={13} className="mr-1 inline -translate-y-px" aria-hidden />
              {lockLabel(locksAt)}
              {fixture && <span className={c.est}>fixture time, check ESPN</span>}
            </p>
          </div>
          <div className={c.clock} role="timer" aria-live="off" aria-label={t ? `${t.d} days ${t.h} hours ${t.m} minutes left` : "Countdown"}>
            {left !== null && left <= 0 ? (
              <span className="text-lg font-semibold text-hh-neg">Locked. Entries are closed.</span>
            ) : (
              (["d", "h", "m", "s"] as const).map((k) => (
                <span key={k} className={c.clockCell}>
                  <Num className={c.clockNum}>{t ? String(t[k]).padStart(k === "d" ? 1 : 2, "0") : "--"}</Num>
                  <span className={c.clockUnit}>{{ d: "days", h: "hrs", m: "min", s: "sec" }[k]}</span>
                </span>
              ))
            )}
          </div>
        </div>

        <div className="min-w-0">
          <ol className={c.steps}>
            {STEPS.map((s, i) => {
              const on = done.has(s.key);
              return (
                <li key={s.key}>
                  <button type="button" className={c.step} aria-pressed={on} onClick={() => toggle(s.key)}>
                    <span className={c.tick} aria-hidden>
                      {on ? <Check size={13} strokeWidth={3} /> : <span className="hh-num text-[11px]">{i + 1}</span>}
                    </span>
                    <span className={on ? c.stepDone : undefined}>{s.text}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-[13px] leading-snug text-hh-muted">
            ESPN lets you make 2 brackets. Only 1 can go in the JLCS group; the other is free for another pool.
          </p>
        </div>
      </div>
    </Spotlight>
  );
}
