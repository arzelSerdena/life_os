import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  Inbox,
  type LucideIcon,
  Plus,
  SquareCheck,
  SquareX,
  Sun,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Outlet, useOutletContext } from "react-router";
import {
  getDaysOptions,
  listLifeAreasOptions,
  listProjectsOptions,
  listTasksOptions,
} from "../../client/@tanstack/react-query.gen";
import type { DayRead, LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { IconButton } from "../../components/IconButton";
import { Sidebar, SidebarLink } from "../../components/Sidebar";
import { isPendingDelete, usePendingDeletes } from "../../stores/pendingDeleteStore";
import { DEFAULT_TASKS_NAV_ORDER, mergeOrder, useSidebarStore } from "../../stores/sidebarStore";
import { areaDataAttribute } from "../life-areas/palette";
import { NewProjectModal } from "../projects/NewProjectModal";
import { sidebarCounts } from "./board";
import { next7Count } from "./next7";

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
 * The Tasks group: its sidebar beside the open view. Loading the next 7 days first rolls
 * unfinished tasks over to today and creates those days' recurring tasks, as the week board does.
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
  const counts = data
    ? {
        ...sidebarCounts(data.tasks, data.today),
        next7: next7Count(data.tasks, data.days, data.today),
      }
    : null;

  const tasksNavOrder = useSidebarStore((state) => state.tasksNavOrder);
  const setTasksNavOrder = useSidebarStore((state) => state.setTasksNavOrder);
  const tasksProjectOrder = useSidebarStore((state) => state.tasksProjectOrder);
  const setTasksProjectOrder = useSidebarStore((state) => state.setTasksProjectOrder);
  const collapsedProjects = useSidebarStore((state) => state.collapsedProjects);
  const toggleProjectCollapsed = useSidebarStore((state) => state.toggleProjectCollapsed);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const orderedViews = mergeOrder(tasksNavOrder, DEFAULT_TASKS_NAV_ORDER);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = orderedViews.indexOf(String(active.id));
    const to = orderedViews.indexOf(String(over.id));
    if (from !== -1 && to !== -1) setTasksNavOrder(arrayMove(orderedViews, from, to));
  };
  const projectIds = data ? data.projects.map((p) => p.id) : [];
  const orderedProjectIds = [
    ...tasksProjectOrder.filter((id) => projectIds.includes(id)),
    ...projectIds.filter((id) => !tasksProjectOrder.includes(id)),
  ];
  const orderedProjects = orderedProjectIds
    .map((id) => data?.projects.find((p) => p.id === id))
    .filter((p): p is ProjectRead => p !== undefined);
  const topProjects = orderedProjects.filter(
    (p) =>
      p.parent_project_id === null ||
      !orderedProjects.some((parent) => parent.id === p.parent_project_id),
  );
  const topProjectIds = topProjects.map((p) => p.id);
  const childrenOf = (parentId: number) =>
    orderedProjects.filter((p) => p.parent_project_id === parentId);
  const onProjectDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = topProjectIds.indexOf(Number(active.id));
    const to = topProjectIds.indexOf(Number(over.id));
    if (from === -1 || to === -1) return;
    const reorderedTop = arrayMove(topProjectIds, from, to);
    const childIds = orderedProjectIds.filter((id) => !topProjectIds.includes(id));
    setTasksProjectOrder([...reorderedTop, ...childIds]);
  };
  const views: Record<string, { to: string; icon: LucideIcon; label: string; count?: number }> = {
    "/tasks/inbox": { to: "/tasks/inbox", icon: Inbox, label: "Inbox", count: counts?.inbox },
    "/tasks/today": { to: "/tasks/today", icon: Sun, label: "Today", count: counts?.today },
    "/tasks/next-7-days": {
      to: "/tasks/next-7-days",
      icon: CalendarDays,
      label: "Next 7 days",
      count: counts?.next7,
    },
    "/tasks/routines": { to: "/tasks/routines", icon: Clock, label: "Routines" },
  };
  const openCountByProject = new Map<number, number>();
  if (data) {
    for (const task of data.tasks) {
      if (task.status === "todo" && task.project_id !== null) {
        openCountByProject.set(task.project_id, (openCountByProject.get(task.project_id) ?? 0) + 1);
      }
    }
  }

  return (
    <>
      <Sidebar label="Tasks">
        <nav aria-label="Task views" className="flex flex-col gap-(--sidebar-item-gap)">
          <SidebarLink to="/tasks/all">
            <span className="flex-1 pl-0.5 type-body font-semibold tracking-[0.04em] uppercase">
              All
            </span>
            <SidebarCount value={counts?.all} />
          </SidebarLink>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={orderedViews} strategy={verticalListSortingStrategy}>
              {orderedViews.map((id) => {
                const view = views[id];
                return (
                  <SortableViewLink
                    key={id}
                    to={view.to}
                    icon={view.icon}
                    label={view.label}
                    count={view.count}
                  />
                );
              })}
            </SortableContext>
          </DndContext>
        </nav>

        {data && (orderedProjects.length > 0 || data.lifeAreas.length > 0) ? (
          <>
            <div className="my-(--sidebar-divider-space) h-px shrink-0 bg-(--sidebar-divider)" />
            <div className="flex min-h-0 flex-1 flex-col gap-(--sidebar-item-gap) overflow-y-auto">
              <div className="flex h-7 shrink-0 items-center justify-between gap-1 pr-1">
                <SidebarLink to="/tasks/projects" end className="min-w-0 flex-1">
                  <span className="flex-1 pl-0.5 type-body font-semibold tracking-[0.04em] uppercase">
                    Projects
                  </span>
                </SidebarLink>
                {data.lifeAreas.length > 0 && (
                  <IconButton label="New project" onPress={() => setNewProjectOpen(true)}>
                    <Plus />
                  </IconButton>
                )}
              </div>
              {topProjects.length > 0 && (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={onProjectDragEnd}
                >
                  <SortableContext items={topProjectIds} strategy={verticalListSortingStrategy}>
                    {topProjects.map((project) => {
                      const area = data.lifeAreas.find((a) => a.id === project.life_area_id);
                      const children = childrenOf(project.id);
                      const isCollapsed = collapsedProjects.includes(project.id);
                      const projectCount =
                        (openCountByProject.get(project.id) ?? 0) +
                        children.reduce((sum, c) => sum + (openCountByProject.get(c.id) ?? 0), 0);
                      return (
                        <div key={project.id} className="flex flex-col gap-(--sidebar-item-gap)">
                          <SortableProjectLink
                            project={project}
                            color={area?.color}
                            count={projectCount}
                            hasChildren={children.length > 0}
                            collapsed={isCollapsed}
                            onToggleCollapse={() => toggleProjectCollapsed(project.id)}
                          />
                          {children.length > 0 && !isCollapsed && (
                            <div className="ml-4 flex flex-col gap-(--sidebar-item-gap)">
                              {children.map((child) => {
                                const childArea = data.lifeAreas.find(
                                  (a) => a.id === child.life_area_id,
                                );
                                return (
                                  <ProjectLink
                                    key={child.id}
                                    project={child}
                                    color={childArea?.color}
                                    count={openCountByProject.get(child.id) ?? 0}
                                  />
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </SortableContext>
                </DndContext>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1" />
        )}
        <div className="my-(--sidebar-divider-space) h-px shrink-0 bg-(--sidebar-divider)" />
        <nav aria-label="Finished tasks" className="mb-8 flex flex-col gap-(--sidebar-item-gap)">
          <ViewLink to="/tasks/completed" icon={SquareCheck} label="Completed" />
          <ViewLink to="/tasks/cancelled" icon={SquareX} label="Cancelled" />
        </nav>
      </Sidebar>

      <main className="flex min-w-0 flex-1 flex-col">
        <Outlet context={{ data, error } satisfies TasksContext} />
      </main>

      {newProjectOpen && data && (
        <NewProjectModal lifeAreas={data.lifeAreas} onClose={() => setNewProjectOpen(false)} />
      )}
    </>
  );
}

function SortableViewLink(props: { to: string; icon: LucideIcon; label: string; count?: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.to,
  });
  const { role: _role, tabIndex: _tabIndex, ...handle } = attributes;
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "z-10 opacity-70" : undefined}
      {...handle}
      {...listeners}
    >
      <ViewLink {...props} />
    </div>
  );
}

function SortableProjectLink({
  project,
  color,
  count,
  hasChildren,
  collapsed,
  onToggleCollapse,
}: {
  project: ProjectRead;
  color: string | null | undefined;
  count: number;
  hasChildren: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: project.id,
  });
  const { role: _role, tabIndex: _tabIndex, ...handle } = attributes;
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "z-10 opacity-70" : undefined}
      {...handle}
      {...listeners}
    >
      <ProjectLink
        project={project}
        color={color}
        count={count}
        hasChildren={hasChildren}
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
      />
    </div>
  );
}

function ProjectLink({
  project,
  color,
  count,
  hasChildren = false,
  collapsed = false,
  onToggleCollapse,
}: {
  project: ProjectRead;
  color: string | null | undefined;
  count: number;
  hasChildren?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  return (
    <SidebarLink to={`/tasks/projects/${project.id}`} className="group/project">
      <span
        data-area={areaDataAttribute(color)}
        className="grid size-4 shrink-0 place-items-center text-(--area-solid)"
      >
        <Folder aria-hidden className="size-[15px]" strokeWidth={2} />
      </span>
      <span className="flex-1 truncate">{project.title}</span>
      {hasChildren && onToggleCollapse ? (
        <>
          {!collapsed && (
            <span className="group-hover/project:hidden">
              <SidebarCount value={count} />
            </span>
          )}
          <button
            type="button"
            aria-label={collapsed ? `Expand ${project.title}` : `Collapse ${project.title}`}
            aria-expanded={!collapsed}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleCollapse();
            }}
            className={`${collapsed ? "grid" : "hidden group-hover/project:grid"} -mr-1 size-5 shrink-0 place-items-center rounded-(--radius-4) text-(--text-tertiary) hover:bg-(--bg-pressed) hover:text-(--text-primary)`}
          >
            {collapsed ? (
              <ChevronRight aria-hidden className="size-3.5" strokeWidth={2} />
            ) : (
              <ChevronDown aria-hidden className="size-3.5" strokeWidth={2} />
            )}
          </button>
        </>
      ) : (
        <SidebarCount value={count} />
      )}
    </SidebarLink>
  );
}

function ViewLink({
  to,
  icon: Icon,
  label,
  count,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  count?: number;
}) {
  return (
    <SidebarLink to={to}>
      <RowIcon icon={Icon} />
      <span className="flex-1 truncate">{label}</span>
      <SidebarCount value={count} />
    </SidebarLink>
  );
}

function RowIcon({ icon: Icon }: { icon: LucideIcon }): ReactNode {
  return (
    <span className="grid size-4 shrink-0 place-items-center text-(--text-tertiary)">
      <Icon aria-hidden className="size-[15px]" strokeWidth={2} />
    </span>
  );
}

function SidebarCount({ value }: { value?: number }) {
  if (value === undefined) return null;
  return <span className="type-meta text-(--text-tertiary) tabular-nums">{value}</span>;
}
