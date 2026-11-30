import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarDays, Plus, Search, Timer, Undo2, X } from "lucide-react";
import { useState } from "react";
import {
  attachToBlockDayMutation,
  detachFromBlockDayMutation,
  listBlockEligibleOptions,
  updateBlockDayItemMutation,
} from "../../client/@tanstack/react-query.gen";
import type { BlockDayItemRead, BlockDayRead } from "../../client/types.gen";
import { AnchoredPopover } from "../../components/AnchoredPopover";
import { EntityCheckbox } from "../../components/EntityCheckbox";
import { useChangeToast } from "../../stores/changeToastStore";
import { PanelLink } from "../detail-panel/PanelLink";
import { areaDataAttribute } from "../life-areas/palette";
import { dayDate } from "../pickers/dates";
import { useTimeFormat } from "../tasks/format";
import { blockTarget, groupItems, isEmptySlot } from "./blockDay";
import { formatMinutes, formatTimeRange, lengthLabel } from "./blocks";
import { othersLabel } from "./groupByBlock";

export type ColorOf = (lifeAreaId: number | null) => string | null;

/**
 * A block day's items in order, under their child blocks' titles: steps and tasks with
 * checkboxes, events with their fixed times, empty slots to fill, and dimmed ghosts of
 * tasks that rolled over to a later day.
 */
export function BlockDayItems({
  block,
  colorOf,
  itemShown,
}: {
  block: BlockDayRead;
  colorOf: ColorOf;
  /** On a board filtered to a project, only its own tasks and events; "+N other steps"
   * opens the rest. */
  itemShown?: (item: BlockDayItemRead) => boolean;
}) {
  if (block.items.length === 0) {
    return <p className="px-2 py-1 type-meta text-(--text-tertiary)">This block is empty.</p>;
  }
  const items = itemShown ? block.items.filter(itemShown) : block.items;
  const others = block.items.filter((item) => !item.rolled_out).length - items.length;
  return (
    <div className="flex flex-col">
      {groupItems(items).map((group) => (
        <section key={group.key} aria-label={group.title ?? undefined}>
          {group.title && (
            <h4 className="flex h-6 items-center px-2 type-label text-(--text-tertiary)">
              {group.title}
            </h4>
          )}
          <ul className={`flex flex-col ${group.title ? "pl-2" : ""}`}>
            {group.items.map((item) => (
              <BlockItemRow key={item.position} block={block} item={item} colorOf={colorOf} />
            ))}
          </ul>
        </section>
      ))}
      {itemShown && others > 0 && (
        <PanelLink
          target={blockTarget(block)}
          className="self-start rounded-(--radius-4) px-2 py-1 type-meta text-(--text-tertiary) hover:text-(--text-primary)"
        >
          {othersLabel(others)}
        </PanelLink>
      )}
    </div>
  );
}

function BlockItemRow({
  block,
  item,
  colorOf,
}: {
  block: BlockDayRead;
  item: BlockDayItemRead;
  colorOf: ColorOf;
}) {
  const timeFormat = useTimeFormat();
  const showToast = useChangeToast((state) => state.show);
  const failToast = useChangeToast((state) => state.fail);
  const path = { schedule_id: block.schedule_id, day: block.day, position: item.position };
  const setStatus = useMutation({
    ...updateBlockDayItemMutation(),
    onSuccess: (change, variables) => {
      if (item.task && variables.body.status === "done") {
        showToast(`Completed “${item.task.title}”`, change.batch_id ?? null);
      }
    },
    onError: () => failToast("Couldn't save. Try again.", null),
  });
  const detach = useMutation({
    ...detachFromBlockDayMutation(),
    onSuccess: () => showToast(`Took “${item.title}” out of ${block.title}`, null),
    onError: () => failToast("Couldn't take it out. Try again.", null),
  });
  const when = item.start_time
    ? formatTimeRange(item.start_time, item.end_time, timeFormat)
    : lengthLabel(item);
  const color = item.task ? colorOf(item.task.life_area_id) : null;

  if (item.rolled_out) {
    return (
      <li className="flex h-8 items-center gap-2 rounded-(--radius-6) px-2 opacity-60">
        <Undo2 aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" />
        <span className="min-w-0 flex-1 truncate text-sm text-(--text-tertiary) line-through">
          {item.title}
        </span>
        <span className="shrink-0 type-meta text-(--text-tertiary)">Rolled over</span>
      </li>
    );
  }

  if (isEmptySlot(item)) {
    return <EmptySlotRow block={block} item={item} when={when} />;
  }

  const done = item.status === "done";
  const skipped = item.status === "skipped";
  const checkable = item.kind === "block_step" || item.task !== null;
  const toggle = () =>
    setStatus.mutate({ path, body: { status: done || skipped ? "todo" : "done" } });

  return (
    <li
      data-area={areaDataAttribute(color)}
      className="group/item relative flex h-8 items-center gap-2 rounded-(--radius-6) px-2 hover:bg-(--bg-hover)"
    >
      {checkable ? (
        <EntityCheckbox
          shape={item.task ? "square" : "round"}
          tone={item.task ? "area" : "neutral"}
          checked={done}
          cancelled={skipped}
          disabled={setStatus.isPending || item.task?.status === "cancelled"}
          label={done ? `Mark ${item.title} not done` : `Mark ${item.title} done`}
          onChange={toggle}
          className="relative z-10 -m-1"
        />
      ) : (
        <CalendarDays aria-hidden className="size-4 shrink-0 text-(--text-tertiary)" />
      )}
      {item.task ? (
        <PanelLink
          stretched
          target={{ kind: "task", id: item.task.id }}
          className={`min-w-0 flex-1 truncate text-sm ${done || skipped ? "text-(--text-disabled) line-through" : "font-medium text-(--text-primary)"}`}
        >
          {item.title}
        </PanelLink>
      ) : item.event ? (
        <PanelLink
          stretched
          target={{
            kind: "event",
            id: item.event.event_id,
            day: item.event.is_repeating ? item.event.occurrence_date : null,
          }}
          className="min-w-0 flex-1 truncate text-sm font-medium text-(--text-primary)"
        >
          {item.title}
        </PanelLink>
      ) : (
        <span
          className={`min-w-0 flex-1 truncate text-sm ${done || skipped ? "text-(--text-disabled) line-through" : "text-(--text-primary)"}`}
        >
          {item.title}
        </span>
      )}
      {when && (
        <span
          title={item.fixed_time ? "The event keeps its own time" : undefined}
          className="shrink-0 type-meta text-(--text-tertiary) tabular-nums"
        >
          {when}
        </span>
      )}
      {item.actual_seconds >= 60 && (
        <span
          title="Time on the block timer"
          className="inline-flex shrink-0 items-center gap-0.5 type-meta text-(--text-tertiary) tabular-nums"
        >
          <Timer aria-hidden className="size-3" />
          {formatMinutes(Math.floor(item.actual_seconds / 60))}
        </span>
      )}
      {(item.task || item.event) && (
        <button
          type="button"
          aria-label={`Take ${item.title} out of ${block.title}`}
          title="Take out of the block"
          disabled={detach.isPending}
          onClick={() => detach.mutate({ path })}
          className="relative z-10 grid size-6 shrink-0 place-items-center rounded-(--radius-4) text-(--text-tertiary) opacity-0 outline-none group-focus-within/item:opacity-100 group-hover/item:opacity-100 hover:bg-(--bg-pressed) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </li>
  );
}

/** "+ Pick task" or "+ Pick event" with the slot's label and length. */
function EmptySlotRow({
  block,
  item,
  when,
}: {
  block: BlockDayRead;
  item: BlockDayItemRead;
  when: string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const noun = item.kind === "task_slot" ? "task" : "event";
  return (
    <li className="flex h-8 items-center gap-2 px-2">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        aria-label={`Pick ${noun} for ${item.title}`}
        onClick={(event) => setAnchor(event.currentTarget)}
        className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-(--radius-6) border border-dashed border-(--border-strong) px-2 text-left text-sm text-(--text-secondary) outline-none hover:border-brand-600 hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
      >
        <Plus aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {item.title} <span className="text-(--text-tertiary)">· Pick {noun}</span>
        </span>
        {when && <span className="shrink-0 type-meta text-(--text-tertiary)">{when}</span>}
      </button>
      {anchor && (
        <AttachPicker
          anchor={anchor}
          block={block}
          kind={noun}
          position={item.position}
          onClose={() => setAnchor(null)}
        />
      )}
    </li>
  );
}

/**
 * What can go in the block on its day: open tasks that are unscheduled or on that day, or
 * the day's events. One already in another block says so, and picking it moves it here.
 * Without a `position` the pick goes at the end of the block.
 */
export function AttachPicker({
  anchor,
  block,
  kind,
  position,
  onClose,
}: {
  anchor: HTMLElement;
  block: BlockDayRead;
  kind: "task" | "event";
  position?: number;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const eligible = useQuery(listBlockEligibleOptions({ query: { day: block.day } }));
  const showToast = useChangeToast((state) => state.show);
  const attach = useMutation({
    ...attachToBlockDayMutation(),
    onSuccess: (_, variables) => {
      onClose();
      showToast(`Added to ${block.title}${variables.body.move ? " (moved)" : ""}`, null);
    },
  });
  const path = { schedule_id: block.schedule_id, day: block.day };
  const needle = query.trim().toLowerCase();
  const rows =
    kind === "task"
      ? (eligible.data?.tasks ?? []).map((row) => ({
          key: `task-${row.task.id}`,
          title: row.task.title,
          meta: row.task.scheduled_date || row.task.due_date ? null : "Unscheduled",
          current: row.current_block,
          body: { task_id: row.task.id },
        }))
      : (eligible.data?.events ?? []).map((row) => ({
          key: `event-${row.event.event_id}-${row.event.occurrence_date}`,
          title: row.event.title,
          meta: row.event.start_time ? row.event.start_time.slice(0, 5) : "All day",
          current: row.current_block,
          body: { event_id: row.event.event_id, event_occurrence_date: row.event.occurrence_date },
        }));
  // Already in this very block: nothing to pick.
  const shown = rows
    .filter(
      (row) => !(row.current?.schedule_id === block.schedule_id && row.current.day === block.day),
    )
    .filter((row) => !needle || row.title.toLowerCase().includes(needle));

  return (
    <AnchoredPopover anchor={anchor} label={`Pick ${kind}`} width={300} onClose={onClose}>
      <label className="mb-1 flex h-8 items-center gap-2 rounded-(--radius-6) border border-(--border-default) px-2">
        <Search aria-hidden className="size-3.5 text-(--text-tertiary)" />
        <input
          // biome-ignore lint/a11y/noAutofocus: the picker opens to type into
          autoFocus
          aria-label={`Search ${kind}s`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={kind === "task" ? `Tasks on ${dayDate(block.day)} or unscheduled` : "Events"}
          className="min-w-0 flex-1 bg-transparent text-sm text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
        />
      </label>
      <ul
        aria-label={`${kind === "task" ? "Tasks" : "Events"} to add`}
        className="max-h-72 overflow-y-auto"
      >
        {eligible.isPending && (
          <li className="px-2 py-1.5 type-meta text-(--text-tertiary)">Loading…</li>
        )}
        {eligible.isSuccess && shown.length === 0 && (
          <li className="px-2 py-1.5 type-meta text-(--text-tertiary)">
            {kind === "task"
              ? "No open tasks on this day or unscheduled."
              : "No events on this day."}
          </li>
        )}
        {shown.map((row) => (
          <li key={row.key}>
            <button
              type="button"
              disabled={attach.isPending}
              onClick={() =>
                attach.mutate({
                  path,
                  body: { ...row.body, position, move: row.current !== null },
                })
              }
              className="flex min-h-8 w-full items-center gap-2 rounded-(--radius-6) px-2 py-1 text-left outline-none hover:bg-(--bg-hover) focus-visible:bg-(--bg-hover)"
            >
              <span className="min-w-0 flex-1 truncate text-sm text-(--text-primary)">
                {row.title}
              </span>
              {row.current ? (
                <span className="shrink-0 type-meta text-(--text-tertiary)">
                  Move from {row.current.title}
                </span>
              ) : (
                row.meta && (
                  <span className="shrink-0 type-meta text-(--text-tertiary)">{row.meta}</span>
                )
              )}
            </button>
          </li>
        ))}
      </ul>
      {attach.isError && (
        <p role="alert" className="px-2 py-1 type-meta text-(--text-danger)">
          {errorDetail(attach.error) ?? "Couldn't add it. Try again."}
        </p>
      )}
    </AnchoredPopover>
  );
}

function errorDetail(error: unknown): string | null {
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail: unknown }).detail;
    return typeof detail === "string" ? detail : null;
  }
  return null;
}
