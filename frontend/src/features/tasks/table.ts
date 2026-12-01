import type { LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { compareIds } from "../../ids";

/** The Table's sortable columns. */
export type TableColumn =
  | "status"
  | "title"
  | "priority"
  | "scheduled"
  | "due"
  | "estimate"
  | "tags"
  | "owner";
export type SortDirection = "asc" | "desc";
export type TableSort = { column: TableColumn; direction: SortDirection } | null;

/** Lists with this many rows or more render only the rows on screen. */
export const VIRTUALIZE_AT = 100;
/** The Table's row height (compact density). */
export const TABLE_ROW_HEIGHT = 36;

const PRIORITY_RANK = { high: 0, medium: 1, low: 2, none: 3 } as const;
const STATUS_RANK = { todo: 0, done: 1, cancelled: 2 } as const;

/** Header clicks cycle ascending → descending → back to the view's own order. */
export function nextSort(current: TableSort, column: TableColumn): TableSort {
  if (current?.column !== column) return { column, direction: "asc" };
  return current.direction === "asc" ? { column, direction: "desc" } : null;
}

type Owners = { lifeAreas: readonly LifeAreaRead[]; projects: readonly ProjectRead[] };

/** What the Area / Project column shows: the project, else the area, else Inbox. */
export function ownerName(task: TaskRead, { lifeAreas, projects }: Owners): string {
  if (task.project_id) return projects.find((p) => p.id === task.project_id)?.title ?? "Project";
  if (task.life_area_id) return lifeAreas.find((a) => a.id === task.life_area_id)?.title ?? "Area";
  return "Inbox";
}

/**
 * The rows in the chosen order. Empty values (no date, no estimate) always sort last, in
 * either direction, and ties keep the order the tasks came in.
 */
export function sortRows(tasks: readonly TaskRead[], sort: TableSort, owners: Owners): TaskRead[] {
  if (!sort) return [...tasks];
  const position = new Map(tasks.map((task, index) => [task.id, index]));
  const value = (task: TaskRead): string | number | null => {
    switch (sort.column) {
      case "status":
        return STATUS_RANK[task.status];
      case "title":
        return task.title.toLocaleLowerCase();
      case "priority":
        return task.priority === "none" ? null : PRIORITY_RANK[task.priority];
      case "scheduled":
        return task.scheduled_date;
      case "due":
        return task.due_date;
      case "estimate":
        return task.estimate_minutes;
      case "tags":
        return task.tags?.[0]?.name.toLocaleLowerCase() ?? null;
      case "owner":
        return ownerName(task, owners).toLocaleLowerCase();
    }
  };
  const sign = sort.direction === "asc" ? 1 : -1;
  return [...tasks].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === null || right === null) {
      if (left !== right) return left === null ? 1 : -1;
    } else if (left !== right) {
      const order =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right));
      if (order !== 0) return order * sign;
    }
    return (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0) || compareIds(a.id, b.id);
  });
}

/**
 * Reads an estimate typed into a cell: `15`, `15m`, `1h`, `1h30`, `1h 30m`, `1.5h`,
 * `90 min`. A bare number is minutes. Empty clears it (null); anything else, or a value
 * outside 1 minute to 24 hours, is not an estimate (undefined).
 */
export function parseEstimate(text: string): number | null | undefined {
  const value = text.trim().toLowerCase().replace(/\s+/g, "");
  if (value === "") return null;
  const match = /^(?:(\d+(?:\.\d+)?)h(?:ours?|rs?)?)?(?:(\d+)(?:m|min|mins|minutes?)?)?$/.exec(
    value,
  );
  if (!match || (match[1] === undefined && match[2] === undefined)) return undefined;
  const minutes = Math.round(Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0));
  return minutes >= 1 && minutes <= 1440 ? minutes : undefined;
}

/** `15m`, `1h`, `1h 30m`. */
export function formatEstimate(minutes: number | null): string {
  if (minutes === null) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}
