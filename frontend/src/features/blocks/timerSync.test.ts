import { expect, test } from "vitest";
import { startFocus } from "./blockTimer";
import { isNewer } from "./timerSync";

test("the newer change wins, and a tie goes to the higher tab id", () => {
  expect(isNewer({ updatedAt: 2, origin: "a" }, { updatedAt: 1, origin: "b" })).toBe(true);
  expect(isNewer({ updatedAt: 1, origin: "b" }, { updatedAt: 2, origin: "a" })).toBe(false);
  expect(isNewer({ updatedAt: 5, origin: "b" }, { updatedAt: 5, origin: "a" })).toBe(true);
  expect(isNewer({ updatedAt: 5, origin: "a" }, { updatedAt: 5, origin: "b" })).toBe(false);
});

test("a focus session runs 25 minutes on its task", () => {
  const run = startFocus({ id: "t1", title: "Write essay" }, "2026-11-18", 1000);
  expect(run).toMatchObject({
    kind: "focus",
    taskId: "t1",
    stepTitle: "Write essay",
    plannedMs: 25 * 60_000,
    runningSince: 1000,
  });
  expect(startFocus(null, "2026-11-18", 0).stepTitle).toBe("Focus");
});
