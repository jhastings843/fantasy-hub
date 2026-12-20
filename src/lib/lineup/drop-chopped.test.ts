import { describe, expect, it } from "vitest";
import { dropChopped, type LeagueLineup } from "./build";

const league = (name: string, rosterSize: number, error: string | null = null) =>
  ({
    leagueId: name,
    leagueName: name,
    roster: Array.from({ length: rosterSize }, (_, i) => ({ id: String(i) })),
    error,
  }) as unknown as LeagueLineup;

describe("dropChopped", () => {
  it("drops a league whose roster was emptied by a chop", () => {
    const out = dropChopped([league("Dah Chopped League", 0), league("Sunday Scaries #2", 16)]);
    expect(out.map((l) => l.leagueName)).toEqual(["Sunday Scaries #2"]);
  });

  it("keeps a league that failed to load, so the error still surfaces", () => {
    const out = dropChopped([league("Broken", 0, "Sleeper timed out")]);
    expect(out).toHaveLength(1);
  });
});
