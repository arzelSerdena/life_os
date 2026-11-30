import { X } from "lucide-react";
import type { LifeAreaRead } from "../../client/types.gen";
import { useTaskBoard } from "../../stores/taskBoardStore";
import type { Priority } from "./board";
import { useClearFilters } from "./FilterMenu";
import type { AreaKey, Filters, FilterView } from "./filters";

const PRIORITY_NAMES: Record<Priority, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  none: "No priority",
};

/**
 * The view's active filters as pills under the header ("Hiding: High ×"), with Clear all;
 * nothing at all when no filter is on.
 */
export function FilterPills({
  view,
  filters,
  lifeAreas,
}: {
  view: FilterView;
  filters: Filters;
  lifeAreas: readonly LifeAreaRead[];
}) {
  const setFilters = useTaskBoard((state) => state.setFilters);
  const clearAll = useClearFilters(view);
  const areaName = (key: AreaKey) =>
    key === "none" ? "No area" : (lifeAreas.find((area) => area.id === key)?.title ?? "An area");

  const pills = [
    ...filters.hiddenPriorities.map((priority) => ({
      key: `priority-${priority}`,
      label: `Priority: ${PRIORITY_NAMES[priority]}`,
      remove: () =>
        setFilters(view, (current) => ({
          ...current,
          hiddenPriorities: (current.hiddenPriorities ?? []).filter((p) => p !== priority),
        })),
    })),
    ...filters.hiddenAreas.map((area) => ({
      key: `area-${area}`,
      label: `Area: ${areaName(area)}`,
      remove: () =>
        setFilters(view, (current) => ({
          ...current,
          hiddenAreas: (current.hiddenAreas ?? []).filter((a) => a !== area),
        })),
    })),
  ];
  if (pills.length === 0) return null;

  return (
    <section
      aria-label="Active filters"
      className="flex shrink-0 flex-wrap items-center gap-1.5 px-(--page-gutter) pt-3"
    >
      <span className="type-meta text-(--text-tertiary)">Hiding</span>
      {pills.map((pill) => (
        <span
          key={pill.key}
          className="inline-flex h-6 items-center gap-1 rounded-full bg-(--bg-hover) pr-1 pl-2.5 type-meta text-(--text-secondary)"
        >
          {pill.label}
          <button
            type="button"
            aria-label={`Show ${pill.label} again`}
            onClick={pill.remove}
            className="grid size-4 place-items-center rounded-full outline-none hover:bg-(--bg-pressed) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
          >
            <X aria-hidden className="size-3" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={clearAll}
        className="h-6 rounded-(--radius-6) px-1.5 type-meta font-medium text-(--text-secondary) underline-offset-2 outline-none hover:text-(--text-primary) hover:underline focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
      >
        Clear all
      </button>
    </section>
  );
}
