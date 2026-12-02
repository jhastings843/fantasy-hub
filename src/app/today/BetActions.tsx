"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Check, ExternalLink } from "lucide-react";
import type { BookLink } from "@/lib/today/bet-links";
import { markPlaced } from "./actions";

// The row under a Today bet: one button per book that opens the slip with the
// bet on it, and Placed, which ticks it off (Jack, 2026-12-02). Placing is
// still Jack's tap at the book; this only gets him there and keeps count.

const BTN =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-[6px] border border-hh-line bg-hh-panel px-3 text-xs font-semibold text-hh-ink-2 transition-colors hover:border-hh-accent hover:text-hh-accent-ink focus:outline-none focus-visible:border-hh-accent disabled:opacity-50 sm:h-9";
const BTN_DONE =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-[6px] border border-transparent bg-[var(--hh-pos-soft)] px-3 text-xs font-semibold text-hh-pos transition-colors hover:border-hh-pos focus:outline-none focus-visible:border-hh-pos disabled:opacity-50 sm:h-9";

export function BetActions({ slipKey, links, placed, canMark, label }: { slipKey: string; links: BookLink[]; placed: boolean; canMark: boolean; label: string }) {
  const [shown, setShown] = useOptimistic(placed);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!links.length && !canMark) return null;

  const toggle = () =>
    start(async () => {
      setError(null);
      setShown(!shown);
      const r = await markPlaced(slipKey, !shown);
      if (!r.ok) setError(r.error);
    });

  return (
    <div className="flex flex-wrap items-center gap-2 pb-3 pl-[40px]">
      {links.map((l) => (
        <a
          key={l.book}
          href={l.href}
          target="_blank"
          rel="noopener noreferrer"
          className={BTN}
          aria-label={`${l.slip ? `Add ${label} to a ${l.book} bet slip` : `Open the game at ${l.book}`}${l.moved ? `, ${l.book} is ${l.moved}` : ""}`}
        >
          {l.book}
          {!l.slip && <span className="font-normal text-hh-muted">game</span>}
          {l.moved && <span className="hh-num font-normal text-hh-gold">{l.moved}</span>}
          <ExternalLink size={13} aria-hidden />
        </a>
      ))}
      {canMark && (
        <button type="button" onClick={toggle} disabled={pending} aria-pressed={shown} className={shown ? BTN_DONE : BTN}>
          <Check size={14} strokeWidth={2.4} aria-hidden />
          {shown ? "Placed" : "Mark placed"}
        </button>
      )}
      {error && (
        <span role="status" className="text-xs text-hh-neg">
          {error}
        </span>
      )}
    </div>
  );
}
