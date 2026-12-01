import type { DayRead } from "../../client/types.gen";
import type { PanelTarget } from "../../stores/detailPanelStore";

/** Something with a start time today that a reminder can be about. */
export type Reminder = {
  /** "task:<id>:<day>" or "event:<id>:<day>"; ends with the day, so old ones can be dropped. */
  key: string;
  title: string;
  /** "09:30:00", the start time. */
  time: string;
  startsAt: number;
  target: PanelTarget;
};

/** How long after the start a reminder still shows (the app was closed through it otherwise). */
export const LATE_BY_MS = 5 * 60_000;
export const SNOOZE_MS = 10 * 60_000;
export const LEAD_MINUTES = [0, 5, 10, 15, 30] as const;
export type LeadMinutes = (typeof LEAD_MINUTES)[number];

function startsAt(day: string, time: string): number {
  return new Date(`${day}T${time}`).getTime();
}

/** Open tasks with a time and events with a start time, on one day. Cancelled and done ones,
 * all-day events and events that started on an earlier day are left out. */
export function remindersFor(day: DayRead): Reminder[] {
  const tasks = day.tasks.flatMap((task): Reminder[] =>
    task.status === "todo" && task.scheduled_time && task.scheduled_date === day.day
      ? [
          {
            key: `task:${task.id}:${day.day}`,
            title: task.title,
            time: task.scheduled_time,
            startsAt: startsAt(day.day, task.scheduled_time),
            target: { kind: "task", id: task.id },
          },
        ]
      : [],
  );
  const events = day.events.flatMap((event): Reminder[] =>
    !event.is_cancelled && event.start_time && event.start_date === day.day
      ? [
          {
            key: `event:${event.event_id}:${day.day}`,
            title: event.title,
            time: event.start_time,
            startsAt: startsAt(day.day, event.start_time),
            target: {
              kind: "event",
              id: event.event_id,
              day: event.is_repeating ? event.occurrence_date : null,
            },
          },
        ]
      : [],
  );
  return [...tasks, ...events].sort((a, b) => a.startsAt - b.startsAt);
}

/**
 * The reminders due at `now`: `leadMinutes` before the start until five minutes after it,
 * once each. A snoozed one is due again when its snooze ends, however late that is.
 */
export function dueReminders(
  reminders: readonly Reminder[],
  now: number,
  leadMinutes: number,
  fired: readonly string[],
  snoozed: Readonly<Record<string, number>>,
): Reminder[] {
  return reminders.filter((reminder) => {
    const until = snoozed[reminder.key];
    if (until !== undefined) return now >= until;
    if (fired.includes(reminder.key)) return false;
    const early = reminder.startsAt - leadMinutes * 60_000;
    return now >= early && now < reminder.startsAt + LATE_BY_MS;
  });
}

/** "Starts now", "Starts in 10 min", "Started 3 min ago". */
export function startsIn(startsAt: number, now: number): string {
  const minutes = Math.round((startsAt - now) / 60_000);
  if (minutes === 0) return "Starts now";
  if (minutes > 0) return `Starts in ${minutes} min`;
  return `Started ${-minutes} min ago`;
}
