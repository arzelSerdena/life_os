import type { BlockRef, TaskRead } from "../../client/types.gen";

/**
 * Views that list tasks (Tasks › All, project boards, agendas) group the tasks they show
 * by the block's day each is in (`block_ref`). A group holds only the view's own tasks;
 * `others` counts the rest of the block that day (steps, events, other tasks).
 */
export type BlockGroup<T> = {
  kind: "block";
  key: string;
  ref: BlockRef;
  tasks: T[];
  others: number;
};
export type TaskEntry<T> = { kind: "task"; task: T };
export type BlockEntry<T> = TaskEntry<T> | BlockGroup<T>;

type WithBlock = Pick<TaskRead, "block_ref">;

/** One block's day: its schedule and date. */
export function blockKey(ref: Pick<BlockRef, "schedule_id" | "occurrence_date">): string {
  return `block:${ref.schedule_id}:${ref.occurrence_date}`;
}

/**
 * The tasks in order, with each block's tasks gathered into one group where its first
 * task was. Tasks in no block stay as they are.
 */
export function groupByBlock<T extends WithBlock>(tasks: readonly T[]): BlockEntry<T>[] {
  const entries: BlockEntry<T>[] = [];
  const groups = new Map<string, BlockGroup<T>>();
  for (const task of tasks) {
    const ref = task.block_ref;
    if (!ref) {
      entries.push({ kind: "task", task });
      continue;
    }
    const key = blockKey(ref);
    const group = groups.get(key);
    if (group) {
      group.tasks.push(task);
      continue;
    }
    const created: BlockGroup<T> = { kind: "block", key, ref, tasks: [task], others: 0 };
    groups.set(key, created);
    entries.push(created);
  }
  for (const group of groups.values()) {
    group.others = Math.max(0, group.ref.item_count - group.tasks.length);
  }
  return entries;
}

/** The tasks in the order the entries show them, for drag-and-drop to follow. */
export function entryTasks<T>(entries: readonly BlockEntry<T>[]): T[] {
  return entries.flatMap((entry) => (entry.kind === "task" ? [entry.task] : entry.tasks));
}

/** "+2 other steps" */
export function othersLabel(count: number): string {
  return `+${count} other ${count === 1 ? "step" : "steps"}`;
}
