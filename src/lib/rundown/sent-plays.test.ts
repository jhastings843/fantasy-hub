import { describe, expect, it } from "vitest";
import { attdSentPlays, fbSentPlays } from "./sent-plays";

describe("fbSentPlays", () => {
  const days = [
    {
      date: "2026-12-05",
      bets: [
        // limitProps renamed it; the collector's id rides in src.
        { id: "prop|NBA|MEM at POR|Ty Jerome (MEM) first basket", src: "nba-firstbasket-ours|401|7", player: "Ty Jerome", stake: 1, price: 450, kickoff: "2026-12-06T03:00:00Z" },
        { id: "nba-firstbasket-ours|402|9", player: "Bam Adebayo", stake: 0.5, price: 500, kickoff: "2026-12-06T00:30:00Z" },
        { id: "nba-firstbasket-ours|403|4", stake: 1, price: 600, kickoff: "2026-12-06T01:00:00Z" },
      ],
    },
  ];

  it("grades only the sent bets, at the stake and price sent; ungraded games wait", () => {
    const plays = fbSentPlays(days, new Map([["401", "7"], ["402", "3"]]));
    expect(plays).toHaveLength(2);
    expect(plays[0]).toMatchObject({ day: "2026-12-05", result: "W", net: 4.5, label: "Ty Jerome", price: "+450" });
    expect(plays[1]).toMatchObject({ result: "L", net: -0.5, label: "Bam Adebayo" });
  });

  it("a game with no first basket recorded (null) is a loss", () => {
    expect(fbSentPlays(days, new Map([["403", null]]))).toMatchObject([{ result: "L", net: -1 }]);
  });
});

describe("attdSentPlays", () => {
  const graded = [
    {
      slug: "kc-at-la",
      at: "2026-12-04T01:15:00Z",
      rows: [
        { key: "cj-daniels", name: "CJ Daniels", dk: 300 },
        { key: "colby-parkinson", name: "Colby Parkinson", dk: 250 },
        { key: "andrew-armstrong", name: "Andrew Armstrong", dk: 400 },
      ],
      result: { "cj-daniels": 1, "colby-parkinson": 0, "andrew-armstrong": null },
    },
  ];

  it("grades sent bets by game and player; a player who didn't play is left out", () => {
    const plays = attdSentPlays(
      [
        { ref: "nfl-attd-ours|kc-at-la|cj-daniels", player: "CJ Daniels", stake: 1, price: 320, kickoff: "2026-12-04T01:15:00Z" },
        { ref: "nfl-attd-ours|kc-at-la|colby-parkinson", stake: 1, kickoff: "2026-12-04T01:15:00Z" },
        { ref: "nfl-attd-ours|kc-at-la|andrew-armstrong", stake: 1, price: 400, kickoff: "2026-12-04T01:15:00Z" },
        { ref: "nfl-attd-ours|buf-at-ne|someone", stake: 1, price: 200, kickoff: "2026-12-07T18:00:00Z" },
      ],
      graded,
    );
    expect(plays).toHaveLength(2);
    // The price sent wins over the board's.
    expect(plays[0]).toMatchObject({ day: "2026-12-03", result: "W", net: 3.2, label: "CJ Daniels", price: "+320" });
    expect(plays[1]).toMatchObject({ result: "L", net: -1, label: "Colby Parkinson", price: "+250" });
  });
});
