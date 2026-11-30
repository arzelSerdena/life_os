import { useQuery } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { listTasksOptions } from "../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { EmptyState } from "../../components/EmptyState";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SkeletonRows } from "../../components/Skeleton";
import { compareIds } from "../../ids";
import { isPendingDelete, usePendingDeletes } from "../../stores/pendingDeleteStore";
import { onListKey } from "../tasks/TaskList";
import { TaskRow } from "../tasks/TaskRow";

type Group = { key: string; title: string; tasks: TaskRead[] };

/** Open tasks grouped by section (unsectioned first), in board order; done tasks last. */
export function listGroups(project: ProjectRead, tasks: TaskRead[]): Group[] {
  const open = tasks
    .filter((task) => task.status === "todo")
    .sort((a, b) => a.sort_order - b.sort_order || compareIds(a.id, b.id));
  const groups: Group[] = [
    {
      key: "none",
      title: "No section",
      tasks: open.filter((task) => task.section_id === null),
    },
    ...[...project.sections]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((section) => ({
        key: `section-${section.id}`,
        title: section.title,
        tasks: open.filter((task) => task.section_id === section.id),
      })),
  ];
  const done = tasks
    .filter((task) => task.status === "done")
    .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
  return [
    ...groups.filter((group) => group.tasks.length > 0),
    ...(done.length > 0 ? [{ key: "done", title: "Done", tasks: done }] : []),
  ];
}

/** A project's tasks as compact single-line rows, grouped by section. */
export function ProjectTaskList({
  project,
  area,
  today,
}: {
  project: ProjectRead;
  /** None for a standalone project. */
  area: LifeAreaRead | null;
  today: string;
}) {
  const tasks = useQuery(listTasksOptions({ query: { project_id: project.id } }));
  const pending = usePendingDeletes((state) => state.pending);

  if (tasks.isError) {
    return (
      <div className="px-(--page-gutter) pt-4">
        <QueryError error={tasks.error} onRetry={tasks.refetch} />
      </div>
    );
  }
  if (!tasks.data) {
    return (
      <div className="max-w-3xl px-(--page-gutter) pt-4">
        <SkeletonRows label="Loading tasks" />
      </div>
    );
  }
  const visible = tasks.data.filter((task) => !isPendingDelete(pending, "task", task.id));
  const groups = listGroups(project, visible);

  return (
    <Scroll className="min-h-0 flex-1 px-(--page-gutter) pt-4 pb-(--page-gutter)">
      {groups.length === 0 ? (
        <EmptyState icon={ListChecks} title="No tasks in this project yet." />
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: keys move between the rows inside
        <div onKeyDown={onListKey} className="flex max-w-3xl flex-col gap-5">
          {groups.map((group) => (
            <section key={group.key} aria-label={group.title}>
              <h2 className="mb-1 flex items-center gap-2 px-2 type-meta font-semibold text-(--text-tertiary)">
                {group.title}
                <span className="tabular-nums">{group.tasks.length}</span>
              </h2>
              <ul className="flex flex-col border-t border-(--border-default)/70">
                {group.tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    today={today}
                    areaColor={area?.color ?? null}
                    lifeAreas={area ? [area] : []}
                    projects={[project]}
                    showOwner={false}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Scroll>
  );
}
