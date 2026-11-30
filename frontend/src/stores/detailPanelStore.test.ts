import { expect, test } from "vitest";
import { itemParam, type PanelTarget, parseItemParam } from "./detailPanelStore";

test.each<PanelTarget>([
  { kind: "task", id: "12" },
  { kind: "project", id: "3" },
  { kind: "event", id: "5", day: "2026-12-01" },
  { kind: "event", id: "5", day: null },
  { kind: "block", id: "9", day: "2026-12-02" },
])("%o survives a round trip through ?item=", (target) => {
  expect(parseItemParam(itemParam(target))).toEqual(target);
});

test.each([null, "", "task", "task-x", "user-3", "block-4"])("%s is not an item", (value) => {
  expect(parseItemParam(value)).toBeNull();
});
