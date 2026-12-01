import type { EventRead, TaskRead } from "../../client/types.gen";
import { compareIds } from "../../ids";
import { needsSorting, type Priority } from "./board";

/**
 * The Inbox screen, as pure functions. The Inbox is open tasks still to be sorted: no owner,
 * or (one-off tasks) no scheduled date or no priority (`needsSorting`, decided Nov 19). It has
 * two tabs (2B.2): Unfiled, the tasks and events with no area or project, and Needs details,
 * the filed tasks still missing a date or a priority. The right container files them by
 * area, project, scheduled date or priority.
 */

export type InboxTab = "unfiled" | "details";
/** Needs details' own filter: everything, or only what lacks a date or a priority. */
export type DetailsFilter = "all" | "date" | "priority";

/** Open tasks still to be sorted, oldest first, so the list is worked through in order. */
export function inboxList(tasks: readonly TaskRead[]): TaskRead[] {
  return tasks.filter(needsSorting).sort((a, b) => compareIds(a.id, b.id));
}

/** A task with no life area and no project. */
export function isUnfiled(task: Pick<TaskRead, "life_area_id" | "project_id">): boolean {
  return task.life_area_id === null && task.project_id === null;
}

/** The tab's tasks, oldest first. Needs details takes its filter. */
export function tabTasks(
  tasks: readonly TaskRead[],
  tab: InboxTab,
  filter: DetailsFilter = "all",
): TaskRead[] {
  return inboxList(tasks).filter((task) => {
    if (tab === "unfiled") return isUnfiled(task);
    if (isUnfiled(task)) return false;
    if (filter === "date") return task.scheduled_date === null;
    if (filter === "priority") return task.priority === "none";
    return true;
  });
}

/** Unfiled events: no owner, not cancelled or archived, by start date. */
export function unfiledEvents(events: readonly EventRead[]): EventRead[] {
  return events
    .filter((event) => isUnfiled(event) && !event.cancelled_at && !event.archived_at)
    .sort(
      (a, b) =>
        a.start_date.localeCompare(b.start_date) ||
        (a.start_time ?? "").localeCompare(b.start_time ?? "") ||
        compareIds(a.id, b.id),
    );
}

/** The two tabs' counts, for their labels. */
export function tabCounts(tasks: readonly TaskRead[], events: readonly EventRead[]) {
  return {
    unfiled: tabTasks(tasks, "unfiled").length + unfiledEvents(events).length,
    details: tabTasks(tasks, "details").length,
  };
}

/** What a drop target, a menu item or a key files a task (or an event, by owner) into. */
export type FileTarget =
  | { kind: "area"; id: string }
  | { kind: "project"; id: string }
  | { kind: "date"; date: string }
  | { kind: "priority"; priority: Priority };

/** A drop target's id for dnd-kit, unique across the three panels. */
export function targetId(target: FileTarget): string {
  switch (target.kind) {
    case "area":
    case "project":
      return `${target.kind}:${target.id}`;
    case "date":
      return `date:${target.date}`;
    case "priority":
      return `priority:${target.priority}`;
  }
}

/** Open-task counts for the drop panels: per area, per project, per scheduled date, per priority. */
export function fileCounts(tasks: readonly TaskRead[]) {
  const areas = new Map<string, number>();
  const projects = new Map<string, number>();
  const dates = new Map<string, number>();
  const priorities = new Map<Priority, number>();
  const add = <K>(map: Map<K, number>, key: K) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const task of tasks) {
    if (task.status !== "todo") continue;
    if (task.life_area_id !== null) add(areas, task.life_area_id);
    if (task.project_id !== null) add(projects, task.project_id);
    if (task.scheduled_date !== null) add(dates, task.scheduled_date);
    add(priorities, task.priority);
  }
  return { areas, projects, dates, priorities };
}

// The date helpers moved to the shared pickers; these names stay for the Inbox.
export { addDays, addMonths, monthGrid, monthTitle, nextMonday } from "../pickers/dates";
