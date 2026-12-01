import { describe, expect, it } from "vitest";
import type { BlockDayItemRead, BlockDayRead, DayRead, TaskRead } from "../../client/types.gen";
import {
  blockMembers,
  daysOutsideBlocks,
  groupItems,
  hasEnded,
  isEmptySlot,
  unfinishedTasks,
} from "./blockDay";

function item(overrides: Partial<BlockDayItemRead> = {}): BlockDayItemRead {
  return {
    position: 0,
    id: null,
    template_item_id: null,
    group: null,
    kind: "block_step",
    title: "Recall",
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
    schedule_id: "1",
    block_template_id: "1",
    title: "Learning block",
    day: "2026-11-18",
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
    total: 0,
    items,
    ...overrides,
  };
}

const task = (id: string) => ({ id, title: `Task ${id}` }) as TaskRead;
const event = { event_id: "4", occurrence_date: "2026-11-18" } as BlockDayItemRead["event"];

describe("blockMembers", () => {
  it("collects the tasks and event occurrences inside blocks, not cancelled ones", () => {
    const members = blockMembers([
      block([item({ kind: "task_slot", task: task("7") }), item({ kind: "event", event })]),
      block([item({ kind: "task", task: task("8") })], { is_cancelled: true }),
    ]);
    expect([...members.tasks]).toEqual(["7"]);
    expect([...members.events]).toEqual(["4:2026-11-18"]);
  });
});

describe("daysOutsideBlocks", () => {
  it("takes a block's tasks and events out of the day lists", () => {
    const day = {
      day: "2026-11-18",
      tasks: [task("7"), task("9")],
      events: [event],
      routine_steps: [],
      blocks: [block([item({ kind: "task", task: task("7") }), item({ kind: "event", event })])],
    } as unknown as DayRead;
    const [shown] = daysOutsideBlocks([day]);
    expect(shown.tasks.map((t) => t.id)).toEqual(["9"]);
    expect(shown.events).toEqual([]);
  });
});

describe("groupItems", () => {
  it("puts consecutive items from one child block under its title", () => {
    const groups = groupItems([
      item({ position: 0 }),
      item({ position: 1, group: "Learning" }),
      item({ position: 2, group: "Learning" }),
      item({ position: 3, group: null }),
    ]);
    expect(groups.map((g) => [g.title, g.items.length])).toEqual([
      [null, 1],
      ["Learning", 2],
      [null, 1],
    ]);
  });
});

describe("isEmptySlot", () => {
  it("is a slot with nothing in it that didn't roll over", () => {
    expect(isEmptySlot(item({ kind: "task_slot" }))).toBe(true);
    expect(isEmptySlot(item({ kind: "task_slot", task: task("1") }))).toBe(false);
    expect(isEmptySlot(item({ kind: "task_slot", rolled_out: true }))).toBe(false);
    expect(isEmptySlot(item())).toBe(false);
  });
});

describe("moving unfinished tasks", () => {
  const open = { ...task("1"), status: "todo" } as TaskRead;
  const done = { ...task("2"), status: "done" } as TaskRead;
  const items = [
    item({ kind: "task", task: open }),
    item({ kind: "task", task: done }),
    item({ kind: "task", task: null, rolled_out: true, title: "Moved" }),
    item(),
  ];

  it("counts the open tasks only", () => {
    expect(unfinishedTasks(block(items)).map((found) => found.task?.id)).toEqual(["1"]);
  });

  it("is offered once the block has ended", () => {
    const today = block(items);
    expect(hasEnded(today, "2026-11-18", "09:34")).toBe(false);
    expect(hasEnded(today, "2026-11-18", "09:35")).toBe(true);
    expect(hasEnded(block(items, { day: "2026-11-17" }), "2026-11-18", "08:00")).toBe(true);
    expect(hasEnded(block(items, { day: "2026-11-19" }), "2026-11-18", "23:00")).toBe(false);
    expect(
      hasEnded(block(items, { is_cancelled: true, day: "2026-11-17" }), "2026-11-18", "08:00"),
    ).toBe(false);
  });
});
