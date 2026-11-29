import { Blocks } from "lucide-react";
import type { ReactNode } from "react";
import { PanelLink } from "../detail-panel/PanelLink";
import { shortDate } from "../life-areas/overview/format";
import { useTimeFormat } from "../tasks/format";
import { blockTarget } from "./blockDay";
import { formatTimeRange } from "./blocks";
import { type BlockEntry, type BlockGroup, othersLabel } from "./groupByBlock";

/**
 * A block's day around the tasks a view shows from it (Tasks › All, project boards,
 * agendas): the block icon and title (opens the block's day), its day and time, the tasks,
 * and "+N other steps" for the rest of the block, which also opens it.
 */
export function BlockGroupCard<T>({
  group,
  today,
  showDay = true,
  children,
}: {
  group: BlockGroup<T>;
  today: string;
  /** Off where the day is already the heading, as in an agenda. */
  showDay?: boolean;
  children: ReactNode;
}) {
  const timeFormat = useTimeFormat();
  const { ref } = group;
  const target = blockTarget({ schedule_id: ref.schedule_id, day: ref.occurrence_date });
  const day = ref.occurrence_date === today ? "Today" : shortDate(ref.occurrence_date);
  const when = [showDay && day, formatTimeRange(ref.start_time, ref.end_time, timeFormat)]
    .filter(Boolean)
    .join(" · ");

  return (
    <li
      aria-label={ref.block_title}
      className="flex list-none flex-col gap-1.5 rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface) p-1.5 shadow-[inset_3px_0_0_var(--color-brand-600)]"
    >
      <div className="relative flex h-6 items-center gap-1.5 pr-1 pl-1.5">
        <Blocks aria-hidden className="size-3.5 shrink-0 text-brand-700" strokeWidth={2} />
        <PanelLink
          target={target}
          className="min-w-0 flex-1 truncate text-sm font-semibold text-(--text-primary)"
        >
          {ref.block_title}
        </PanelLink>
        {when && (
          <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">{when}</span>
        )}
      </div>
      <ul className="flex flex-col gap-1.5">{children}</ul>
      {group.others > 0 && (
        <PanelLink
          target={target}
          className="self-start rounded-(--radius-4) px-1.5 type-meta text-(--text-tertiary) hover:text-(--text-primary)"
        >
          {othersLabel(group.others)}
        </PanelLink>
      )}
    </li>
  );
}

/** Each entry: a task as `renderTask` draws it, or a block's tasks inside its card. */
export function BlockEntries<T>({
  entries,
  today,
  showDay,
  renderTask,
}: {
  entries: readonly BlockEntry<T>[];
  today: string;
  showDay?: boolean;
  renderTask: (task: T) => ReactNode;
}) {
  return (
    <>
      {entries.map((entry) =>
        entry.kind === "task" ? (
          renderTask(entry.task)
        ) : (
          <BlockGroupCard key={entry.key} group={entry} today={today} showDay={showDay}>
            {entry.tasks.map(renderTask)}
          </BlockGroupCard>
        ),
      )}
    </>
  );
}
