import { afterEach, expect, test, vi } from "vitest";
import { currentTier } from "./layout";

function stubWidth(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: Number(query.match(/max-width: (\d+)px/)?.[1] ?? 0) >= width,
  }));
}

afterEach(() => vi.unstubAllGlobals());

test.each([
  [1440, "wide"],
  [1280, "wide"],
  [1279, "laptop"],
  [768, "laptop"],
  [767, "mobile"],
  [390, "mobile"],
])("a %i px window is %s", (width, tier) => {
  stubWidth(width);
  expect(currentTier()).toBe(tier);
});
