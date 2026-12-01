import { Button, Dropdown, Label, Separator } from "@heroui/react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  ChartLine,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Ellipsis,
  Folder,
  ListChecks,
  Pause,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Rows3,
  Trash2,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  getProjectPageOptions,
  holdProjectMutation,
  listProjectsOptions,
  reopenProjectMutation,
  updateProjectMutation,
} from "../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectPageRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { Badge } from "../../components/Badge";
import { PeriodSwitch } from "../../components/PeriodSwitch";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SectionCard } from "../../components/SectionCard";
import { SegmentSwitch } from "../../components/SegmentSwitch";
import { useChangeToast } from "../../stores/changeToastStore";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { useNewEvent } from "../../stores/newEventStore";
import { useNewTask } from "../../stores/newTaskStore";
import { usePendingDeletes } from "../../stores/pendingDeleteStore";
import { usePeriodStore } from "../../stores/periodStore";
import { useTaskBoard } from "../../stores/taskBoardStore";
import { withoutPending } from "../life-areas/AreaPage";
import { NewMetricModal } from "../life-areas/area/NewMetricModal";
import { RoutinesCard } from "../life-areas/area/ProjectsAndRoutines";
import { AgendaCard, TasksCard } from "../life-areas/area/TasksAndAgenda";
import { TimelineCard } from "../life-areas/area/TimelineCard";
import { daysBetween, outcomeTone, plural, shortDate } from "../life-areas/overview/format";
import { MetricTile } from "../life-areas/overview/OutcomesCard";
import { areaDataAttribute } from "../life-areas/palette";
import { FilterMenu } from "../tasks/FilterMenu";
import { DeleteProjectDialog } from "./DeleteProjectDialog";
import { NewProjectModal } from "./NewProjectModal";
import { NewSectionModal } from "./NewSectionModal";
import { ProjectBoard } from "./ProjectBoard";
import { type ProjectChange, ProjectChangeDialog } from "./ProjectChangeDialog";
import { ProjectTaskList, ProjectTaskTable } from "./ProjectTaskList";
import { projectPath } from "./paths";
import { rollupProgress } from "./rollup";
import { isOpenProject, PROJECT_STATUS } from "./status";

// The Timeline brings its own date math and drag code; it loads when first chosen.
const ProjectTimelineView = lazy(() =>
  import("./ProjectTimelineView").then((module) => ({ default: module.ProjectTimelineView })),
);

/** One project's page over the selected period: the area page's cards for its own items. */
export function ProjectPage() {
  const projectId = useParams().projectId ?? "";
  const navigate = useNavigate();
  const openPanel = useDetailPanel((state) => state.open);
  const openNewTask = useNewTask((state) => state.open);
  const openNewEvent = useNewEvent((state) => state.open);
  const { period, date } = usePeriodStore();
  const [adding, setAdding] = useState<"metric" | "section" | "subproject" | null>(null);
  const [change, setChange] = useState<ProjectChange | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // Overview or Board, in the URL so links and Back keep it.
  const [params, setParams] = useSearchParams();
  const view = pageView(params.get("view"));
  const group = useTaskBoard((state) => state.projectGroup);
  const setGroup = useTaskBoard((state) => state.setProjectGroup);

  const page = useQuery({
    ...getProjectPageOptions({ path: { project_id: projectId }, query: { period, date } }),
    placeholderData: keepPreviousData,
  });
  const projects = useQuery(listProjectsOptions());
  const showToast = useChangeToast((state) => state.show);
  const reopen = useMutation({
    ...reopenProjectMutation(),
    onSuccess: (change) => showToast(`Reopened “${change.project.title}”`, change.batch_id),
  });
  const hold = useMutation({
    ...holdProjectMutation(),
    onSuccess: (change) => showToast(`Put “${change.project.title}” on hold`, change.batch_id),
  });
  const updateProject = useMutation(updateProjectMutation());
  const pending = usePendingDeletes((state) => state.pending);
  const shown = useMemo(
    () => page.data && withoutPending(page.data, pending),
    [page.data, pending],
  );

  if (page.isPending) return null;
  if (page.isError && !page.data) {
    return (
      <div className="p-(--page-gutter)">
        <QueryError error={page.error} onRetry={page.refetch} />
      </div>
    );
  }
  if (!shown) return null;

  const { project } = shown;
  // A standalone project has no life area.
  const area = shown.life_area;
  // The cards show the page in an area's shape; a standalone project's says "No area".
  const cardsPage = { ...shown, life_area: area ?? noArea(project) };
  const parent =
    project.parent_project_id === null
      ? undefined
      : projects.data?.find((p) => p.id === project.parent_project_id);
  const isOpen = isOpenProject(project);
  const canAdd = isOpen && (area === null || area.archived_at === null);
  const path = { path: { project_id: project.id } };
  const owner = { lifeAreaId: area?.id ?? null, projectId: project.id };
  const addTask = () => openNewTask(owner, shown.today);

  return (
    <div
      data-area={areaDataAttribute(area?.color ?? null)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <header className="flex shrink-0 items-start gap-4 px-(--page-gutter) pt-(--page-gutter)">
        <div className="min-w-0">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 type-meta text-(--text-tertiary)"
          >
            {area ? (
              <Link
                to={`/areas/${area.id}`}
                className="flex min-w-0 items-center gap-1.5 rounded-[4px] hover:text-(--text-primary) hover:underline"
              >
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-(--area-solid)" />
                <span className="truncate">{area.title}</span>
              </Link>
            ) : (
              <Link
                to="/areas/projects"
                className="rounded-[4px] hover:text-(--text-primary) hover:underline"
              >
                Projects
              </Link>
            )}
            {parent && (
              <>
                <ChevronRight aria-hidden className="size-3.5 shrink-0" />
                <Link
                  to={projectPath(parent.id)}
                  className="truncate rounded-[4px] hover:text-(--text-primary) hover:underline"
                >
                  {parent.title}
                </Link>
              </>
            )}
          </nav>
          <div className="flex h-(--page-header-height) items-center gap-2.5">
            <Folder
              aria-hidden
              className="size-[18px] shrink-0 text-(--area-solid)"
              strokeWidth={2}
            />
            <h1 className="truncate type-page-title text-(--page-title)">{project.title}</h1>
            <Badge className="shrink-0">{PROJECT_STATUS[project.status]}</Badge>
            <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-(--border-default)" />
            <SegmentSwitch
              label="Page view"
              value={view}
              options={PAGE_VIEWS.map((key) => ({ key, label: VIEW_LABELS[key] }))}
              onChange={(next) =>
                setParams(next === "overview" ? {} : { view: next }, { replace: true })
              }
            />
            {view === "board" && (
              <>
                <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-(--border-default)" />
                <SegmentSwitch
                  label="Group by"
                  value={group}
                  options={[
                    { key: "priority", label: "Priority" },
                    { key: "section", label: "Section" },
                    { key: "next7", label: "Next 7 days" },
                  ]}
                  onChange={setGroup}
                />
              </>
            )}
          </div>
          <HeaderFacts page={shown} />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {view === "board" ? (
            <FilterMenu
              view="project"
              layout={group === "next7" ? "days" : group}
              lifeAreas={[]}
              sections={project.sections}
            />
          ) : (
            view === "overview" && <PeriodSwitch />
          )}
          <ProjectMenu
            project={project}
            hasMetrics={shown.metrics.length > 0}
            onAction={(key) => {
              if (key === "edit") openPanel({ kind: "project", id: project.id });
              if (key === "toggle-metrics") {
                updateProject.mutate({
                  path: { project_id: project.id },
                  body: { metrics_enabled: !project.metrics_enabled },
                });
              }
              if (key === "complete" || key === "cancel") setChange(key);
              if (key === "reopen") reopen.mutate(path);
              if (key === "hold") hold.mutate(path);
              if (key === "delete") setIsDeleting(true);
            }}
          />
          {canAdd && (
            <AddMenu
              canAddSubproject={project.parent_project_id === null}
              onAction={(key) => {
                if (key === "task") addTask();
                if (key === "event") openNewEvent(owner, shown.today);
                if (key === "metric" || key === "section" || key === "subproject") setAdding(key);
              }}
            />
          )}
        </div>
      </header>
      {view === "board" ? (
        <ProjectBoard project={project} area={area} today={shown.today} canAdd={canAdd} />
      ) : view === "list" ? (
        <ProjectTaskList project={project} area={area} today={shown.today} />
      ) : view === "table" ? (
        <ProjectTaskTable project={project} area={area} today={shown.today} />
      ) : view === "timeline" ? (
        <Suspense fallback={null}>
          <ProjectTimelineView project={project} today={shown.today} />
        </Suspense>
      ) : (
        <Scroll
          direction="both"
          className="flex min-h-0 flex-1 flex-col gap-4 px-(--page-gutter) pt-4 pb-(--page-gutter)"
        >
          {(reopen.error ?? hold.error) && <QueryError error={reopen.error ?? hold.error} />}
          {page.isError && <QueryError error={page.error} onRetry={page.refetch} />}
          <ProjectCards
            page={cardsPage}
            onAddMetric={
              canAdd && project.metrics_enabled && project.parent_project_id === null
                ? () => setAdding("metric")
                : undefined
            }
            onAddSubproject={
              canAdd && project.parent_project_id === null
                ? () => setAdding("subproject")
                : undefined
            }
            onAddEvent={canAdd ? () => openNewEvent(owner, shown.today) : undefined}
            onAddTask={canAdd ? addTask : undefined}
          />
        </Scroll>
      )}
      {adding === "metric" && (
        <NewMetricModal lifeArea={area} project={project} onClose={() => setAdding(null)} />
      )}
      {adding === "subproject" && (
        <NewProjectModal
          lifeAreas={area ? [area] : []}
          lifeAreaId={area?.id}
          parentProjectId={project.id}
          onClose={() => setAdding(null)}
        />
      )}
      {adding === "section" && (
        <NewSectionModal project={project} onClose={() => setAdding(null)} />
      )}
      {change && (
        <ProjectChangeDialog project={project} change={change} onClose={() => setChange(null)} />
      )}
      {isDeleting && (
        <DeleteProjectDialog
          project={project}
          onClose={() => setIsDeleting(false)}
          onDeleted={() =>
            navigate(area ? `/areas/${area.id}` : "/areas/projects", { replace: true })
          }
        />
      )}
    </div>
  );
}

const PAGE_VIEWS = ["overview", "list", "board", "table", "timeline"] as const;
type PageView = (typeof PAGE_VIEWS)[number];
const VIEW_LABELS: Record<PageView, string> = {
  overview: "Overview",
  list: "List",
  board: "Board",
  table: "Table",
  timeline: "Timeline",
};

/** The view in the URL's `?view=`; Overview when it is missing or unknown. */
export function pageView(value: string | null): PageView {
  return PAGE_VIEWS.find((key) => key === value) ?? "overview";
}

/** What the cards show as a standalone project's life area. */
function noArea(project: ProjectRead): LifeAreaRead {
  return {
    id: "",
    title: "No area",
    vision: null,
    notes: null,
    color: null,
    sort_order: 0,
    archived_at: null,
    created_at: project.created_at,
    updated_at: project.updated_at,
  } as LifeAreaRead;
}
const PACE = { on_pace: "on pace", ahead: "ahead of pace", behind: "behind pace" } as const;

/** The line under the name: area tag, status, dates, and progress against pace. */
function HeaderFacts({ page }: { page: ProjectPageRead }) {
  const { project } = page;
  const start = project.start_date ?? project.created_at.slice(0, 10);
  const includeSubprojects = useTaskBoard((state) => state.includeSubprojects);
  const setIncludeSubprojects = useTaskBoard((state) => state.setIncludeSubprojects);
  const hasSubprojects = (page.sub_projects ?? []).length > 0;
  const { done, total } = rollupProgress(page, includeSubprojects);
  const share = total ? Math.round((done / total) * 100) : 0;
  const isActive = isOpenProject(project);

  let dates: string;
  if (!project.due_date) {
    dates = `${start > page.today ? "Starts" : "Started"} ${shortDate(start)} · no due date`;
  } else {
    const left = daysBetween(page.today, project.due_date);
    const when = !isActive
      ? ""
      : left < 0
        ? ` · ${plural(-left, "day")} late`
        : left === 0
          ? " · due today"
          : ` · ${plural(left, "day")} left`;
    dates = `${shortDate(start)} – ${shortDate(project.due_date)}${when}`;
  }
  const finished =
    project.status === "done" && project.completed_at
      ? ` · Done ${shortDate(project.completed_at.slice(0, 10))}`
      : project.status === "cancelled" && project.cancelled_at
        ? ` · Cancelled ${shortDate(project.cancelled_at.slice(0, 10))}`
        : "";

  return (
    <div className="flex flex-wrap items-center gap-2 pl-7 type-meta text-(--text-tertiary)">
      <span className="whitespace-nowrap">
        {dates}
        {finished}
      </span>
      {total > 0 && (
        // The bar and its numbers wrap together.
        <span className="flex items-center gap-2 whitespace-nowrap">
          <span aria-hidden className="mx-1 h-4 w-px bg-(--border-default)" />
          <span
            role="img"
            aria-label={`${share}% done${
              isActive && page.pace !== null && page.pace !== undefined
                ? `, ${Math.round(page.pace * 100)}% of the time passed`
                : ""
            }`}
            className="relative h-1.5 w-[120px] rounded-full bg-(--area-tint-active)"
          >
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-(--area-solid)"
              style={{ width: `${share}%` }}
            />
            {isActive && page.pace !== null && page.pace !== undefined && (
              <span
                aria-hidden
                className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-(--text-primary)"
                style={{ left: `${page.pace * 100}%` }}
              />
            )}
          </span>
          <span>
            {share}% · {done} of {plural(total, "task")}
            {isActive && page.pace_status ? ` · ${PACE[page.pace_status]}` : ""}
          </span>
        </span>
      )}
      {hasSubprojects && (
        <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
          <input
            type="checkbox"
            checked={includeSubprojects}
            onChange={(event) => setIncludeSubprojects(event.target.checked)}
            className="size-3.5 accent-(--color-brand-700)"
          />
          Include sub-projects
        </label>
      )}
    </div>
  );
}

/** Metrics, then the timeline, the project's routine steps and the task lists, with the
 * agenda on the right. The Routines card shows only while the project owns steps. */
function ProjectCards({
  page,
  onAddMetric,
  onAddSubproject,
  onAddEvent,
  onAddTask,
}: {
  page: ProjectPageRead & { life_area: LifeAreaRead };
  onAddMetric?: () => void;
  onAddSubproject?: () => void;
  onAddEvent?: () => void;
  onAddTask?: () => void;
}) {
  const sections = new Map(page.project.sections.map((section) => [section.id, section.title]));
  const place = (task: TaskRead) =>
    task.section_id === null ? undefined : sections.get(task.section_id);
  const behind = page.metrics.filter((m) => outcomeTone(m.status) === "bad").length;
  const subProjects = page.sub_projects ?? [];
  const hasSteps = page.routines.some((group) => group.steps.length > 0);
  const nothingTimed =
    page.events.length + (page.project.metrics_enabled ? page.metrics.length : 0) === 0;
  const hasTasks = page.contents.open_tasks + page.completed_tasks.length > 0;

  return (
    <>
      {page.project.parent_project_id === null && page.project.metrics_enabled && (
        <SectionCard
          title="Metrics"
          description={
            page.metrics.length === 0
              ? undefined
              : [
                  `${plural(page.metrics.length, "metric")} owned by this project`,
                  behind && `${behind} behind`,
                ]
                  .filter(Boolean)
                  .join(" · ")
          }
        >
          {page.metrics.length === 0 ? (
            <EmptyLine text="No metrics yet." action="Add metric" onPress={onAddMetric} />
          ) : (
            <div className="grid grid-cols-5 gap-2">
              {page.metrics.map((outcome) => (
                <MetricTile
                  key={outcome.metric_id}
                  outcome={outcome}
                  view={page}
                  canLog={onAddMetric !== undefined}
                />
              ))}
            </div>
          )}
        </SectionCard>
      )}
      {page.project.parent_project_id === null && (
        <SectionCard
          title="Sub-projects"
          description={
            subProjects.length === 0 ? undefined : plural(subProjects.length, "sub-project")
          }
        >
          {subProjects.length === 0 ? (
            <EmptyLine
              text="No sub-projects yet."
              action={onAddSubproject ? "Add sub-project" : undefined}
              onPress={onAddSubproject}
            />
          ) : (
            <ul className="divide-y divide-(--border-subtle)">
              {subProjects.map((sub) => (
                <li key={sub.id} className="flex items-center justify-between py-1.5">
                  <Link
                    to={projectPath(sub.id)}
                    className="flex min-w-0 items-center gap-2 text-sm font-medium text-(--text-primary) hover:underline"
                  >
                    <Folder className="size-3.5 shrink-0 text-(--area-solid)" strokeWidth={2} />
                    <span className="truncate">{sub.title}</span>
                  </Link>
                  <span className="type-meta text-(--text-muted)">
                    {sub.done}/{sub.total}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
        <div className="flex min-w-0 flex-col gap-4">
          {nothingTimed ? (
            <SectionCard title="Timeline">
              <EmptyLine text="No events yet." action="New event" onPress={onAddEvent} />
            </SectionCard>
          ) : (
            <TimelineCard page={page} onProjectPage />
          )}
          {hasSteps && <RoutinesCard page={page} owner="this project" />}
          {hasTasks || page.recurring.length > 0 ? (
            <TasksCard page={page} place={place} />
          ) : (
            <SectionCard title="Tasks">
              <EmptyLine text="No tasks yet." action="Add task" onPress={onAddTask} />
            </SectionCard>
          )}
        </div>
        <AgendaCard page={page} place={place} />
      </div>
    </>
  );
}

/** An empty card's one muted line. */
function EmptyLine({ text }: { text: string; action?: string; onPress?: () => void }) {
  return (
    <div className="flex min-h-10 items-center gap-3 type-meta text-(--text-tertiary)">{text}</div>
  );
}

const ICON = "size-4 shrink-0 text-(--text-tertiary)";
const MENU_SECTION = "border-(--border-default) not-first:mt-1 not-first:border-t not-first:pt-1";

function MenuItem({ id, label, icon }: { id: string; label: string; icon: ReactNode }) {
  return (
    <Dropdown.Item id={id} textValue={label}>
      {icon}
      <Label>{label}</Label>
    </Dropdown.Item>
  );
}

/** Edit (the detail panel), Complete, Cancel, Put on hold or Reopen, then Delete, which
 * asks what happens to the project's contents. */
function ProjectMenu({
  project,
  hasMetrics,
  onAction,
}: {
  project: ProjectRead;
  hasMetrics: boolean;
  onAction: (key: string) => void;
}) {
  const isOpen = isOpenProject(project);
  const disabledKeys = project.metrics_enabled && hasMetrics ? ["toggle-metrics"] : [];
  return (
    <Dropdown>
      <Button
        isIconOnly
        variant="secondary"
        size="sm"
        aria-label={`More actions for ${project.title}`}
        className="size-7 min-w-0 border border-(--button-secondary-border) bg-(--bg-surface) px-0 text-(--button-secondary-text) [&_svg]:size-4"
      >
        <Ellipsis aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-[240px]">
        <Dropdown.Menu disabledKeys={disabledKeys} onAction={(key) => onAction(String(key))}>
          <MenuItem id="edit" label="Edit project" icon={<Pencil aria-hidden className={ICON} />} />
          {project.parent_project_id === null && (
            <MenuItem
              id="toggle-metrics"
              label={project.metrics_enabled ? "Disable metrics" : "Enable metrics"}
              icon={<ChartLine aria-hidden className={ICON} />}
            />
          )}
          {project.status !== "active" && (
            <MenuItem
              id="reopen"
              label={project.status === "on_hold" ? "Resume project" : "Reopen project"}
              icon={<RotateCcw aria-hidden className={ICON} />}
            />
          )}
          {isOpen && (
            <MenuItem
              id="complete"
              label="Complete project"
              icon={<CircleCheck aria-hidden className={ICON} />}
            />
          )}
          {isOpen && (
            <MenuItem
              id="cancel"
              label="Cancel project"
              icon={<CircleX aria-hidden className={ICON} />}
            />
          )}
          {project.status === "active" && (
            <MenuItem id="hold" label="Put on hold" icon={<Pause aria-hidden className={ICON} />} />
          )}
          <Separator />
          <Dropdown.Item
            id="delete"
            textValue="Delete project"
            variant="danger"
            className="items-start"
          >
            <Trash2 aria-hidden className="mt-1 size-4 shrink-0" />
            <span className="flex flex-col py-1">
              <Label>Delete project</Label>
            </span>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** The Add split button in the area's solid color: Task, Section, Event, then Metric and
 * Routine step (which waits for a routine picker, as on the area page). */
function AddMenu({
  canAddSubproject,
  onAction,
}: {
  canAddSubproject: boolean;
  onAction: (key: string) => void;
}) {
  return (
    <Dropdown>
      <Button className="button--area gap-0 px-0">
        <span className="flex items-center gap-1.5 px-2.5">
          <Plus aria-hidden />
          Add
        </span>
        <span aria-hidden className="h-4 w-px bg-white/40" />
        <span className="grid place-items-center px-1.5">
          <ChevronDown aria-hidden />
        </span>
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-[200px]">
        <Dropdown.Menu
          aria-label="Add to this project"
          disabledKeys={["step"]}
          onAction={(key) => onAction(String(key))}
        >
          <Dropdown.Section className={MENU_SECTION}>
            <MenuItem id="task" label="Task" icon={<ListChecks aria-hidden className={ICON} />} />
            <MenuItem id="section" label="Section" icon={<Rows3 aria-hidden className={ICON} />} />
            {canAddSubproject && (
              <MenuItem
                id="subproject"
                label="Sub-project"
                icon={<Folder aria-hidden className={ICON} />}
              />
            )}
            <MenuItem
              id="event"
              label="Event"
              icon={<CalendarDays aria-hidden className={ICON} />}
            />
          </Dropdown.Section>
          <Dropdown.Section className={MENU_SECTION}>
            <MenuItem
              id="metric"
              label="Metric"
              icon={<ChartLine aria-hidden className={ICON} />}
            />
            <MenuItem
              id="step"
              label="Routine step"
              icon={<Repeat aria-hidden className={ICON} />}
            />
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
