import { QueryClient } from "@tanstack/react-query";
import { expect, test } from "vitest";
import { listTasksQueryKey } from "../../client/@tanstack/react-query.gen";
import { taskRead } from "../../test-utils";
import { applyChange, patchTaskLists } from "./useTaskUpdate";

test("a change patches the task in every cached task list and leaves other queries alone", () => {
  const queryClient = new QueryClient();
  const task = taskRead({ title: "Draft", priority: "none" });
  const other = taskRead({ title: "Other" });
  const all = listTasksQueryKey();
  const project = listTasksQueryKey({ query: { project_id: "7" } });
  queryClient.setQueryData(all, [task, other]);
  queryClient.setQueryData(project, [task]);
  queryClient.setQueryData(["unrelated"], [task]);

  const snapshot = patchTaskLists(queryClient, task.id, { priority: "high" });

  expect(queryClient.getQueryData<(typeof task)[]>(all)?.[0]?.priority).toBe("high");
  expect(queryClient.getQueryData<(typeof task)[]>(all)?.[1]).toBe(other);
  expect(queryClient.getQueryData<(typeof task)[]>(project)?.[0]?.priority).toBe("high");
  expect(queryClient.getQueryData<(typeof task)[]>(["unrelated"])?.[0]?.priority).toBe("none");
  // The snapshot holds the lists as they were, for a rollback.
  expect(snapshot).toHaveLength(2);
  for (const [key, data] of snapshot) queryClient.setQueryData(key, data);
  expect(queryClient.getQueryData<(typeof task)[]>(all)?.[0]?.priority).toBe("none");
});

test("fields left out stay as they are; null clears", () => {
  const task = taskRead({ scheduled_date: "2026-12-01", due_date: "2026-12-04" });
  const changed = applyChange(task, { scheduled_date: null, due_date: undefined });
  expect(changed.scheduled_date).toBeNull();
  expect(changed.due_date).toBe("2026-12-04");
});
