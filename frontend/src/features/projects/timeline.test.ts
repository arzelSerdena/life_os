import { expect, test } from "vitest";
import { taskRead } from "../../test-utils";
import {
  barOf,
  DAY_WIDTH,
  dateAt,
  daysMoved,
  dragChange,
  draggedBar,
  mondayOf,
  ticks,
  timelineRange,
  xOf,
} from "./timeline";

test("a bar runs from the scheduled date to the due date", () => {
  expect(barOf(taskRead({ scheduled_date: "2026-12-01", due_date: "2026-12-04" }))).toEqual({
    start: "2026-12-01",
    end: "2026-12-04",
  });
  expect(barOf(taskRead({ due_date: "2026-12-04" }))).toEqual({
    start: "2026-12-04",
    end: "2026-12-04",
  });
  expect(barOf(taskRead({ scheduled_date: "2026-12-09", due_date: "2026-12-04" }))).toEqual({
    start: "2026-12-04",
    end: "2026-12-09",
  });
  expect(barOf(taskRead({}))).toBeNull();
});

test("the range starts on a Monday, padded, and spans at least the zoom's least span", () => {
  // 2026-12-01 is a Tuesday.
  expect(mondayOf("2026-12-01")).toBe("2026-11-30");
  expect(mondayOf("2026-11-30")).toBe("2026-11-30");
  const range = timelineRange([null, "2026-12-10"], "2026-12-01", "week");
  expect(range.start).toBe("2026-11-23");
  expect(range.days).toBe(28);
  const long = timelineRange(["2027-03-01"], "2026-12-01", "week");
  expect(long.days).toBeGreaterThan(90);
});

test("x positions and the date under the pointer agree", () => {
  const range = { start: "2026-11-30", days: 28 };
  expect(xOf("2026-12-02", range, "week")).toBe(2 * DAY_WIDTH.week);
  expect(dateAt(2 * DAY_WIDTH.week + 5, range, "week")).toBe("2026-12-02");
  expect(dateAt(-40, range, "week")).toBe("2026-11-30");
  expect(dateAt(10_000, range, "week")).toBe("2026-12-27");
});

test("pointer moves round to whole days", () => {
  expect(daysMoved(DAY_WIDTH.month * 2.4, "month")).toBe(2);
  expect(daysMoved(DAY_WIDTH.month * 2.6, "month")).toBe(3);
  expect(daysMoved(-DAY_WIDTH.week * 1.2, "week")).toBe(-1);
  expect(daysMoved(1, "week")).toBe(0);
});

test("dragged ends never cross", () => {
  const bar = { start: "2026-12-01", end: "2026-12-03" };
  expect(draggedBar(bar, "move", 2)).toEqual({ start: "2026-12-03", end: "2026-12-05" });
  expect(draggedBar(bar, "start", 5)).toEqual({ start: "2026-12-03", end: "2026-12-03" });
  expect(draggedBar(bar, "end", -5)).toEqual({ start: "2026-12-01", end: "2026-12-01" });
});

test("moving a bar shifts whichever dates the task has", () => {
  const both = taskRead({ scheduled_date: "2026-12-01", due_date: "2026-12-03" });
  expect(dragChange(both, "move", 2)).toEqual({
    scheduled_date: "2026-12-03",
    due_date: "2026-12-05",
  });
  expect(dragChange(taskRead({ due_date: "2026-12-03" }), "move", -1)).toEqual({
    due_date: "2026-12-02",
  });
  expect(dragChange(both, "move", 0)).toBeNull();
  expect(dragChange(taskRead({}), "move", 3)).toBeNull();
});

test("stretching an end changes it, and gives a one-date task a range", () => {
  const both = taskRead({ scheduled_date: "2026-12-01", due_date: "2026-12-03" });
  expect(dragChange(both, "end", 2)).toEqual({
    scheduled_date: "2026-12-01",
    due_date: "2026-12-05",
  });
  expect(dragChange(both, "start", -1)).toEqual({
    scheduled_date: "2026-11-30",
    due_date: "2026-12-03",
  });
  expect(dragChange(taskRead({ scheduled_date: "2026-12-01" }), "end", 2)).toEqual({
    scheduled_date: "2026-12-01",
    due_date: "2026-12-03",
  });
  expect(dragChange(taskRead({ due_date: "2026-12-03" }), "start", -2)).toEqual({
    scheduled_date: "2026-12-01",
    due_date: "2026-12-03",
  });
  // Already at the end's limit: nothing changes.
  expect(dragChange(taskRead({ due_date: "2026-12-03" }), "end", -2)).toBeNull();
});

test("the scale labels days, Mondays or months by zoom", () => {
  const range = { start: "2026-11-30", days: 35 };
  expect(ticks(range, "week")).toHaveLength(35);
  expect(ticks(range, "month").map((t) => t.label)).toEqual([
    "Nov 30",
    "Dec 7",
    "Dec 14",
    "Dec 21",
    "Dec 28",
  ]);
  expect(ticks(range, "quarter").map((t) => t.label)).toEqual(["Dec", "Jan"]);
});
