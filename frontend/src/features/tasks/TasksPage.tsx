import { Button } from "@heroui/react";
import { Navigate, useParams } from "react-router";
import type { BlockDayRead, OccurrenceRead } from "../../client/types.gen";
import { QueryError } from "../../components/QueryError";
import { SegmentSwitch } from "../../components/SegmentSwitch";
import { useLayoutTier } from "../../layout";
import { useNewTask } from "../../stores/newTaskStore";
import { type GroupedView, useTaskBoard, useTaskLayout } from "../../stores/taskBoardStore";
import { BlockContainerCard } from "../blocks/BlockContainerCard";
import { blockMembers, daysOutsideBlocks, outsideBlocks } from "../blocks/blockDay";
import { type BoardGroup, buildColumns, isTaskView, type TaskView, tasksForView } from "./board";
import { plannedText, totalEstimate } from "./estimates";
import { FilterMenu, useClearFilters, useViewFilters } from "./FilterMenu";
import { FilterPills } from "./FilterPills";
import { areaShown, openFirst, sortTasks, taskShown } from "./filters";
import { NewTaskButton } from "./NewTaskModal";
import { spotFor, type TaskSpot } from "./newTask";
import { usePageSpot } from "./newTaskShortcut";
import { Board } from "./TaskBoard";
import { TaskList } from "./TaskList";
import { type TasksData, useTasksContext } from "./TasksLayout";
import { TaskTableView } from "./TaskTableView";

const TITLES: Record<TaskView, string> = {
  all: "All",
  today: "Today",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** Says its status once, in the middle of the board. */
const EMPTY: Record<TaskView, string> = {
  all: "No tasks yet.",
  today: "All done for today.",
  completed: "No completed tasks.",
  cancelled: "No cancelled tasks.",
};

/** One Tasks view: All, Today, Completed or Cancelled. */
export function TasksPage() {
  const { view } = useParams();
  const { data: loaded, error } = useTasksContext();
  // Today's blocks sit above the board, and their tasks and events only inside them.
  const todayBlocks =
    view === "today" ? (loaded?.days[0]?.blocks ?? []).filter((b) => !b.is_cancelled) : [];
  const data =
    loaded && todayBlocks.length > 0
      ? {
          ...loaded,
          tasks: outsideBlocks(loaded.tasks, blockMembers(todayBlocks)),
          days: daysOutsideBlocks(loaded.days),
        }
      : loaded;
  const groups = useTaskBoard((state) => state.groups);
  const setGroup = useTaskBoard((state) => state.setGroup);
  const valid = isTaskView(view);
  const grouped = view === "all" || view === "today";
  const group: BoardGroup = grouped ? groups[view as GroupedView] : "area";
  const filterView = valid ? view : "all";
  const filters = useViewFilters(filterView, group);
  const clearFilters = useClearFilters(filterView);
  const openNewTask = useNewTask((state) => state.open);
  const tier = useLayoutTier();
  const layout = useTaskLayout(valid ? view : "all", tier);
  const setLayout = useTaskBoard((state) => state.setLayout);
  // A task added in Today is scheduled today, so it shows up where it was added.
  const base: TaskSpot = view === "today" && data ? { scheduledDate: data.today } : {};
  usePageSpot(base, data?.today);

  if (!valid) return <Navigate to="/tasks/all" replace />;

  const finished = view === "completed" || view === "cancelled";
  // What the view lists before any filter, for its own empty state.
  const unfiltered = data ? tasksForView(view, data.tasks, data.today) : [];
  const listed = data
    ? tasksForView(view, data.tasks, data.today, filters.show).filter((task) =>
        taskShown(filters, task),
      )
    : [];
  const tasks = finished ? listed : openFirst(sortTasks(listed, filters.sort));
  // Today's header sums the open tasks' estimates, those inside today's blocks too.
  const planned =
    view === "today" && loaded ? totalEstimate(tasksForView(view, loaded.tasks, loaded.today)) : 0;
  // Hidden priorities and areas take their columns with them.
  const baseColumns = data
    ? buildColumns(view, group, tasks, data, filters.subgroup).filter((column) =>
        column.marker.kind === "priority"
          ? !filters.hiddenPriorities.includes(column.marker.priority)
          : column.marker.kind === "area"
            ? areaShown(filters, column.key === "no-area" ? null : column.key.slice("area-".length))
            : true,
      )
    : [];

  // Show events in non-priority views (Today and All).
  const columnsWithEvents = (() => {
    if (!data || group === "priority" || (view !== "today" && view !== "all")) return baseColumns;
    const rawEvents: OccurrenceRead[] =
      view === "today"
        ? (data.days[0]?.events ?? [])
        : Array.from(
            new Map(
              data.days
                .flatMap((d) => d.events)
                .map((ev) => [`${ev.event_id}-${ev.occurrence_date}`, ev]),
            ).values(),
          );
    const visibleEvents = rawEvents.filter(
      (ev) => !ev.is_past && areaShown(filters, ev.life_area_id),
    );
    if (visibleEvents.length === 0) return baseColumns;
    return baseColumns.map((col) => {
      const matched = visibleEvents.filter((ev) => {
        if (group === "area") return col.key === `area-${ev.life_area_id}`;
        return false;
      });
      return matched.length > 0
        ? { ...col, events: matched, count: col.count + matched.length }
        : col;
    });
  })();
  const columns = filters.show.emptyColumns
    ? columnsWithEvents
    : columnsWithEvents.filter(
        (col) =>
          col.subgroups.some((s) => s.tasks.length > 0) || (col.events && col.events.length > 0),
      );
  const showFlag = finished || (group !== "priority" && filters.subgroup !== "priority");
  const onAdd = (columnKey: string, subgroupKey: string | null) =>
    data && openNewTask(spotFor(columnKey, subgroupKey, data.projects, base), data.today);

  return (
    <>
      {/* Title, a divider and the group switch on one 32 px row (Approved: Tasks). */}
      <header className="flex h-(--page-header-height) shrink-0 items-center gap-3 px-(--page-gutter) pt-(--page-gutter) box-content">
        <h1 className="truncate type-page-title text-(--page-title)">{TITLES[view]}</h1>
        {planned > 0 && (
          <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">
            {plannedText(planned)}
          </span>
        )}
        {grouped && (
          <>
            <span aria-hidden className="h-5 w-px bg-(--border-default)" />
            <SegmentSwitch
              label="Group by"
              value={group}
              options={[
                { key: "priority", label: "Priority" },
                { key: "area", label: "Area" },
              ]}
              onChange={(next) => setGroup(view as GroupedView, next)}
            />
          </>
        )}
        <span aria-hidden className="h-5 w-px bg-(--border-default)" />
        <SegmentSwitch
          label="Layout"
          value={layout}
          options={[
            { key: "list", label: "List" },
            { key: "board", label: "Board" },
            { key: "table", label: "Table" },
          ]}
          onChange={(next) => setLayout(view, next)}
        />
        <div className="ml-auto flex items-center gap-2">
          {data && <FilterMenu view={view} layout={group} lifeAreas={data.lifeAreas} />}
          {grouped && <NewTaskButton spot={base} today={data?.today} />}
        </div>
      </header>
      {error ? (
        <div className="p-(--page-gutter)">
          <QueryError error={error} />
        </div>
      ) : !data ? (
        <p className="p-(--page-gutter) type-meta text-(--text-tertiary)">Loading…</p>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <FilterPills view={filterView} filters={filters} lifeAreas={data.lifeAreas} />
          {todayBlocks.length > 0 && <BlocksStrip blocks={todayBlocks} data={data} />}
          {layout === "table" ? (
            tasks.length > 0 && (
              <TaskTableView
                tasks={tasks}
                today={data.today}
                lifeAreas={data.lifeAreas}
                projects={data.projects}
              />
            )
          ) : layout === "list" ? (
            <TaskList
              columns={columns}
              today={data.today}
              lifeAreas={data.lifeAreas}
              projects={data.projects}
              areaColor={(id) => data.lifeAreas.find((area) => area.id === id)?.color ?? null}
              onAdd={grouped ? onAdd : undefined}
            />
          ) : (
            <Board
              view={view}
              group={group}
              subgroupBy={filters.subgroup}
              sort={filters.sort}
              columns={columns}
              context={data}
              showFlag={showFlag}
              onAdd={grouped ? onAdd : undefined}
            />
          )}
          {tasks.length === 0 &&
            todayBlocks.length === 0 &&
            (unfiltered.length === 0 ? (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
                <p className="type-body text-(--text-secondary)">{EMPTY[view]}</p>
              </div>
            ) : (
              <NoMatch onClear={clearFilters} />
            ))}
        </div>
      )}
    </>
  );
}

/** Today's blocks, side by side above the board, each with its own tasks and events. */
function BlocksStrip({ blocks, data }: { blocks: BlockDayRead[]; data: TasksData }) {
  const colorOf = (lifeAreaId: string | null) =>
    data.lifeAreas.find((area) => area.id === lifeAreaId)?.color ?? null;
  return (
    <ul
      aria-label="Blocks"
      className="flex shrink-0 items-start gap-3 overflow-x-auto px-(--page-gutter) pt-4"
    >
      {blocks.map((block) => (
        <BlockContainerCard
          key={block.schedule_id}
          block={block}
          colorOf={colorOf}
          className="w-[320px] shrink-0"
        />
      ))}
    </ul>
  );
}

/** "No tasks match the filters." with Clear filters, in the middle of the board. */
export function NoMatch({ onClear }: { onClear: () => void }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
      <p className="type-body text-(--text-secondary)">No tasks match the filters.</p>
      <Button variant="secondary" size="sm" onPress={onClear} className="pointer-events-auto">
        Clear filters
      </Button>
    </div>
  );
}
