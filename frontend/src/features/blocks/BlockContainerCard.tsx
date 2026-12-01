import { Blocks, ChevronDown } from "lucide-react";
import { useState } from "react";
import type { BlockDayItemRead, BlockDayRead } from "../../client/types.gen";
import { PanelLink } from "../detail-panel/PanelLink";
import { useTimeFormat } from "../tasks/format";
import { BlockDayItems, type ColorOf } from "./BlockDayItems";
import { BlockPlayButton } from "./BlockPlayButton";
import { blockTarget } from "./blockDay";
import { formatMinutes, formatTimeRange } from "./blocks";
import { MoveUnfinishedButton } from "./MoveUnfinishedButton";

/**
 * A block on a day, as a container in lists and boards: chevron, the block icon, its title
 * (opens the block's day in the detail panel), its time and steps done. Its tasks and events
 * are inside it and nowhere else in the list. A block with every step done starts collapsed.
 */
export function BlockContainerCard({
  block,
  colorOf,
  itemShown,
  className = "",
}: {
  block: BlockDayRead;
  colorOf: ColorOf;
  /** Only these items show inside; the rest are "+N other steps". */
  itemShown?: (item: BlockDayItemRead) => boolean;
  className?: string;
}) {
  const timeFormat = useTimeFormat();
  const allDone = block.total > 0 && block.done === block.total;
  const [toggled, setToggled] = useState<boolean | null>(null);
  const isOpen = toggled ?? !allDone;
  const when =
    formatTimeRange(block.start_time, block.end_time, timeFormat) ||
    formatMinutes(block.total_minutes);

  return (
    <li
      aria-label={block.title}
      className={`list-none rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface) shadow-[inset_3px_0_0_var(--color-brand-600)] ${block.is_cancelled ? "opacity-60" : ""} ${className}`}
    >
      <div className="relative flex h-9 items-center gap-1.5 rounded-t-(--radius-8) pr-2 pl-2.5 hover:bg-(--bg-hover)">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={isOpen ? `Collapse ${block.title}` : `Expand ${block.title}`}
          onClick={() => setToggled(!isOpen)}
          className="relative z-10 grid size-6 shrink-0 place-items-center rounded-(--radius-4) text-(--text-tertiary) outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
        >
          <ChevronDown
            aria-hidden
            className={`size-3.5 transition-transform ${isOpen ? "" : "-rotate-90"}`}
          />
        </button>
        <Blocks aria-hidden className="size-4 shrink-0 text-brand-700" strokeWidth={2} />
        <PanelLink
          stretched
          target={blockTarget(block)}
          className={`min-w-0 flex-1 truncate text-sm font-semibold text-(--text-primary) ${block.is_cancelled ? "line-through" : ""}`}
        >
          {block.title}
        </PanelLink>
        <BlockPlayButton block={block} />
        <MoveUnfinishedButton block={block} />
        {when && (
          <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">{when}</span>
        )}
        {block.total > 0 && (
          <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">
            {block.done}/{block.total}
          </span>
        )}
      </div>
      {isOpen && (
        <div className="px-1 pb-1.5">
          <BlockDayItems block={block} colorOf={colorOf} itemShown={itemShown} />
        </div>
      )}
    </li>
  );
}
