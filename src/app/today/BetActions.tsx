import { ExternalLink } from "lucide-react";
import type { BookLink } from "@/lib/today/bet-links";

// The row under a bet: one button per book that opens the slip with the bet on
// it (Jack, 2026-12-02). Placing is still Jack's tap at the book.

const BTN =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-[6px] border border-hh-line bg-hh-panel px-3 text-xs font-semibold text-hh-ink-2 transition-colors hover:border-hh-accent hover:text-hh-accent-ink focus:outline-none focus-visible:border-hh-accent sm:h-9";

export function BetActions({ links, label }: { links: BookLink[]; label: string }) {
  if (!links.length) return null;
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
    </div>
  );
}
