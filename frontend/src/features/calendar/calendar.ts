import type {
  BlockDayRead,
  DayRead,
  ExternalEventRead,
  OccurrenceRead,
  ProjectRead,
  RoutineStepDay,
  TaskRead,
} from "../../client/types.gen";
import { compareIds } from "../../ids";
import { daysOutsideBlocks } from "../blocks/blockDay";
import { shortDate } from "../life-areas/overview/format";
import {
  addDays,
  addMonths,
  daysFrom,
  monthTitle,
  WEEKDAY_NAMES,
  weekdayIndex,
} from "../pickers/dates";
import { isOpenProject } from "../projects/status";
import type { Priority } from "../tasks/board";
import { type RoutineDay, routineDays } from "../tasks/next7";

/**
 * The Calendar's rules, as pure functions (Approved: Calendar). Week and Month are day grids
 * with no time axis: events over several days, and all-day events, are bars across the top;
 * each day then lists its timed events, routines, project due dates and tasks. Quarter and
 * Year are the linear calendar (`linear.ts`). The agenda lists exactly what the grid shows.
 */

export type CalendarView = "days" | "week" | "month" | "quarter" | "year";

/** Quarter and Year: one row per month, with no routines. */
export function isLinear(view: CalendarView): view is "quarter" | "year" {
  return view === "quarter" || view === "year";
}

export type ShowKey =
  | "events"
  | "tasks"
  | "routines"
  | "blocks"
  | "projects"
  | "completed"
  | "cancelled"
  | "weekends";

/** The sidebar's choices. Areas and priorities are stored as what is hidden, so new ones show. */
export type CalendarFilters = {
  /** Life area ids that are hidden; "none" hides items with no area (the Inbox). */
  hiddenAreas: (string | "none")[];
  hiddenPriorities: Priority[];
  show: Record<ShowKey, boolean>;
};

export const DEFAULT_FILTERS: CalendarFilters = {
  hiddenAreas: [],
  hiddenPriorities: [],
  show: {
    events: true,
    tasks: true,
    routines: true,
    blocks: true,
    projects: true,
    completed: true,
    cancelled: false,
    weekends: true,
  },
};

/**
 * Whether any filter hides something (Clear filters then has work to do). Quarter and Year
 * show no routines, so Routine steps doesn't count there.
 */
export function isFiltered(filters: CalendarFilters, view: CalendarView = "week"): boolean {
  const { show } = filters;
  return (
    filters.hiddenAreas.length > 0 ||
    filters.hiddenPriorities.length > 0 ||
    !show.events ||
    !show.tasks ||
    (!show.routines && !isLinear(view)) ||
    (!show.blocks && !isLinear(view)) ||
    !show.projects ||
    !show.completed
  );
}

// ---------------------------------------------------------------- the shown range

export type DayRange = { start: string; end: string; count: number };

/**
 * Week: Monday to Sunday around `anchor`. Month: the whole weeks that hold its days.
 * Quarter and Year: their own days, first to last.
 */
export function viewRange(view: CalendarView, anchor: string, dayCount = 3): DayRange {
  if (view === "days") {
    return { start: anchor, end: addDays(anchor, dayCount - 1), count: dayCount };
  }
  if (view === "week") {
    const start = addDays(anchor, -weekdayIndex(anchor));
    return { start, end: addDays(start, 6), count: 7 };
  }
  if (isLinear(view)) {
    const year = anchor.slice(0, 4);
    const first = view === "year" ? 0 : Math.floor((Number(anchor.slice(5, 7)) - 1) / 3) * 3;
    const start = `${year}-${String(first + 1).padStart(2, "0")}-01`;
    const end = addDays(`${addMonths(start.slice(0, 7), view === "year" ? 12 : 3)}-01`, -1);
    return { start, end, count: daysFrom(start, end) + 1 };
  }
  const first = `${anchor.slice(0, 7)}-01`;
  const last = addDays(`${nextMonth(anchor)}-01`, -1);
  const start = addDays(first, -weekdayIndex(first));
  const end = addDays(last, 6 - weekdayIndex(last));
  return { start, end, count: daysFrom(start, end) + 1 };
}

function nextMonth(day: string): string {
  const [year, month] = day.split("-").map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

/** The next or previous week, month, quarter or year: the anchor moves to its first day. */
export function stepAnchor(
  view: CalendarView,
  anchor: string,
  steps: number,
  dayCount = 3,
): string {
  if (view === "days") return addDays(anchor, dayCount * steps);
  if (view === "week") return addDays(viewRange("week", anchor).start, 7 * steps);
  const months = { month: 1, quarter: 3, year: 12 }[view];
  const first = view === "month" ? anchor : viewRange(view, anchor).start;
  return `${addMonths(first.slice(0, 7), months * steps)}-01`;
}

/** Whether today is inside the shown period. */
export function showsToday(
  view: CalendarView,
  anchor: string,
  today: string,
  dayCount = 3,
): boolean {
  if (view === "month") return anchor.slice(0, 7) === today.slice(0, 7);
  const { start, end } = viewRange(view, anchor, dayCount);
  return start <= today && today <= end;
}

/** "Q4": the quarter a day falls in. */
export function quarterOf(day: string): number {
  return Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1;
}

/**
 * The header: "Nov 9 – 15", "Nov 30 – Dec 6", "Jan 4 – 10, 2027" (another year),
 * "Dec 28, 2026 – Jan 3, 2027"; a month is "November 2026", a quarter "Q4 2026", a year
 * "2026".
 */
export function rangeLabel(
  view: CalendarView,
  anchor: string,
  today: string,
  dayCount = 3,
): string {
  if (view === "month") return monthTitle(anchor.slice(0, 7));
  if (view === "quarter") return `Q${quarterOf(anchor)} ${anchor.slice(0, 4)}`;
  if (view === "year") return anchor.slice(0, 4);
  const { start, end } = viewRange(view, anchor, dayCount);
  const startYear = start.slice(0, 4);
  const endYear = end.slice(0, 4);
  if (startYear !== endYear)
    return `${shortDate(start)}, ${startYear} – ${shortDate(end)}, ${endYear}`;
  const endText =
    start.slice(0, 7) === end.slice(0, 7) ? String(Number(end.slice(8))) : shortDate(end);
  const year = startYear === today.slice(0, 4) ? "" : `, ${startYear}`;
  return `${shortDate(start)} – ${endText}${year}`;
}

// ---------------------------------------------------------------- entries

/** One thing on the grid. Bars (events over several days, or all day) span their days. */
export type Entry =
  | { kind: "event"; key: string; start: string; end: string; order: number; event: OccurrenceRead }
  | { kind: "routine"; key: string; start: string; end: string; order: number; routine: RoutineDay }
  | {
      kind: "project";
      key: string;
      start: string;
      end: string;
      order: number;
      project: ProjectRead;
    }
  | { kind: "task"; key: string; start: string; end: string; order: number; task: TaskRead }
  | { kind: "block"; key: string; start: string; end: string; order: number; block: BlockDayRead }
  | {
      kind: "external";
      key: string;
      start: string;
      end: string;
      order: number;
      /** From a subscribed calendar: read-only, never dragged or opened in the panel. */
      external: ExternalEventRead;
    };

/** The dates and times an event or a subscribed calendar's event covers. */
type Span = Pick<OccurrenceRead, "start_date" | "end_date" | "start_time" | "end_time">;

export type EntryKind = Entry["kind"];

/** A bar across the top of the day(s): an event over several days, or all day. */
export function isBar(entry: Entry): boolean {
  const span =
    entry.kind === "event" ? entry.event : entry.kind === "external" ? entry.external : null;
  return span !== null && (span.start_date !== span.end_date || span.start_time === null);
}

/** "Fri 6 PM – Sun 3 PM", "All day · until Nov 15", "11 AM – 12:30 PM", "All day". */
export function eventSpan(event: Span, time: (value: string) => string): string {
  const start = event.start_time ? time(event.start_time) : null;
  const end = event.end_time ? time(event.end_time) : null;
  if (event.start_date === event.end_date) {
    if (!start) return "All day";
    return end ? `${start} – ${end}` : start;
  }
  if (start) {
    const day = (date: string) => WEEKDAY_NAMES[weekdayIndex(date)].slice(0, 3);
    return `${day(event.start_date)} ${start} – ${day(event.end_date)} ${end ?? ""}`.trim();
  }
  return `All day · until ${shortDate(event.end_date)}`;
}

function areaShown(filters: CalendarFilters, lifeAreaId: string | null): boolean {
  return !filters.hiddenAreas.includes(lifeAreaId ?? "none");
}

/** Whether the filters let a task through (its kind, status, area and priority). */
export function taskShown(filters: CalendarFilters, task: TaskRead): boolean {
  const { show } = filters;
  if (!show.tasks) return false;
  if (task.status === "done" && !show.completed) return false;
  if (task.status === "cancelled" && !show.cancelled) return false;
  return areaShown(filters, task.life_area_id) && !filters.hiddenPriorities.includes(task.priority);
}

// Within a day: timed events by start time, then blocks by start time, routines, project due
// dates, open tasks in the day's order, then done and cancelled tasks.
const RANK = { event: 0, block: 0.5, routine: 1, project: 2, open: 3, done: 4, cancelled: 5 };

function minutes(time: string | null): number {
  if (!time) return 0;
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

/**
 * What the grid shows for the loaded days, after the sidebar's filters. Routines are one
 * entry per routine and day (Week); Month shows them as a ring beside the date instead.
 * A block is one entry, and its tasks and events show inside it, not on their own.
 */
export function buildEntries(
  loaded: readonly DayRead[],
  projects: readonly ProjectRead[],
  filters: CalendarFilters,
): Entry[] {
  const { show } = filters;
  const showBlocks = show.blocks !== false;
  const days = showBlocks ? daysOutsideBlocks(loaded) : loaded;
  const entries: Entry[] = [];
  const seen = new Set<string>();
  const weekend = (day: string) => !show.weekends && weekdayIndex(day) >= 5;

  for (const day of days) {
    if (show.events) {
      // A multi-day event comes with every day it covers; it is one bar.
      for (const event of day.events) {
        const key = `event:${event.event_id}:${event.occurrence_date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (event.is_cancelled && !show.cancelled) continue;
        if (!areaShown(filters, event.life_area_id)) continue;
        const bar = event.start_date !== event.end_date || event.start_time === null;
        if (!bar && weekend(event.start_date)) continue;
        entries.push({
          kind: "event",
          key,
          start: event.start_date,
          end: event.end_date,
          order: RANK.event * 1e6 + minutes(event.start_time),
          event,
        });
      }
    }
    if (show.events) {
      // Subscribed calendars' events follow Events; they have no area or priority.
      for (const external of day.external_events ?? []) {
        const key = `external:${external.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const bar = external.start_date !== external.end_date || external.start_time === null;
        if (!bar && weekend(external.start_date)) continue;
        entries.push({
          kind: "external",
          key,
          start: external.start_date,
          end: external.end_date,
          order: RANK.event * 1e6 + minutes(external.start_time) + 0.5,
          external,
        });
      }
    }
    if (weekend(day.day)) continue;
    if (showBlocks) {
      for (const block of day.blocks ?? []) {
        if (block.is_cancelled && !show.cancelled) continue;
        entries.push({
          kind: "block",
          key: `block:${block.schedule_id}:${block.day}`,
          start: day.day,
          end: day.day,
          order: RANK.block * 1e6 + minutes(block.start_time),
          block,
        });
      }
    }
    if (show.routines) {
      const steps = day.routine_steps.filter((step) => areaShown(filters, step.life_area_id));
      routineDays(steps, day.day).forEach((routine, index) => {
        entries.push({
          kind: "routine",
          key: `routine:${routine.routineId}:${day.day}`,
          start: day.day,
          end: day.day,
          order: RANK.routine * 1e6 + index,
          routine,
        });
      });
    }
    if (show.projects) {
      for (const [index, project] of projects.entries()) {
        if (project.due_date !== day.day || !areaShown(filters, project.life_area_id)) continue;
        entries.push({
          kind: "project",
          key: `project:${project.id}`,
          start: day.day,
          end: day.day,
          order: RANK.project * 1e6 + index,
          project,
        });
      }
    }
    for (const task of day.tasks) {
      if (!taskShown(filters, task)) continue;
      const rank =
        task.status === "todo" ? RANK.open : RANK[task.status === "done" ? "done" : "cancelled"];
      entries.push({
        kind: "task",
        key: `task:${task.id}`,
        start: day.day,
        end: day.day,
        order: rank * 1e6 + (task.status === "todo" ? task.sort_order : 0),
        task,
      });
    }
  }
  return entries;
}

/**
 * A block dragged on the time grid: its own start moves by as much as its drawn span did
 * (the span starts earlier when a fixed-time event comes first). Null when it would leave
 * the day.
 */
export function shiftTime(own: string, spanStart: string, newSpanStart: string): string | null {
  const total = minutes(own) + minutes(newSpanStart) - minutes(spanStart);
  if (total < 0 || total >= 24 * 60) return null;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}:00`;
}

/** Month shows a day's routines as one ring beside the date: every step due that day. */
export function routineTotals(days: readonly DayRead[], filters: CalendarFilters) {
  const totals = new Map<
    string,
    { done: number; total: number; steps: RoutineStepDay[]; routines: RoutineDay[] }
  >();
  if (!filters.show.routines) return totals;
  for (const day of days) {
    const steps: RoutineStepDay[] = day.routine_steps.filter((step) =>
      areaShown(filters, step.life_area_id),
    );
    if (steps.length === 0) continue;
    totals.set(day.day, {
      done: steps.filter((step) => step.status === "done").length,
      total: steps.length,
      steps,
      routines: routineDays(steps, day.day),
    });
  }
  return totals;
}

// ---------------------------------------------------------------- the agenda

export type AgendaDay = { day: string; entries: Entry[] };

/**
 * The agenda: each day of the range that has something, with the same entries as the grid.
 * A bar is listed on its first day, or on the range's first day if it started before.
 */
export function agendaDays(entries: readonly Entry[], range: DayRange): AgendaDay[] {
  const byDay = new Map<string, Entry[]>();
  for (const entry of entries) {
    // Dates as text compare in calendar order.
    let day = entry.start;
    if (day < range.start) day = range.start;
    if (day > range.end) continue;
    byDay.set(day, [...(byDay.get(day) ?? []), entry]);
  }
  return [...byDay.keys()].sort().map((day) => ({
    day,
    entries: (byDay.get(day) ?? []).sort(
      (a, b) => Number(isBar(b)) - Number(isBar(a)) || a.order - b.order,
    ),
  }));
}

/** A day heading: "Today" / "Sat, Nov 14", "Tomorrow" / "Sun, Nov 15", "Mon" / "Nov 16". */
export function agendaTitle(day: string, today: string): { label: string; date: string } {
  const weekday = WEEKDAY_NAMES[weekdayIndex(day)].slice(0, 3);
  if (day === today) return { label: "Today", date: `${weekday}, ${shortDate(day)}` };
  if (day === addDays(today, 1))
    return { label: "Tomorrow", date: `${weekday}, ${shortDate(day)}` };
  return { label: weekday, date: shortDate(day) };
}

// ---------------------------------------------------------------- the Inbox panel

export type InboxMode = "scheduled" | "due";

/**
 * The right panel's Inbox: open tasks with no scheduled date (Scheduled) or no due date
 * (Due), oldest first. Dropping one on a day sets that date.
 */
export function inboxPanelTasks(tasks: readonly TaskRead[], mode: InboxMode): TaskRead[] {
  return tasks
    .filter(
      (task) =>
        task.status === "todo" &&
        (mode === "scheduled" ? task.scheduled_date === null : task.due_date === null),
    )
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || compareIds(a.id, b.id));
}

// ---------------------------------------------------------------- moving things

/** The day after `day`: FullCalendar's ends are exclusive, ours are the last day. */
export function exclusiveEnd(day: string): string {
  return addDays(day, 1);
}

/** A one-off event moved by whole days, keeping its length. */
export function shiftEvent(
  event: OccurrenceRead,
  start: string,
): { start_date: string; end_date: string | null } {
  const length = daysFrom(event.start_date, event.end_date);
  return { start_date: start, end_date: length > 0 ? addDays(start, length) : null };
}

/** "Nov 26 – 29", "Nov 30 – Dec 2", or one day "Nov 26": a bar's dates in the toast. */
export function spanLabel(start: string, end: string): string {
  if (start === end) return shortDate(start);
  const endText =
    start.slice(0, 7) === end.slice(0, 7) ? String(Number(end.slice(8))) : shortDate(end);
  return `${shortDate(start)} – ${endText}`;
}

/**
 * Whether an entry can be dragged: non-cancelled tasks (including completed), non-cancelled
 * events, and active project due dates — on any date (past, today, or future).
 */
export function canMove(entry: Entry): boolean {
  if (entry.kind === "task") return entry.task.status !== "cancelled";
  if (entry.kind === "event") return !entry.event.is_cancelled;
  if (entry.kind === "project") return isOpenProject(entry.project);
  return false;
}

/**
 * The loaded days after a drag or resize, for the cache until the server answers: a task
 * takes the new day as its scheduled date; an event its new dates, on every day it covers.
 */
export function applyMove(
  days: readonly DayRead[],
  entry: Entry,
  start: string,
  end: string,
  startTime?: string | null,
  endTime?: string | null,
): DayRead[] {
  if (entry.kind === "task") {
    const moved = {
      ...entry.task,
      scheduled_date: start,
      ...(startTime !== undefined ? { scheduled_time: startTime } : {}),
      ...(endTime !== undefined ? { scheduled_end_time: endTime } : {}),
    };
    return days.map((day) => {
      const tasks = day.tasks.filter((task) => task.id !== moved.id);
      return { ...day, tasks: day.day === start ? [...tasks, moved] : tasks };
    });
  }
  if (entry.kind === "event") {
    const { event_id, occurrence_date } = entry.event;
    const moved = {
      ...entry.event,
      start_date: start,
      end_date: end,
      ...(startTime !== undefined ? { start_time: startTime } : {}),
      ...(endTime !== undefined ? { end_time: endTime } : {}),
    };
    return days.map((day) => {
      const events = day.events.filter(
        (event) => !(event.event_id === event_id && event.occurrence_date === occurrence_date),
      );
      return { ...day, events: start <= day.day && day.day <= end ? [...events, moved] : events };
    });
  }
  if (entry.kind === "routine" && startTime !== undefined) {
    const routineId = entry.routine.routineId;
    return days.map((day) => ({
      ...day,
      routine_steps: day.routine_steps.map((step) =>
        step.routine_id === routineId
          ? {
              ...step,
              routine_start_time: startTime,
              routine_end_time: endTime ?? null,
            }
          : step,
      ),
    }));
  }
  return [...days];
}
