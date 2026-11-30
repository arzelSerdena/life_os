import { expect, test } from "vitest";
import { startHour } from "./CalendarGrid";

test.each([
  ["2026-12-01T05:30:00", "07:00:00"],
  ["2026-12-01T08:10:00", "07:00:00"],
  ["2026-12-01T14:45:00", "13:00:00"],
  ["2026-12-01T23:30:00", "22:00:00"],
])("at %s the timed grid starts at %s", (now, start) => {
  expect(startHour(new Date(now))).toBe(start);
});
