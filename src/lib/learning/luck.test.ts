import { expect, it } from "vitest";
import { deflatedBar, luckCheck } from "./luck";

it.each([[1, 1.645], [10, 2.575829], [50, 3.090232]])("one-sided bar for %i trials", (n, expected) => {
  expect(deflatedBar(n)).toBeCloseTo(expected, 5);
});

it("uses the unrounded bar and includes equality", () => {
  expect(luckCheck(3.09, 50).cleared).toBe(false);
  expect(luckCheck(deflatedBar(50), 50).cleared).toBe(true);
  expect(deflatedBar(5, 0.025)).toBeCloseTo(deflatedBar(10), 8);
});
