import { QueryError } from "../../components/QueryError";
import { useNewTask } from "../../stores/newTaskStore";
import { useSidebarStore } from "../../stores/sidebarStore";
import { type Column, splitTasks, tasksForView } from "./board";
import { FilterMenu, useClearFilters, useViewFilters } from "./FilterMenu";
import { areaShown, openFirst, sortTasks, taskShown } from "./filters";
import { NewTaskButton } from "./NewTaskModal";
import { spotFor } from "./newTask";
import { Board } from "./TaskBoard";
import { useTasksContext } from "./TasksLayout";
import { NoMatch } from "./TasksPage";

/**
 * Board of all active projects grouped by top-level project (with subproject tasks rolled into
 * their parent project's column), without tab options.
 */
export function TasksProjectsBoardPage() {
  const { data, error } = useTasksContext();
  const filters = useViewFilters("projects", "area");
  const clearFilters = useClearFilters("projects");
  const openNewTask = useNewTask((state) => state.open);
  const tasksProjectOrder = useSidebarStore((state) => state.tasksProjectOrder);

  if (error) {
    return (
      <div className="p-(--page-gutter)">
        <QueryError error={error} />
      </div>
    );
  }
  if (!data) {
    return <p className="p-(--page-gutter) type-meta text-(--text-tertiary)">Loading…</p>;
  }

  const projectIds = data.projects.map((p) => p.id);
  const orderedIds = [
    ...tasksProjectOrder.filter((id) => projectIds.includes(id)),
    ...projectIds.filter((id) => !tasksProjectOrder.includes(id)),
  ];
  const orderedProjects = orderedIds
    .map((id) => data.projects.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => p !== undefined);

  const topProjects = orderedProjects.filter(
    (p) =>
      (p.parent_project_id === null ||
        !orderedProjects.some((parent) => parent.id === p.parent_project_id)) &&
      areaShown(filters, p.life_area_id),
  );

  const unfiltered = tasksForView("all", data.tasks, data.today).filter(
    (t) => t.project_id !== null && projectIds.includes(t.project_id),
  );
  const listed = tasksForView("all", data.tasks, data.today, filters.show)
    .filter((t) => t.project_id !== null && projectIds.includes(t.project_id))
    .filter((task) => taskShown(filters, task));
  const tasks = openFirst(sortTasks(listed, filters.sort));

  const areaColor = (lifeAreaId: string | null) =>
    data.lifeAreas.find((a) => a.id === lifeAreaId)?.color ?? null;

  const baseColumns: Column[] = topProjects.map((project) => {
    const childIds = orderedProjects
      .filter((p) => p.parent_project_id === project.id)
      .map((p) => p.id);
    const owned = tasks.filter(
      (t) =>
        t.project_id === project.id || (t.project_id !== null && childIds.includes(t.project_id)),
    );
    return {
      key: `project-${project.id}`,
      title: project.title,
      marker: { kind: "project", color: areaColor(project.life_area_id) },
      count: owned.filter((t) => t.status === "todo").length,
      subgroups: splitTasks(owned, filters.subgroup, {
        lifeAreas: data.lifeAreas,
        projects: data.projects,
      }),
    };
  });

  const columns = filters.show.emptyColumns
    ? baseColumns
    : baseColumns.filter((col) => col.subgroups.some((s) => s.tasks.length > 0));

  const onAdd = (columnKey: string, subgroupKey: string | null) =>
    openNewTask(spotFor(columnKey, subgroupKey, data.projects, {}), data.today);

  return (
    <>
      <header className="box-content flex h-(--page-header-height) shrink-0 items-center gap-3 px-(--page-gutter) pt-(--page-gutter)">
        <h1 className="truncate type-page-title text-(--page-title)">Projects</h1>
        <div className="ml-auto flex items-center gap-2">
          <FilterMenu view="projects" layout="area" lifeAreas={data.lifeAreas} />
          <NewTaskButton spot={{}} today={data.today} />
        </div>
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Board
          view="all"
          group="area"
          subgroupBy={filters.subgroup}
          sort={filters.sort}
          columns={columns}
          context={{ today: data.today, lifeAreas: data.lifeAreas, projects: data.projects }}
          showFlag={filters.subgroup !== "priority"}
          onAdd={onAdd}
        />
        {tasks.length === 0 &&
          (unfiltered.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
              <p className="type-body text-(--text-secondary)">No project tasks yet.</p>
            </div>
          ) : (
            <NoMatch onClear={clearFilters} />
          ))}
      </div>
    </>
  );
}
