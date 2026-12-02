import { describe, expect, it } from "vitest";
import { dkUrl, parseDkOdds, type EspnOdds, type LiveGame } from "@/lib/live/espn";
import { parseShop, slipLink, type OddsGame } from "@/lib/picks/shop";
import { betLinks, shopGame } from "./bet-links";

// Shape copied from ESPN's NFL scoreboard, 2026-12-02 (KC at LAR).
const wrap = (pre: string) => `https://sportsbook.draftkings.com/gateway?s=__s__&wpsrc=413&wpcn=ESPN&preurl=${encodeURIComponent(pre)}`;
const EV = "https://sportsbook.draftkings.com/event/34118094";
const odds: EspnOdds[] = [
  {
    provider: { name: "DraftKings" },
    pointSpread: {
      home: { close: { line: "+2.5", odds: "-113", link: { href: wrap(`${EV}?outcomes=0HC84695527P250_1`) } } },
      away: { close: { line: "-2.5", odds: "-106", link: { href: wrap(`${EV}?outcomes=0HC84695527N250_3`) } } },
    },
    total: {
      over: { close: { line: "o42.5", odds: "-118", link: { href: wrap(`${EV}?outcomes=0OU84695527O4250_1`) } } },
      under: { close: { line: "u42.5", odds: "EVEN", link: { href: wrap(`${EV}?outcomes=0OU84695527U4250_3`) } } },
    },
    link: { href: wrap(EV) },
  },
];
const game = (withOdds = true): LiveGame => {
  const dk = withOdds ? parseDkOdds(odds) : undefined;
  return {
  id: "401873096",
  state: "pre",
  detail: "",
  away: { abbr: "KC", name: "Chiefs", location: "Kansas City", score: 0 },
  home: { abbr: "LAR", name: "Rams", location: "Los Angeles", score: 0 },
  ...(dk ? { dk } : {}),
  };
};

describe("dkUrl", () => {
  it("unwraps ESPN's redirect to the plain DraftKings link", () => {
    expect(dkUrl(wrap(`${EV}?outcomes=0ML1_1`))).toBe(`${EV}?outcomes=0ML1_1`);
  });
  it("refuses anything that isn't https DraftKings", () => {
    expect(dkUrl(wrap("https://evil.example.com/event/1"))).toBeUndefined();
    expect(dkUrl(wrap("http://sportsbook.draftkings.com/event/1"))).toBeUndefined();
    expect(dkUrl("https://sportsbook.draftkings.com/gateway?s=1")).toBeUndefined();
    expect(dkUrl("not a url")).toBeUndefined();
  });
});

describe("parseDkOdds", () => {
  it("reads each side's link and number", () => {
    const dk = parseDkOdds(odds)!;
    expect(dk.game).toBe(EV);
    expect(dk.awaySpread).toEqual({ href: `${EV}?outcomes=0HC84695527N250_3`, line: -2.5, odds: -106 });
    expect(dk.over?.line).toBe(42.5);
    expect(dk.under?.odds).toBe(100);
  });
  it("is empty with no odds", () => {
    expect(parseDkOdds(undefined)).toBeUndefined();
    expect(parseDkOdds([{ provider: { name: "DraftKings" } }])).toBeUndefined();
  });
});

describe("betLinks", () => {
  it("opens the exact bet when the number matches", () => {
    expect(betLinks(game(), undefined, { market: "spread", side: "away", line: -2.5 })).toEqual([{ book: "DraftKings", href: `${EV}?outcomes=0HC84695527N250_3`, slip: true }]);
  });
  it("says when DraftKings has moved off our number", () => {
    expect(betLinks(game(), undefined, { market: "spread", side: "home", line: 3.5 })[0].moved).toBe("now +2.5");
    expect(betLinks(game(), undefined, { market: "total", side: "under", line: 44 })[0].moved).toBe("now u42.5");
  });
  it("gives props the game page", () => {
    expect(betLinks(game(), undefined, { market: "game" })).toEqual([{ book: "DraftKings", href: EV, slip: false }]);
  });
  it("gives nothing when ESPN has no odds (started game)", () => {
    expect(betLinks(game(false), undefined, { market: "spread", side: "home", line: 2.5 })).toEqual([]);
  });
  it("adds FanDuel from the shop read when it carries a link", () => {
    const shop = { home: "LAR", away: "KC", commence: "2026-12-07T01:20:00Z", books: { fanduel: { title: "FanDuel", spread: { away: { point: -3, price: -110, link: "https://sportsbook.fanduel.com/addToBetslip?marketId=1&selectionId=2" } } } } };
    const links = betLinks(game(), shop, { market: "spread", side: "away", line: -2.5 });
    expect(links.map((l) => l.book)).toEqual(["DraftKings", "FanDuel"]);
    expect(links[1]).toMatchObject({ slip: true, moved: "now −3" });
  });
});

describe("FanDuel links from The Odds API", () => {
  it("keeps only usable book links", () => {
    expect(slipLink("https://sportsbook.fanduel.com/addToBetslip?marketId=1", "fanduel")).toBe("https://sportsbook.fanduel.com/addToBetslip?marketId=1");
    expect(slipLink("https://{state}.sportsbook.fanduel.com/x", "fanduel")).toBeUndefined();
    expect(slipLink("https://fanduel.com.evil.example/x", "fanduel")).toBeUndefined();
    expect(slipLink("https://sportsbook.fanduel.com/x", "betmgm")).toBeUndefined();
  });
  it("carries the outcome link through parseShop", () => {
    const body: OddsGame[] = [
      {
        id: "x",
        commence_time: "2026-12-07T01:20:00Z",
        home_team: "Los Angeles Rams",
        away_team: "Kansas City Chiefs",
        bookmakers: [{ key: "fanduel", title: "FanDuel", markets: [{ key: "spreads", outcomes: [{ name: "Kansas City Chiefs", price: -110, point: -3, link: "https://sportsbook.fanduel.com/addToBetslip?selectionId=9" } as never, { name: "Los Angeles Rams", price: -110, point: 3 }] }] }],
      },
    ];
    const [g] = parseShop("nfl", body, []);
    expect(g.books.fanduel.spread?.away?.link).toBe("https://sportsbook.fanduel.com/addToBetslip?selectionId=9");
    expect(g.books.fanduel.spread?.home?.link).toBeUndefined();
    expect(shopGame([g], g.away, g.home, "2026-12-07T01:20:00Z")).toBe(g);
    expect(shopGame([g], g.away, g.home, "2026-12-20T01:20:00Z")).toBeUndefined();
  });
});
