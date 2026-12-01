import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { EntryRead, MetricRead } from "../../client/types.gen";
import { today } from "../../period";
import { shortDate } from "../life-areas/overview/format";
import { Sparkline } from "../routines/Sparkline";
import { formatValue, valueParts } from "./format";
import { heroFor, periodWord } from "./hero";

/**
 * The metric's headline: this period's value in large tabular figures, the change from
 * the previous period, and a sparkline of recent periods that shows on hover.
 */
export function MetricHero({
  metric,
  entries,
}: {
  metric: MetricRead;
  entries: readonly EntryRead[];
}) {
  const hero = heroFor(metric, entries, today());
  const parts = hero.value === null ? null : valueParts(hero.value, metric);
  const Arrow = (hero.delta ?? 0) >= 0 ? ArrowUpRight : ArrowDownRight;
  const tone =
    hero.improving === null
      ? "text-(--text-tertiary)"
      : hero.improving
        ? "text-(--color-positive-600)"
        : "text-(--color-negative-600)";
  return (
    <section aria-label="Current value" className="group flex items-end gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="type-label text-(--text-tertiary) first-letter:uppercase">
          {periodWord(hero.period)}
        </span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-[28px] leading-8 font-semibold text-(--text-primary) tabular-nums">
            {parts ? parts.number : "—"}
          </span>
          {parts?.unit && <span className="type-body text-(--text-secondary)">{parts.unit}</span>}
        </span>
        {hero.delta !== null && hero.delta !== 0 && (
          <span className={`flex items-center gap-0.5 type-meta tabular-nums ${tone}`}>
            <Arrow aria-hidden className="size-3.5" />
            {hero.delta > 0 ? "+" : "−"}
            {formatValue(Math.abs(hero.delta), metric)} vs last {hero.period}
          </span>
        )}
      </div>
      <div className="ml-auto opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
        <Sparkline
          points={hero.spark}
          tips={hero.spark.map((value, index) =>
            value === null
              ? `${shortDate(hero.starts[index])}: nothing`
              : `${shortDate(hero.starts[index])}: ${formatValue(value, metric)}`,
          )}
          good={hero.improving !== false}
        />
      </div>
    </section>
  );
}
