import { useQuery } from "@tanstack/react-query";
import { Outlet, useOutletContext } from "react-router";
import {
  getDaysOptions,
  listLifeAreasOptions,
  listProjectsOptions,
  listTasksOptions,
} from "../../client/@tanstack/react-query.gen";
import type { DayRead, LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { isPendingDelete, usePendingDeletes } from "../../stores/pendingDeleteStore";

export type TasksData = {
  /** The server's today, which follows Settings › Day ends at. */
  today: string;
  tasks: TaskRead[];
  lifeAreas: LifeAreaRead[];
  projects: ProjectRead[];
  /** Today and the six days after it, with their events and routine steps (Next 7 days). */
  days: DayRead[];
};

type TasksContext = { data: TasksData | null; error: unknown };

/** The Tasks group's data, for the boards inside it. */
export function useTasksContext(): TasksContext {
  return useOutletContext<TasksContext>();
}

/**
 * Data provider for the /tasks/* routes (sidebar is now unified in AppLayout).
 * Loading the next 7 days first rolls unfinished tasks over to today and creates
 * those days' recurring tasks, as the week board does.
 */
export function TasksLayout() {
  const days = useQuery(getDaysOptions());
  const tasks = useQuery({
    ...listTasksOptions({ query: { include_cancelled: true } }),
    enabled: days.isSuccess,
  });
  const lifeAreas = useQuery(listLifeAreasOptions());
  const projects = useQuery(listProjectsOptions());
  const pending = usePendingDeletes((state) => state.pending);

  const data: TasksData | null =
    days.data && tasks.data && lifeAreas.data && projects.data
      ? {
          today: days.data.today,
          tasks: tasks.data.filter((task) => !isPendingDelete(pending, "task", task.id)),
          lifeAreas: lifeAreas.data,
          projects: projects.data.filter(
            (project) => project.status === "active" && project.archived_at === null,
          ),
          days: days.data.days,
        }
      : null;
  const error = days.error ?? tasks.error ?? lifeAreas.error ?? projects.error;

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <Outlet context={{ data, error } satisfies TasksContext} />
    </main>
  );
}
