import { expect, test } from "vitest";
import type { EntryRead, MetricRead } from "../../client/types.gen";
import { combine, heroFor } from "./hero";

const entry = (date: string, value: number): EntryRead => ({
  id: date,
  metric_id: "m",
  date,
  value,
  note: null,
  created_at: null,
  updated_at: null,
});

const metric = {
  id: "m",
  aggregation: "sum",
  direction: "higher",
  targets: [],
} as unknown as MetricRead;

test("combine follows the aggregation, and an empty sum or count is zero", () => {
  const entries = [entry("2026-11-16", 2), entry("2026-11-17", 0), entry("2026-11-18", 4)];
  expect(combine("sum", entries)).toBe(6);
  expect(combine("average", entries)).toBe(2);
  expect(combine("latest", entries)).toBe(4);
  expect(combine("count", entries)).toBe(2);
  expect(combine("sum", [])).toBe(0);
  expect(combine("average", [])).toBeNull();
});

test("the hero compares this week with last week", () => {
  const entries = [entry("2026-11-10", 5), entry("2026-11-16", 3), entry("2026-11-18", 4)];
  const hero = heroFor(metric, entries, "2026-11-18");
  expect(hero.period).toBe("week");
  expect(hero.value).toBe(7);
  expect(hero.delta).toBe(2);
  expect(hero.improving).toBe(true);
  expect(hero.spark).toHaveLength(8);
  expect(hero.starts.at(-1)).toBe("2026-11-16");
});

test("lower is better turns a rise into a worsening", () => {
  const lower = { ...metric, direction: "lower" } as MetricRead;
  const hero = heroFor(lower, [entry("2026-11-10", 1), entry("2026-11-17", 3)], "2026-11-18");
  expect(hero.improving).toBe(false);
});
