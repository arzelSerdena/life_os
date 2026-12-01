import { expect, test } from "vitest";
import { lifeArea, taskRead } from "../../test-utils";
import { formatEstimate, nextSort, ownerName, parseEstimate, sortRows } from "./table";

const owners = { lifeAreas: [lifeArea({ id: "1", title: "Health" })], projects: [] };

test("header clicks cycle ascending, descending, then the view's own order", () => {
  expect(nextSort(null, "due")).toEqual({ column: "due", direction: "asc" });
  expect(nextSort({ column: "due", direction: "asc" }, "due")).toEqual({
    column: "due",
    direction: "desc",
  });
  expect(nextSort({ column: "due", direction: "desc" }, "due")).toBeNull();
  expect(nextSort({ column: "due", direction: "desc" }, "title")).toEqual({
    column: "title",
    direction: "asc",
  });
});

test("rows sort by a column, with empty values last either way and ties in view order", () => {
  const a = taskRead({ title: "a", due_date: "2026-12-05" });
  const b = taskRead({ title: "b", due_date: null });
  const c = taskRead({ title: "c", due_date: "2026-12-01" });
  const d = taskRead({ title: "d", due_date: "2026-12-01" });
  const titles = (sort: Parameters<typeof sortRows>[1]) =>
    sortRows([a, b, c, d], sort, owners).map((task) => task.title);

  expect(titles(null)).toEqual(["a", "b", "c", "d"]);
  expect(titles({ column: "due", direction: "asc" })).toEqual(["c", "d", "a", "b"]);
  expect(titles({ column: "due", direction: "desc" })).toEqual(["a", "c", "d", "b"]);
});

test("priority sorts high first, with no priority last", () => {
  const none = taskRead({ title: "none", priority: "none" });
  const low = taskRead({ title: "low", priority: "low" });
  const high = taskRead({ title: "high", priority: "high" });
  expect(
    sortRows([none, low, high], { column: "priority", direction: "asc" }, owners).map(
      (t) => t.title,
    ),
  ).toEqual(["high", "low", "none"]);
});

test("titles and owners sort without regard to case", () => {
  const inbox = taskRead({ title: "Zeta" });
  const health = taskRead({ title: "alpha", life_area_id: "1" });
  expect(ownerName(inbox, owners)).toBe("Inbox");
  expect(ownerName(health, owners)).toBe("Health");
  expect(
    sortRows([inbox, health], { column: "title", direction: "asc" }, owners).map((t) => t.title),
  ).toEqual(["alpha", "Zeta"]);
  expect(
    sortRows([inbox, health], { column: "owner", direction: "asc" }, owners).map((t) => t.title),
  ).toEqual(["alpha", "Zeta"]);
});

test("estimates read minutes, hours and both, and refuse the rest", () => {
  expect(parseEstimate("30")).toBe(30);
  expect(parseEstimate("15m")).toBe(15);
  expect(parseEstimate("90 min")).toBe(90);
  expect(parseEstimate("1h")).toBe(60);
  expect(parseEstimate("1h30")).toBe(90);
  expect(parseEstimate("1h 30m")).toBe(90);
  expect(parseEstimate("1.5h")).toBe(90);
  expect(parseEstimate("  ")).toBeNull();
  expect(parseEstimate("soon")).toBeUndefined();
  expect(parseEstimate("0")).toBeUndefined();
  expect(parseEstimate("25h")).toBeUndefined();
});

test("estimates show as minutes, hours, or both", () => {
  expect(formatEstimate(null)).toBe("");
  expect(formatEstimate(45)).toBe("45m");
  expect(formatEstimate(60)).toBe("1h");
  expect(formatEstimate(90)).toBe("1h 30m");
});
