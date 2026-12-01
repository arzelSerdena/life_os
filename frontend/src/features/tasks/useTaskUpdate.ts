import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { updateTaskMutation } from "../../client/@tanstack/react-query.gen";
import type { TaskRead, TaskUpdate } from "../../client/types.gen";

type Snapshot = [readonly unknown[], unknown][];

/** Whether a cached query is a plain task list (`GET /api/tasks`, any filter). */
function isTaskList(queryKey: readonly unknown[]): boolean {
  const head = queryKey[0];
  return (
    typeof head === "object" && head !== null && (head as { _id?: unknown })._id === "listTasks"
  );
}

/**
 * Applies a change to every cached task list at once, so the row shows it before the
 * server answers. Returns what the lists held, to put back if the change fails.
 */
export function patchTaskLists(
  queryClient: QueryClient,
  taskId: string,
  change: TaskUpdate,
): Snapshot {
  const lists = queryClient.getQueriesData<TaskRead[]>({
    predicate: (query) => isTaskList(query.queryKey),
  });
  for (const [key, tasks] of lists) {
    if (!Array.isArray(tasks)) continue;
    queryClient.setQueryData<TaskRead[]>(
      key,
      tasks.map((task) => (task.id === taskId ? applyChange(task, change) : task)),
    );
  }
  return lists;
}

/** A task with the sent fields changed; fields left out (undefined) stay as they are. */
export function applyChange(task: TaskRead, change: TaskUpdate): TaskRead {
  const next = { ...task } as Record<string, unknown>;
  for (const [field, value] of Object.entries(change)) {
    if (value !== undefined) next[field] = value;
  }
  return next as TaskRead;
}

/**
 * `PATCH /api/tasks/{id}` with an optimistic update: cancel in-flight list fetches, patch
 * every cached list, roll back on an error, and refresh everything once it settles (which
 * also brings sidebar counts and badges back in step).
 */
export function useTaskUpdate() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    ...updateTaskMutation(),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ predicate: (query) => isTaskList(query.queryKey) });
      return { snapshot: patchTaskLists(queryClient, variables.path.task_id, variables.body) };
    },
    onError: (_error, _variables, context) => {
      for (const [key, data] of context?.snapshot ?? []) queryClient.setQueryData(key, data);
    },
    // Success already refreshes every query (queryClient.ts); a failure needs it too.
    onSettled: (_data, error) => {
      if (error) void queryClient.invalidateQueries();
    },
  });
  return {
    ...mutation,
    /** Change one task's fields. */
    change: (taskId: string, body: TaskUpdate) =>
      mutation.mutate({ path: { task_id: taskId }, body }),
  };
}
