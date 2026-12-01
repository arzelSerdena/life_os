import { describe, expect, it } from "vitest";
import type { DayRead, OccurrenceRead, TaskRead } from "../../client/types.gen";
import { dueReminders, type Reminder, remindersFor, startsIn } from "./reminders";

const DAY = "2026-12-01";
const at = (time: string) => new Date(`${DAY}T${time}`).getTime();

function task(overrides: Partial<TaskRead>): TaskRead {
  return {
    id: "t1",
    title: "Call the dentist",
    status: "todo",
    scheduled_date: DAY,
    scheduled_time: "09:30:00",
    ...overrides,
  } as TaskRead;
}

function event(overrides: Partial<OccurrenceRead>): OccurrenceRead {
  return {
    event_id: "e1",
    occurrence_date: DAY,
    title: "Standup",
    start_date: DAY,
    end_date: DAY,
    start_time: "10:00:00",
    is_repeating: false,
    is_cancelled: false,
    ...overrides,
  } as OccurrenceRead;
}

function day(tasks: TaskRead[], events: OccurrenceRead[]): DayRead {
  return { day: DAY, tasks, events, routine_steps: [] };
}

describe("remindersFor", () => {
  it("keeps open timed tasks and timed events that start that day, by start", () => {
    const reminders = remindersFor(
      day(
        [
          task({ id: "late", scheduled_time: "11:00:00" }),
          task({ id: "untimed", scheduled_time: null }),
          task({ id: "done", status: "done" }),
          task({ id: "due-only", scheduled_date: null, due_date: DAY }),
        ],
        [
          event({}),
          event({ event_id: "allday", start_time: null }),
          event({ event_id: "cancelled", is_cancelled: true }),
          event({ event_id: "yesterday", start_date: "2026-11-30" }),
          event({ event_id: "weekly", is_repeating: true }),
        ],
      ),
    );
    expect(reminders.map((r) => r.key)).toEqual([
      `event:e1:${DAY}`,
      `event:weekly:${DAY}`,
      `task:late:${DAY}`,
    ]);
    expect(reminders[1].target).toEqual({ kind: "event", id: "weekly", day: DAY });
    expect(reminders[2].target).toEqual({ kind: "task", id: "late" });
  });
});

describe("dueReminders", () => {
  const [reminder] = remindersFor(day([task({})], [])) as [Reminder];

  it("is due from the lead time until five minutes after the start, once", () => {
    expect(dueReminders([reminder], at("09:19:00"), 10, [], {})).toEqual([]);
    expect(dueReminders([reminder], at("09:20:00"), 10, [], {})).toEqual([reminder]);
    expect(dueReminders([reminder], at("09:34:59"), 10, [], {})).toEqual([reminder]);
    expect(dueReminders([reminder], at("09:35:00"), 10, [], {})).toEqual([]);
    expect(dueReminders([reminder], at("09:25:00"), 10, [reminder.key], {})).toEqual([]);
  });

  it("brings a snoozed one back when the snooze ends, even after the start", () => {
    const snoozed = { [reminder.key]: at("09:45:00") };
    expect(dueReminders([reminder], at("09:40:00"), 10, [reminder.key], snoozed)).toEqual([]);
    expect(dueReminders([reminder], at("09:45:00"), 10, [reminder.key], snoozed)).toEqual([
      reminder,
    ]);
  });
});

it("startsIn counts minutes either side of the start", () => {
  expect(startsIn(at("09:30:00"), at("09:20:00"))).toBe("Starts in 10 min");
  expect(startsIn(at("09:30:00"), at("09:30:10"))).toBe("Starts now");
  expect(startsIn(at("09:30:00"), at("09:33:00"))).toBe("Started 3 min ago");
});
