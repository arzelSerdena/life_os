import type { EntryRead, MetricRead } from "../../client/types.gen";
import { addDays, periodRange, shiftPeriod } from "../../period";
import { currentTarget } from "./targets";

/** A metric's periods for its hero: its current target's period, else the week. */
export type HeroPeriod = "day" | "week" | "month" | "quarter" | "year";

export type Hero = {
  period: HeroPeriod;
  /** This period's value, null when nothing is counted yet. */
  value: number | null;
  /** This value minus the previous period's, null when either is missing. */
  delta: number | null;
  /** Whether the change is good, by the metric's direction (null when unchanged). */
  improving: boolean | null;
  /** The last SPARK_PERIODS periods' values, oldest first, the current one last. */
  spark: (number | null)[];
  /** Each spark point's period start. */
  starts: string[];
};

export const SPARK_PERIODS = 8;
const ZERO_WHEN_EMPTY = new Set<MetricRead["aggregation"]>(["sum", "count"]);

/** The entries combined the metric's way, as the API does (services/metric_targets.py). */
export function combine(
  aggregation: MetricRead["aggregation"],
  entries: readonly EntryRead[],
): number | null {
  if (entries.length === 0) return ZERO_WHEN_EMPTY.has(aggregation) ? 0 : null;
  switch (aggregation) {
    case "sum":
      return entries.reduce((total, entry) => total + entry.value, 0);
    case "average":
      return entries.reduce((total, entry) => total + entry.value, 0) / entries.length;
    case "count":
      return entries.filter((entry) => entry.value !== 0).length;
    default:
      return entries[entries.length - 1].value;
  }
}

function range(period: HeroPeriod, date: string): { start: string; end: string } {
  return period === "day" ? { start: date, end: date } : periodRange(period, date);
}

function shift(period: HeroPeriod, date: string, steps: number): string {
  return period === "day" ? addDays(date, steps) : shiftPeriod(period, date, steps);
}

/** The hero's numbers for `today`, from the metric's entries in date order. */
export function heroFor(metric: MetricRead, entries: readonly EntryRead[], today: string): Hero {
  const period: HeroPeriod = currentTarget(metric)?.period ?? "week";
  const spark: (number | null)[] = [];
  const starts: string[] = [];
  for (let back = SPARK_PERIODS - 1; back >= 0; back--) {
    const { start, end } = range(period, shift(period, today, -back));
    const inPeriod = entries.filter((entry) => entry.date >= start && entry.date <= end);
    spark.push(combine(metric.aggregation, inPeriod));
    starts.push(start);
  }
  const value = spark[spark.length - 1];
  const previous = spark[spark.length - 2];
  const delta = value === null || previous === null ? null : value - previous;
  const improving =
    delta === null || delta === 0 ? null : delta > 0 === (metric.direction === "higher");
  return { period, value, delta, improving, spark, starts };
}

/** "this week", "today", "this quarter". */
export function periodWord(period: HeroPeriod): string {
  return period === "day" ? "today" : `this ${period}`;
}
