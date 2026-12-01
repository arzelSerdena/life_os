import { useQuery } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import { listTasksOptions } from "../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { EmptyState } from "../../components/EmptyState";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SkeletonRows } from "../../components/Skeleton";
import { compareIds } from "../../ids";
import { isPendingDelete, usePendingDeletes } from "../../stores/pendingDeleteStore";
import { SectionedRows } from "../tasks/SectionedRows";
import { TaskRow } from "../tasks/TaskRow";
import { TaskTableView } from "../tasks/TaskTableView";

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
  const tasks = useProjectTasks(project.id);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  if (tasks.isError) return <TasksError error={tasks.error} onRetry={tasks.refetch} />;
  if (!tasks.visible) return <TasksLoading />;
  const groups = listGroups(project, tasks.visible);

  return (
    <Scroll ref={setScroller} className="min-h-0 flex-1 px-(--page-gutter) pt-4 pb-(--page-gutter)">
      {groups.length === 0 ? (
        <EmptyState icon={ListChecks} title="No tasks in this project yet." />
      ) : (
        <SectionedRows
          sections={groups.map((group) => ({ ...group, count: group.tasks.length }))}
          scroller={scroller}
          renderRow={(task) => (
            <TaskRow
              key={task.id}
              task={task}
              today={today}
              areaColor={area?.color ?? null}
              lifeAreas={area ? [area] : []}
              projects={[project]}
              showOwner={false}
            />
          )}
        />
      )}
    </Scroll>
  );
}

/** A project's tasks as the Table: open ones first in board order, then done ones. */
export function ProjectTaskTable({
  project,
  area,
  today,
}: {
  project: ProjectRead;
  area: LifeAreaRead | null;
  today: string;
}) {
  const tasks = useProjectTasks(project.id);
  if (tasks.isError) return <TasksError error={tasks.error} onRetry={tasks.refetch} />;
  if (!tasks.visible) return <TasksLoading />;
  const rows = listGroups(project, tasks.visible).flatMap((group) => group.tasks);
  if (rows.length === 0) {
    return (
      <div className="px-(--page-gutter) pt-4">
        <EmptyState icon={ListChecks} title="No tasks in this project yet." />
      </div>
    );
  }
  return (
    <TaskTableView
      tasks={rows}
      today={today}
      lifeAreas={area ? [area] : []}
      projects={[project]}
      showOwner={false}
    />
  );
}

/** The project's own tasks, without the ones waiting to be deleted. */
export function useProjectTasks(projectId: string) {
  const tasks = useQuery(listTasksOptions({ query: { project_id: projectId } }));
  const pending = usePendingDeletes((state) => state.pending);
  const visible = tasks.data?.filter((task) => !isPendingDelete(pending, "task", task.id));
  return { ...tasks, visible };
}

function TasksError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="px-(--page-gutter) pt-4">
      <QueryError error={error} onRetry={onRetry} />
    </div>
  );
}

function TasksLoading() {
  return (
    <div className="max-w-3xl px-(--page-gutter) pt-4">
      <SkeletonRows label="Loading tasks" />
    </div>
  );
}
