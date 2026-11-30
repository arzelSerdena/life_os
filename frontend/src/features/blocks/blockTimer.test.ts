import { describe, expect, it } from "vitest";
import type { BlockDayItemRead, BlockDayRead, TaskRead } from "../../client/types.gen";
import {
  canRun,
  EXTEND_MS,
  elapsed,
  extend,
  formatClock,
  isTimeUp,
  markSaved,
  nextRunnable,
  pause,
  remaining,
  resume,
  startRun,
  unsavedSeconds,
} from "./blockTimer";
import { alarmKey, dueAlarms } from "./useBlockStartAlarms";

const MIN = 60_000;

function item(position: number, overrides: Partial<BlockDayItemRead> = {}): BlockDayItemRead {
  return {
    position,
    id: null,
    template_item_id: null,
    group: null,
    kind: "block_step",
    title: `Step ${position}`,
    minutes: 5,
    duration_label: null,
    start_time: null,
    end_time: null,
    fixed_time: false,
    status: "todo",
    task: null,
    event: null,
    rolled_out: false,
    actual_seconds: 0,
    ...overrides,
  };
}

function block(items: BlockDayItemRead[], overrides: Partial<BlockDayRead> = {}): BlockDayRead {
  return {
    schedule_id: "3",
    block_template_id: "1",
    title: "Learning block",
    day: "2026-11-29",
    instance_id: null,
    start_time: "09:00:00",
    end_time: "09:35:00",
    schedule_start_time: "09:00:00",
    start_time_override: null,
    total_minutes: 35,
    is_cancelled: false,
    is_repeating: false,
    alarm_enabled: false,
    done: 0,
    total: items.length,
    items,
    ...overrides,
  };
}

describe("which items run", () => {
  const task = { id: "9", title: "Read" } as TaskRead;
  const learning = block([
    item(0, { kind: "task_slot", title: "Focus" }), // empty slot
    item(1, { status: "done" }),
    item(2, { kind: "event", title: "Call" }),
    item(3, { rolled_out: true }),
    item(4, { kind: "task_slot", task }),
    item(5),
  ]);

  it("skips empty slots, done steps, events and ghosts", () => {
    expect(nextRunnable(learning)?.position).toBe(4);
    expect(nextRunnable(learning, 4)?.position).toBe(5);
    expect(nextRunnable(learning, 5)).toBeNull();
  });

  it("runs only today's block, not cancelled, with something left to do", () => {
    expect(canRun(learning, "2026-11-29")).toBe(true);
    expect(canRun(learning, "2026-11-30")).toBe(false);
    expect(canRun({ ...learning, is_cancelled: true }, "2026-11-29")).toBe(false);
    expect(canRun(block([item(0, { status: "done" })]), "2026-11-29")).toBe(false);
  });
});

describe("the countdown", () => {
  const learning = block([item(0, { minutes: 25, duration_label: "Focus mode" })]);
  const start = 1_000_000;
  const run = startRun(learning, learning.items[0], start);

  it("counts down from the wall clock, so missed ticks never drift", () => {
    expect(run.plannedMs).toBe(25 * MIN);
    expect(run.durationLabel).toBe("Focus mode");
    expect(remaining(run, start + 10 * MIN)).toBe(15 * MIN);
    expect(isTimeUp(run, start + 25 * MIN - 1)).toBe(false);
    expect(isTimeUp(run, start + 25 * MIN)).toBe(true);
    expect(remaining(run, start + 26 * MIN)).toBe(-MIN);
  });

  it("stops counting while paused", () => {
    const paused = pause(run, start + 10 * MIN);
    expect(elapsed(paused, start + 60 * MIN)).toBe(10 * MIN);
    const resumed = resume(paused, start + 60 * MIN);
    expect(remaining(resumed, start + 65 * MIN)).toBe(10 * MIN);
  });

  it("+5m adds five minutes, from now once over, and re-arms the alarm", () => {
    expect(remaining(extend(run, start + 10 * MIN), start + 10 * MIN)).toBe(15 * MIN + EXTEND_MS);
    const over = { ...run, alarmed: true };
    const extended = extend(over, start + 27 * MIN);
    expect(remaining(extended, start + 27 * MIN)).toBe(EXTEND_MS);
    expect(extended.alarmed).toBe(false);
  });

  it("counts up for a step without a length", () => {
    const open = startRun(learning, item(0, { minutes: null }), start);
    expect(remaining(open, start + MIN)).toBeNull();
    expect(isTimeUp(open, start + 999 * MIN)).toBe(false);
    expect(elapsed(open, start + MIN)).toBe(MIN);
  });

  it("sends each whole second spent once", () => {
    expect(unsavedSeconds(run, start + 61_500)).toBe(61);
    const saved = markSaved(run, 61);
    expect(unsavedSeconds(saved, start + 61_500)).toBe(0);
    expect(unsavedSeconds(saved, start + 64_000)).toBe(3);
  });
});

describe("formatClock", () => {
  it("shows minutes and seconds, hours when needed, and time over", () => {
    expect(formatClock(25 * MIN)).toBe("25:00");
    expect(formatClock(24 * MIN + 12_000)).toBe("24:12");
    expect(formatClock(400)).toBe("0:01");
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(62 * MIN + 3000)).toBe("1:02:03");
    expect(formatClock(-42_000)).toBe("+0:42");
  });
});

describe("dueAlarms", () => {
  const morning = block([], { alarm_enabled: true, start_time: "09:00:00" });
  const at = (time: string) => new Date(`2026-11-29T${time}`);

  it("is due from the start time for two minutes", () => {
    expect(dueAlarms([morning], at("08:59:59"), [])).toEqual([]);
    expect(dueAlarms([morning], at("09:00:00"), [])).toEqual([morning]);
    expect(dueAlarms([morning], at("09:01:59"), [])).toEqual([morning]);
    expect(dueAlarms([morning], at("09:02:00"), [])).toEqual([]);
  });

  it("goes off once, and not for blocks without an alarm or cancelled", () => {
    expect(dueAlarms([morning], at("09:00:30"), [alarmKey(morning)])).toEqual([]);
    expect(dueAlarms([{ ...morning, alarm_enabled: false }], at("09:00:30"), [])).toEqual([]);
    expect(dueAlarms([{ ...morning, is_cancelled: true }], at("09:00:30"), [])).toEqual([]);
  });
});
