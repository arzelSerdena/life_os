import type { TaskRead, TaskUpdate } from "../../client/types.gen";
import { addDays } from "../../period";
import { daysBetween, shortDate, shortMonth } from "../life-areas/overview/format";

export type TimelineZoom = "week" | "month" | "quarter";
/** Which part of a bar is dragged: the whole bar, or one of its ends. */
export type DragMode = "move" | "start" | "end";

/** How wide one day is at each zoom. */
export const DAY_WIDTH: Record<TimelineZoom, number> = { week: 48, month: 20, quarter: 7 };
/** Days of margin past the first and last dates, and the least the timeline spans. */
const PADDING: Record<TimelineZoom, number> = { week: 7, month: 21, quarter: 42 };
const MIN_SPAN: Record<TimelineZoom, number> = { week: 28, month: 91, quarter: 182 };

export type Bar = { start: string; end: string };
export type Range = { start: string; days: number };

/**
 * A task's bar: from its scheduled date to its due date. A task with only one of them is a
 * one-day bar; one with neither has no bar. A due date before the scheduled one still draws
 * forwards, from the earlier to the later.
 */
export function barOf(task: TaskRead): Bar | null {
  const a = task.scheduled_date ?? task.due_date;
  const b = task.due_date ?? task.scheduled_date;
  if (!a || !b) return null;
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/** The Monday on or before a date. */
export function mondayOf(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

/**
 * The days the timeline covers: from the Monday before the earliest date (today, the
 * project's start and every bar), padded, to past the latest, never shorter than the zoom's
 * least span.
 */
export function timelineRange(
  dates: readonly (string | null)[],
  today: string,
  zoom: TimelineZoom,
): Range {
  const known = [today, ...dates.filter((date): date is string => date !== null)].sort();
  const first = known[0] ?? today;
  const last = known[known.length - 1] ?? today;
  const start = mondayOf(addDays(first, -PADDING[zoom]));
  const days = Math.max(daysBetween(start, addDays(last, PADDING[zoom])) + 1, MIN_SPAN[zoom]);
  return { start, days };
}

/** The x of a date's left edge. */
export function xOf(date: string, range: Range, zoom: TimelineZoom): number {
  return daysBetween(range.start, date) * DAY_WIDTH[zoom];
}

/** The date under an x, inside the range. */
export function dateAt(x: number, range: Range, zoom: TimelineZoom): string {
  const day = Math.min(range.days - 1, Math.max(0, Math.floor(x / DAY_WIDTH[zoom])));
  return addDays(range.start, day);
}

/** Whole days a pointer moved, rounded to the nearest day. */
export function daysMoved(dx: number, zoom: TimelineZoom): number {
  return Math.round(dx / DAY_WIDTH[zoom]) || 0;
}

/** Where a bar ends up after a drag, the ends never crossing. */
export function draggedBar(bar: Bar, mode: DragMode, delta: number): Bar {
  if (mode === "move") return { start: addDays(bar.start, delta), end: addDays(bar.end, delta) };
  if (mode === "start") {
    // ISO dates sort as text, so the earlier one is first.
    const [start] = [addDays(bar.start, delta), bar.end].sort();
    return { start: start ?? bar.end, end: bar.end };
  }
  const [, end] = [bar.start, addDays(bar.end, delta)].sort();
  return { start: bar.start, end: end ?? bar.start };
}

/**
 * The change a drag makes to a task, or null when nothing moves. The bar's start is the
 * scheduled date and its end the due date: moving shifts whichever the task has, and
 * stretching a one-date task gives it the other one, so it becomes a range.
 */
export function dragChange(task: TaskRead, mode: DragMode, delta: number): TaskUpdate | null {
  const bar = barOf(task);
  if (!bar || delta === 0) return null;
  const next = draggedBar(bar, mode, delta);
  if (next.start === bar.start && next.end === bar.end) return null;
  if (mode === "move") {
    const change: TaskUpdate = {};
    if (task.scheduled_date) change.scheduled_date = addDays(task.scheduled_date, delta);
    if (task.due_date) change.due_date = addDays(task.due_date, delta);
    return change;
  }
  // A one-day bar stretched becomes scheduled → due.
  return next.start === next.end && !task.scheduled_date
    ? { due_date: next.end }
    : { scheduled_date: next.start, due_date: next.end };
}

export type Tick = { date: string; label: string; major: boolean };

/**
 * The scale's labels: every day at Week zoom (Mondays stronger), every Monday at Month zoom
 * and every month's first day at Quarter zoom.
 */
export function ticks(range: Range, zoom: TimelineZoom): Tick[] {
  const out: Tick[] = [];
  for (let day = 0; day < range.days; day++) {
    const date = addDays(range.start, day);
    const dayOfMonth = Number(date.slice(8));
    if (zoom === "week") {
      out.push({ date, label: String(dayOfMonth), major: day % 7 === 0 });
    } else if (zoom === "month" && day % 7 === 0) {
      out.push({ date, label: shortDate(date), major: dayOfMonth <= 7 });
    } else if (zoom === "quarter" && dayOfMonth === 1) {
      out.push({ date, label: shortMonth(date), major: true });
    }
  }
  return out;
}
