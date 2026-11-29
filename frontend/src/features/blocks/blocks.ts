import type {
  BlockScheduleRead,
  BlockTemplateItemRead,
  BlockTemplateRead,
} from "../../client/types.gen";
import { dayDate, relativeName } from "../pickers/dates";
import { describeRepeat, parseRRule } from "../pickers/repeat";
import { formatTime, type TimeFormat } from "../tasks/format";

export type TemplateItemKind = BlockTemplateItemRead["kind"];

/** A length as data: 25m, 1h, 1h 30m; nothing for an item without one. */
export function formatMinutes(minutes: number | null | undefined): string {
  if (!minutes) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** What an item's length chip says: the named duration and its length, or just the length. */
export function lengthLabel(item: {
  minutes: number | null;
  duration_label: string | null;
}): string {
  const length = formatMinutes(item.minutes);
  if (!length) return "";
  return item.duration_label ? `${item.duration_label} · ${length}` : length;
}

export const ITEM_KIND_LABELS: Record<TemplateItemKind, string> = {
  block_step: "Step",
  child_block: "Child block",
  task_slot: "Task slot",
  event_slot: "Event slot",
  task_template: "Recurring task",
  event_series: "Repeating event",
};

/** A child block's length comes from its own items, so only the other kinds take one. */
export function takesLength(kind: TemplateItemKind): boolean {
  return kind !== "child_block";
}

/**
 * Templates that can be added to `parent` as a child block. Blocks nest one level: a parent
 * used as a child elsewhere can't take children, and a template with children of its own
 * can't be one. The same child may appear more than once.
 */
export function childCandidates(
  parent: BlockTemplateRead,
  templates: readonly BlockTemplateRead[],
): BlockTemplateRead[] {
  if (parent.used_in.length > 0) return [];
  return templates.filter(
    (template) => template.id !== parent.id && template.archived_at === null && !template.is_parent,
  );
}

/** Why `parent` can't take child blocks, or null when it can. */
export function childBlockedReason(parent: BlockTemplateRead): string | null {
  if (parent.used_in.length === 0) return null;
  const names = parent.used_in.map((ref) => `“${ref.title}”`).join(", ");
  return `This block is a child block in ${names}, and blocks nest one level.`;
}

/** When a schedule runs, as data: "Today", "Fri, Nov 20", "Every weekday · until Dec 31". */
export function scheduleDays(schedule: BlockScheduleRead, today: string): string {
  if (!schedule.rrule) return relativeName(schedule.starts_on, today);
  const repeat = describeRepeat(parseRRule(schedule.rrule), schedule.starts_on);
  const from = schedule.starts_on > today ? ` · from ${dayDate(schedule.starts_on)}` : "";
  const until = schedule.ends_on ? ` · until ${dayDate(schedule.ends_on)}` : "";
  return `${repeat}${from}${until}`;
}

/** The schedule's time: "9 – 9:35 AM", "9 AM" (no end), or "" without a start. */
export function scheduleTime(schedule: BlockScheduleRead, format: TimeFormat): string {
  return formatTimeRange(schedule.start_time, schedule.end_time, format);
}

/** A start and optional end in the user's format; 12-hour ranges within one half of the
 * day say AM or PM once ("7 – 9 PM"). "" without a start. */
export function formatTimeRange(
  start: string | null,
  end: string | null,
  format: TimeFormat,
): string {
  if (!start) return "";
  const from = formatTime(start, format);
  if (!end) return from;
  const to = formatTime(end, format);
  const shared = format === "12h" && from.slice(-3) === to.slice(-3);
  return `${shared ? from.slice(0, -3) : from} – ${to}`;
}

/** The time the block would end, from a start time and a total length, on the same day. */
export function endTimeOf(start: string | null, minutes: number): string | null {
  if (!start) return null;
  const [hours, mins] = start.split(":").map(Number);
  const total = hours * 60 + mins + minutes;
  if (total >= 24 * 60) return null;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}:00`;
}
