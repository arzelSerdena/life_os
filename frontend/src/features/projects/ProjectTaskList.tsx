import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarDays, Flag, ListChecks } from "lucide-react";
import {
  completeTaskMutation,
  listTasksOptions,
  reopenTaskMutation,
} from "../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { EmptyState } from "../../components/EmptyState";
import { EntityCheckbox } from "../../components/EntityCheckbox";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SkeletonRows } from "../../components/Skeleton";
import { useChangeToast } from "../../stores/changeToastStore";
import { isPendingDelete, usePendingDeletes } from "../../stores/pendingDeleteStore";
import { PanelLink } from "../detail-panel/PanelLink";
import { shortDate } from "../life-areas/overview/format";
import { areaDataAttribute } from "../life-areas/palette";
import { isOverdue } from "../tasks/board";

type Group = { key: string; title: string; tasks: TaskRead[] };

/** Open tasks grouped by section (unsectioned first), in board order; done tasks last. */
export function listGroups(project: ProjectRead, tasks: TaskRead[]): Group[] {
  const open = tasks
    .filter((task) => task.status === "todo")
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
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
  area: LifeAreaRead;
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
        <div data-area={areaDataAttribute(area.color)} className="flex max-w-3xl flex-col gap-5">
          {groups.map((group) => (
            <section key={group.key} aria-label={group.title}>
              <h2 className="mb-1 flex items-center gap-2 px-2 type-meta font-semibold text-(--text-tertiary)">
                {group.title}
                <span className="tabular-nums">{group.tasks.length}</span>
              </h2>
              <ul className="flex flex-col border-t border-(--border-default)/70">
                {group.tasks.map((task) => (
                  <TaskRow key={task.id} task={task} today={today} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Scroll>
  );
}

function TaskRow({ task, today }: { task: TaskRead; today: string }) {
  const showToast = useChangeToast((state) => state.show);
  const complete = useMutation({
    ...completeTaskMutation(),
    onSuccess: (change) => showToast(`Completed “${task.title}”`, change.batch_id ?? null),
  });
  const reopen = useMutation(reopenTaskMutation());
  const done = task.status === "done";
  const date = task.scheduled_date ?? task.due_date;
  const late = isOverdue(task, today);
  const flagged = task.priority === "high" || task.priority === "medium";

  return (
    <li className="relative flex h-10 items-center gap-2.5 border-b border-(--border-default)/70 px-2 transition-colors duration-100 hover:bg-(--bg-hover)">
      <EntityCheckbox
        checked={done}
        label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
        onChange={() =>
          done
            ? reopen.mutate({ path: { task_id: task.id } })
            : complete.mutate({ path: { task_id: task.id } })
        }
        className="relative z-10"
      />
      <PanelLink
        target={{ kind: "task", id: task.id }}
        stretched
        className={`min-w-0 flex-1 truncate type-body ${done ? "text-(--text-tertiary) line-through" : "text-(--text-primary)"}`}
      >
        {task.title}
      </PanelLink>
      {flagged && !done && (
        <Flag
          aria-label={`${task.priority} priority`}
          className={`size-3.5 shrink-0 ${task.priority === "high" ? "text-(--text-danger)" : "text-(--text-tertiary)"}`}
        />
      )}
      {date && !done && (
        <span
          className={`flex shrink-0 items-center gap-1 type-meta tabular-nums ${late ? "text-(--text-danger)" : "text-(--text-tertiary)"}`}
        >
          <CalendarDays aria-hidden className="size-3.5" />
          {shortDate(date)}
        </span>
      )}
    </li>
  );
}
