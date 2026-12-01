import { Button, Dropdown, Label } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  FolderKanban,
  House,
  Inbox,
  Layers,
  ListChecks,
  ListTodo,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";
import { APP_NAME } from "../brand";
import {
  getDaysOptions,
  listLifeAreasOptions,
  listLifeAreasQueryKey,
  listProjectsOptions,
  listProjectsQueryKey,
  listTasksOptions,
  reorderLifeAreasMutation,
  reorderProjectsMutation,
} from "../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectRead } from "../client/types.gen";
import { LifeAreaFormModal } from "../features/life-areas/LifeAreaFormModal";
import { areaDataAttribute, nextFreePalette } from "../features/life-areas/palette";
import { NewProjectModal } from "../features/projects/NewProjectModal";
import { projectPath } from "../features/projects/paths";
import { isOpenProject } from "../features/projects/status";
import { sidebarCounts } from "../features/tasks/board";
import { next7Count } from "../features/tasks/next7";
import { compareIds } from "../ids";
import { useCommands } from "../stores/commandStore";
import { useModules } from "../stores/modulesStore";
import { useNewEvent } from "../stores/newEventStore";
import { useNewTask } from "../stores/newTaskStore";
import { isPendingDelete, usePendingDeletes } from "../stores/pendingDeleteStore";
import { useSidebarStore } from "../stores/sidebarStore";
import { IconButton } from "./IconButton";
import { ProfileMenu } from "./ProfileMenu";
import { Scroll } from "./Scroll";
import { SIDEBAR_ROW, Sidebar, SidebarLink } from "./Sidebar";
import { SidebarRoutines } from "./SidebarRoutines";
import { type DragHandleProps, SortableSidebarList } from "./SortableSidebarList";

const NAV_ICON = "size-4 shrink-0 text-(--text-secondary)";

/**
 * Option A — the unified single sidebar: Home, Inbox, Today, Calendar, Tasks, the Areas &
 * Projects tree, the optional modules that are on, and Archive, Trash and Settings at the foot.
 * One + New button captures anything.
 */
export function UnifiedSidebar({ drawer = false }: { drawer?: boolean }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const openNewTask = useNewTask((state) => state.open);
  const openNewEvent = useNewEvent((state) => state.open);
  const showCommand = useCommands((state) => state.show);
  const modules = useModules((state) => state.enabled);
  const collapsedAreas = useSidebarStore((state) => state.collapsedAreas);
  const toggleAreaCollapsed = useSidebarStore((state) => state.toggleAreaCollapsed);

  const [newAreaOpen, setNewAreaOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const routinesFolded = useSidebarStore((state) => state.routinesFolded);
  const setRoutinesFolded = useSidebarStore((state) => state.setRoutinesFolded);

  const days = useQuery(getDaysOptions());
  const tasks = useQuery({
    ...listTasksOptions({ query: { include_cancelled: true } }),
    enabled: days.isSuccess,
  });
  const lifeAreas = useQuery(listLifeAreasOptions());
  const projects = useQuery(listProjectsOptions());
  const pending = usePendingDeletes((state) => state.pending);
  const queryClient = useQueryClient();
  const reorderAreas = useMutation(reorderLifeAreasMutation());
  const reorderProjects = useMutation(reorderProjectsMutation());

  const activeAreas = Array.isArray(lifeAreas.data) ? lifeAreas.data : [];

  const rawTasks = Array.isArray(tasks.data) ? tasks.data : [];
  const visibleTasks = rawTasks.filter((task) => !isPendingDelete(pending, "task", task.id));
  const counts =
    days.data && Array.isArray(days.data.days) && Array.isArray(tasks.data)
      ? {
          ...sidebarCounts(visibleTasks, days.data.today),
          next7: next7Count(visibleTasks, days.data.days, days.data.today),
        }
      : null;

  const rawProjects = Array.isArray(projects.data) ? projects.data : [];
  const activeProjects = rawProjects
    .filter((p) => isOpenProject(p))
    .sort((a, b) => a.sort_order - b.sort_order || compareIds(a.id, b.id));
  const isTop = (p: ProjectRead) =>
    p.parent_project_id === null ||
    !activeProjects.some((parent) => parent.id === p.parent_project_id);
  const projectsOf = (areaId: string) =>
    activeProjects.filter((p) => p.life_area_id === areaId && isTop(p));
  const childrenOf = (parentId: string) =>
    activeProjects.filter((p) => p.parent_project_id === parentId);

  const openCountByProject = new Map<string, number>();
  for (const task of visibleTasks) {
    if (task.status === "todo" && task.project_id !== null) {
      openCountByProject.set(task.project_id, (openCountByProject.get(task.project_id) ?? 0) + 1);
    }
  }

  const onReorderAreas = (order: string[]) => {
    const byId = new Map(activeAreas.map((area) => [area.id, area]));
    const key = listLifeAreasQueryKey();
    queryClient.setQueryData<LifeAreaRead[]>(
      key,
      order.flatMap((id) => byId.get(id) ?? []),
    );
    reorderAreas.mutate(
      { body: { life_area_ids: order } },
      { onError: () => queryClient.invalidateQueries({ queryKey: key }) },
    );
  };

  // Projects listed first take the first places; the rest keep their order after them.
  const onReorderProjects = (order: string[]) => {
    const rest = activeProjects.filter((p) => !order.includes(p.id)).map((p) => p.id);
    const all = [...order, ...rest];
    const rank = new Map(all.map((id, index) => [id, index]));
    const key = listProjectsQueryKey();
    queryClient.setQueryData<ProjectRead[]>(key, (current) =>
      current?.map((project) => {
        const next = rank.get(project.id);
        return next !== undefined ? { ...project, sort_order: next } : project;
      }),
    );
    reorderProjects.mutate(
      { body: { project_ids: all } },
      { onError: () => queryClient.invalidateQueries({ queryKey: key }) },
    );
  };

  // Tasks' own views show under it while one of them is open.
  const inTasks =
    pathname.startsWith("/tasks") &&
    !pathname.startsWith("/tasks/inbox") &&
    !pathname.startsWith("/tasks/today");
  const anyModule = modules.routines || modules.blocks;

  return (
    <>
      <Sidebar label="Main" drawer={drawer}>
        {/* Brand + quick actions */}
        <div className="mb-3 flex items-center gap-1.5 px-1">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div
              aria-hidden
              className="grid size-6 shrink-0 place-items-center rounded-md bg-brand-700 text-[11px] font-semibold text-white"
            >
              E
            </div>
            <span className="truncate type-body font-semibold text-(--text-primary)">
              {APP_NAME}
            </span>
          </div>
          <IconButton label="Search (Ctrl K)" onPress={() => showCommand("palette")}>
            <Search />
          </IconButton>
        </div>
        <NewMenu
          onAction={(key) => {
            if (key === "task") openNewTask();
            if (key === "event") openNewEvent();
            if (key === "project") setNewProjectOpen(true);
            if (key === "area") setNewAreaOpen(true);
          }}
        />

        {/* Primary views */}
        <nav aria-label="Primary" className="mt-3 flex flex-col gap-0.5">
          <SidebarLink to="/home">
            <House className={NAV_ICON} strokeWidth={1.75} />
            <span className="truncate">Home</span>
          </SidebarLink>
          <SidebarLink to="/tasks/inbox">
            <Inbox className={NAV_ICON} strokeWidth={1.75} />
            <span className="min-w-0 flex-1 truncate">Inbox</span>
            <Count value={counts?.inbox} />
          </SidebarLink>
          <SidebarLink to="/tasks/today">
            <Sun className={NAV_ICON} strokeWidth={1.75} />
            <span className="min-w-0 flex-1 truncate">Today</span>
            <Count value={counts?.today} />
          </SidebarLink>
          <SidebarLink to="/calendar">
            <CalendarDays className={NAV_ICON} strokeWidth={1.75} />
            <span className="truncate">Calendar</span>
          </SidebarLink>
          <SidebarLink to="/tasks/all" active={inTasks}>
            <ListTodo className={NAV_ICON} strokeWidth={1.75} />
            <span className="truncate">Tasks</span>
          </SidebarLink>
          {inTasks && (
            <div className="ml-4 flex flex-col gap-0.5 border-l border-(--border-default)/70 pl-1.5">
              <SidebarLink to="/tasks/all">
                <span className="truncate">All tasks</span>
              </SidebarLink>
              <SidebarLink to="/tasks/next-7-days">
                <span className="min-w-0 flex-1 truncate">Next 7 days</span>
                <Count value={counts?.next7} />
              </SidebarLink>
              {modules.routines && (
                <SidebarLink to="/tasks/routines">
                  <span className="truncate">Routine steps</span>
                </SidebarLink>
              )}
              <SidebarLink to="/tasks/completed">
                <span className="truncate">Completed</span>
              </SidebarLink>
            </div>
          )}
        </nav>

        <div className="my-3 border-t border-(--border-default)/70" />

        {/* Scrollable workspace sections */}
        <Scroll className="-mx-(--sidebar-gutter-x) flex-1 px-(--sidebar-gutter-x)">
          <SectionHeading label="Areas & Projects" to="/areas" />
          <nav aria-label="Areas & Projects" className="mb-3 flex flex-col gap-0.5">
            {lifeAreas.isError ? (
              <div className="flex items-center justify-between px-2 py-1 type-meta text-(--text-tertiary)">
                <span>Couldn't load areas.</span>
                <button
                  type="button"
                  onClick={() => lifeAreas.refetch()}
                  className="text-(--text-secondary) underline hover:text-(--text-primary)"
                >
                  Retry
                </button>
              </div>
            ) : !lifeAreas.isPending && activeAreas.length === 0 ? (
              <p className="px-2 py-1 type-meta text-(--text-tertiary)">
                No life areas yet. Use + New to add one.
              </p>
            ) : (
              <SortableSidebarList
                items={activeAreas}
                dropSpotTestId="area-drop-spot"
                onReorder={onReorderAreas}
                renderOverlay={(area) => <AreaLabel area={area} />}
                renderItem={(area, handle) => (
                  <AreaTreeRow
                    area={area}
                    handle={handle}
                    projects={projectsOf(area.id)}
                    childrenOf={childrenOf}
                    collapsed={collapsedAreas.includes(area.id)}
                    onToggle={() => toggleAreaCollapsed(area.id)}
                    onReorderProjects={onReorderProjects}
                    openCountByProject={openCountByProject}
                  />
                )}
              />
            )}
            {/* Standalone projects: no life area, listed after the areas. */}
            {activeProjects
              .filter((p) => p.life_area_id === null && isTop(p))
              .map((project) => (
                <div key={project.id}>
                  <ProjectLink
                    project={project}
                    count={openCountByProject.get(project.id) ?? 0}
                    icon
                  />
                  {childrenOf(project.id).length > 0 && (
                    <div className="ml-3 flex flex-col gap-0.5 border-l border-(--border-default)/70 pl-1.5">
                      {childrenOf(project.id).map((child) => (
                        <ProjectLink
                          key={child.id}
                          project={child}
                          count={openCountByProject.get(child.id) ?? 0}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            <SidebarLink to="/areas/projects">
              <FolderKanban className={NAV_ICON} strokeWidth={1.75} />
              <span className="truncate">All projects</span>
            </SidebarLink>
          </nav>

          {anyModule && (
            <>
              <div className="mb-1 px-2 type-meta font-semibold tracking-[0.04em] text-(--text-tertiary) uppercase">
                Modules
              </div>
              <section aria-label="Modules" className="mb-3 flex flex-col gap-0.5">
                {modules.routines && (
                  <>
                    <div className="flex items-center">
                      <SidebarLink to="/areas/routines" end className="min-w-0 flex-1">
                        <Clock className={NAV_ICON} strokeWidth={1.75} />
                        <span className="truncate">Routines</span>
                      </SidebarLink>
                      <FoldButton
                        title="Routines"
                        collapsed={routinesFolded}
                        onToggle={() => setRoutinesFolded(!routinesFolded)}
                      />
                    </div>
                    {!routinesFolded && <SidebarRoutines />}
                  </>
                )}
                {modules.blocks && (
                  <SidebarLink to="/areas/blocks">
                    <Layers className={NAV_ICON} strokeWidth={1.75} />
                    <span className="truncate">Blocks</span>
                  </SidebarLink>
                )}
              </section>
            </>
          )}
        </Scroll>

        {/* Footer */}
        <div className="mt-2 flex flex-col gap-0.5 border-t border-(--border-default)/70 pt-2 pr-9">
          <SidebarLink to="/areas/archived">
            <Archive className={NAV_ICON} strokeWidth={1.75} />
            <span className="truncate">Archive</span>
          </SidebarLink>
          <SidebarLink to="/trash">
            <Trash2 className={NAV_ICON} strokeWidth={1.75} />
            <span className="truncate">Trash</span>
          </SidebarLink>
          <SidebarLink to="/settings">
            <Settings className={NAV_ICON} strokeWidth={1.75} />
            <span className="truncate">Settings</span>
          </SidebarLink>
          <ProfileMenu />
        </div>
      </Sidebar>

      {newAreaOpen && (
        <LifeAreaFormModal
          lifeAreas={activeAreas}
          onClose={() => setNewAreaOpen(false)}
          defaultColor={nextFreePalette(activeAreas)}
          onSaved={(area) => {
            setNewAreaOpen(false);
            navigate(`/areas/${area.id}`);
          }}
        />
      )}
      {newProjectOpen && (
        <NewProjectModal
          lifeAreas={activeAreas}
          onClose={() => setNewProjectOpen(false)}
          onCreated={(project) => {
            setNewProjectOpen(false);
            navigate(projectPath(project.id));
          }}
        />
      )}
    </>
  );
}

function Count({ value }: { value: number | undefined }) {
  if (!value) return null;
  return <span className="type-meta tabular-nums text-(--text-tertiary)">{value}</span>;
}

const MENU_ICON = "size-4 shrink-0 text-(--text-tertiary)";

/** The one capture button: Task, Event, Project or Life area. */
function NewMenu({ onAction }: { onAction: (key: string) => void }) {
  return (
    <Dropdown>
      <Button aria-label="New" className="w-full justify-start gap-1.5 bg-brand-700 text-white">
        <Plus aria-hidden />
        New
      </Button>
      <Dropdown.Popover placement="bottom start" className="min-w-[200px]">
        <Dropdown.Menu aria-label="Create" onAction={(key) => onAction(String(key))}>
          <NewItem id="task" label="Task" icon={<ListChecks aria-hidden className={MENU_ICON} />} />
          <NewItem
            id="event"
            label="Event"
            icon={<CalendarDays aria-hidden className={MENU_ICON} />}
          />
          <NewItem
            id="project"
            label="Project"
            icon={<Folder aria-hidden className={MENU_ICON} />}
          />
          <NewItem
            id="area"
            label="Life area"
            icon={<span aria-hidden className="mx-1 size-2 rounded-full bg-(--text-tertiary)" />}
          />
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

function NewItem({ id, label, icon }: { id: string; label: string; icon: ReactNode }) {
  return (
    <Dropdown.Item id={id} textValue={label}>
      {icon}
      <Label>{label}</Label>
    </Dropdown.Item>
  );
}

function SectionHeading({ label, to }: { label: string; to: string }) {
  return (
    <div className="mb-0.5 flex h-7 items-center rounded-(--radius-6) has-[a:hover]:bg-(--bg-hover)">
      <NavLink
        to={to}
        end
        className="flex h-full flex-1 items-center pl-2 type-meta font-semibold tracking-[0.04em] text-(--text-tertiary) uppercase outline-none hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
      >
        {label}
      </NavLink>
    </div>
  );
}

function FoldButton({
  title,
  collapsed,
  onToggle,
}: {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
      aria-expanded={!collapsed}
      onClick={onToggle}
      className="grid size-6 shrink-0 place-items-center rounded-(--radius-6) text-(--text-tertiary) hover:bg-(--bg-hover) hover:text-(--text-primary)"
    >
      {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
    </button>
  );
}

/** A life area with its projects (and their sub-projects) folded under it. */
function AreaLabel({ area }: { area: LifeAreaRead }) {
  return (
    <div
      data-area={areaDataAttribute(area.color)}
      className={`${SIDEBAR_ROW} text-(--sidebar-item-text)`}
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-(--area-solid)" />
      <span className="truncate">{area.title}</span>
    </div>
  );
}

function AreaTreeRow({
  area,
  handle,
  projects,
  childrenOf,
  collapsed,
  onToggle,
  onReorderProjects,
  openCountByProject,
}: {
  area: LifeAreaRead;
  handle: DragHandleProps;
  projects: ProjectRead[];
  childrenOf: (parentId: string) => ProjectRead[];
  collapsed: boolean;
  onToggle: () => void;
  onReorderProjects: (order: string[]) => void;
  openCountByProject: Map<string, number>;
}) {
  const collapsedProjects = useSidebarStore((state) => state.collapsedProjects);
  const toggleProjectCollapsed = useSidebarStore((state) => state.toggleProjectCollapsed);
  return (
    <div data-area={areaDataAttribute(area.color)}>
      <div className="flex items-center" {...handle}>
        <SidebarLink
          to={`/areas/${area.id}`}
          item={{ kind: "area", id: area.id }}
          className="min-w-0 flex-1"
        >
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-(--area-solid)" />
          <span className="truncate">{area.title}</span>
        </SidebarLink>
        {projects.length > 0 && (
          <FoldButton title={area.title} collapsed={collapsed} onToggle={onToggle} />
        )}
      </div>
      {projects.length > 0 && !collapsed && (
        <div className="ml-3 flex flex-col gap-0.5 border-l border-(--border-default)/70 pl-1.5">
          <SortableSidebarList
            items={projects}
            dropSpotTestId="project-drop-spot"
            onReorder={onReorderProjects}
            renderOverlay={(project) => (
              <div className={`${SIDEBAR_ROW} text-(--sidebar-item-text)`}>
                <span className="truncate">{project.title}</span>
              </div>
            )}
            renderItem={(project, projectHandle) => {
              const subProjects = childrenOf(project.id);
              const folded = collapsedProjects.includes(project.id);
              return (
                <>
                  <div className="flex items-center" {...projectHandle}>
                    <ProjectLink
                      project={project}
                      count={openCountByProject.get(project.id) ?? 0}
                      icon
                    />
                    {subProjects.length > 0 && (
                      <FoldButton
                        title={project.title}
                        collapsed={folded}
                        onToggle={() => toggleProjectCollapsed(project.id)}
                      />
                    )}
                  </div>
                  {subProjects.length > 0 && !folded && (
                    <div className="ml-3 flex flex-col gap-0.5 border-l border-(--border-default)/70 pl-1.5">
                      {subProjects.map((child) => (
                        <ProjectLink
                          key={child.id}
                          project={child}
                          count={openCountByProject.get(child.id) ?? 0}
                        />
                      ))}
                    </div>
                  )}
                </>
              );
            }}
          />
        </div>
      )}
    </div>
  );
}

function ProjectLink({
  project,
  count,
  icon = false,
}: {
  project: ProjectRead;
  count: number;
  icon?: boolean;
}) {
  return (
    <SidebarLink
      to={projectPath(project.id)}
      item={{ kind: "project", id: project.id }}
      className="min-w-0 flex-1"
    >
      {icon && (
        <Folder aria-hidden className="size-3.5 shrink-0 text-(--area-solid)" strokeWidth={2} />
      )}
      <span className="min-w-0 flex-1 truncate">{project.title}</span>
      {count > 0 && <span className="type-meta tabular-nums text-(--text-tertiary)">{count}</span>}
    </SidebarLink>
  );
}
