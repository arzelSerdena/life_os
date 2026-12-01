import { expect, test } from "vitest";
import type { AreaProjectRead, ProjectPageRead } from "../../client/types.gen";
import { rollupProgress } from "./rollup";

const sub = (done: number, total: number): AreaProjectRead => ({
  id: `${done}-${total}`,
  title: "Sub",
  status: "active",
  start: "2026-11-01",
  due_date: null,
  completed_on: null,
  done,
  total,
});

const page = (subs: AreaProjectRead[]) =>
  ({
    project: { progress: { done: 3, total: 5 } },
    sub_projects: subs,
  }) as unknown as ProjectPageRead;

test("a parent's progress counts its sub-projects' tasks when the toggle is on", () => {
  expect(rollupProgress(page([sub(1, 4), sub(2, 2)]), true)).toEqual({ done: 6, total: 11 });
  expect(rollupProgress(page([sub(1, 4), sub(2, 2)]), false)).toEqual({ done: 3, total: 5 });
});

test("a project with no sub-projects shows its own progress", () => {
  expect(rollupProgress(page([]), true)).toEqual({ done: 3, total: 5 });
});
