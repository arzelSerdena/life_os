import type {
  BlockDayItemRead,
  BlockDayRead,
  DayRead,
  OccurrenceRead,
  TaskRead,
} from "../../client/types.gen";
import type { PanelTarget } from "../../stores/detailPanelStore";

/** An event occurrence's identity: the event and the occurrence's original date. */
export function occurrenceKey(event: Pick<OccurrenceRead, "event_id" | "occurrence_date">) {
  return `${event.event_id}:${event.occurrence_date}`;
}

/** The tasks and event occurrences inside these blocks. They show only inside their block. */
export type BlockMembers = { tasks: Set<string>; events: Set<string> };

export function blockMembers(blocks: readonly BlockDayRead[]): BlockMembers {
  const members: BlockMembers = { tasks: new Set(), events: new Set() };
  for (const block of blocks) {
    if (block.is_cancelled) continue;
    for (const item of block.items) {
      if (item.task) members.tasks.add(item.task.id);
      if (item.event) members.events.add(occurrenceKey(item.event));
    }
  }
  return members;
}

/** Every block across the days, for the members of a whole board. */
export function allBlocks(days: readonly Pick<DayRead, "blocks">[]): BlockDayRead[] {
  return days.flatMap((day) => day.blocks ?? []);
}

export function outsideBlocks<T extends TaskRead>(tasks: readonly T[], members: BlockMembers): T[] {
  return tasks.filter((task) => !members.tasks.has(task.id));
}

export function eventsOutsideBlocks<T extends OccurrenceRead>(
  events: readonly T[],
  members: BlockMembers,
): T[] {
  return events.filter((event) => !members.events.has(occurrenceKey(event)));
}

/** The days with each block's tasks and events taken out of the day's own lists. */
export function daysOutsideBlocks<T extends DayRead>(days: readonly T[]): T[] {
  const members = blockMembers(allBlocks(days));
  return days.map((day) => ({
    ...day,
    tasks: outsideBlocks(day.tasks, members),
    events: eventsOutsideBlocks(day.events, members),
  }));
}

export function blockTarget(block: Pick<BlockDayRead, "schedule_id" | "day">): PanelTarget {
  return { kind: "block", id: block.schedule_id, day: block.day };
}

/** A run of items under one child block's title (or none, for the block's own items). */
export type ItemGroup = { key: string; title: string | null; items: BlockDayItemRead[] };

/** Consecutive items from the same child block go under one header. */
export function groupItems(items: readonly BlockDayItemRead[]): ItemGroup[] {
  const groups: ItemGroup[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last.title === item.group) last.items.push(item);
    else groups.push({ key: `group-${item.position}`, title: item.group, items: [item] });
  }
  return groups;
}

/** An empty slot, waiting for a task or an event. */
export function isEmptySlot(item: BlockDayItemRead): boolean {
  return (
    (item.kind === "task_slot" || item.kind === "event_slot") &&
    !item.task &&
    !item.event &&
    !item.rolled_out
  );
}

/** The block day's open tasks: what "Move N unfinished to Today" moves. */
export function unfinishedTasks(block: BlockDayRead): BlockDayItemRead[] {
  return block.items.filter(
    (item) => !item.rolled_out && item.task !== null && item.task.status === "todo",
  );
}

/** Whether the block is over: a past day, or today after its end time. `now` is "HH:MM". */
export function hasEnded(block: BlockDayRead, today: string, now: string): boolean {
  if (block.is_cancelled) return false;
  if (block.day < today) return true;
  return block.day === today && block.end_time !== null && block.end_time.slice(0, 5) <= now;
}
