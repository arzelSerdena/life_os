import { ChartGantt } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import type { ProjectRead, TaskRead } from "../../client/types.gen";
import { EmptyState } from "../../components/EmptyState";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SegmentSwitch } from "../../components/SegmentSwitch";
import { SkeletonRows } from "../../components/Skeleton";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { useTaskBoard } from "../../stores/taskBoardStore";
import { PanelLink } from "../detail-panel/PanelLink";
import { itemMenuProps } from "../item-menu/target";
import { shortDate } from "../life-areas/overview/format";
import { useTaskUpdate } from "../tasks/useTaskUpdate";
import { listGroups, useProjectTasks } from "./ProjectTaskList";
import {
  type Bar,
  barOf,
  DAY_WIDTH,
  type DragMode,
  dateAt,
  daysMoved,
  dragChange,
  draggedBar,
  type Range,
  type TimelineZoom,
  ticks,
  timelineRange,
  xOf,
} from "./timeline";

const LABEL_WIDTH = 240;
const ROW_HEIGHT = 36;
const SCALE_HEIGHT = 32;
const HANDLE = "absolute inset-y-0 w-2 cursor-ew-resize";

type Drag = { taskId: string; mode: DragMode; originX: number; delta: number };

/**
 * A project's tasks as a Gantt-style timeline at Week, Month or Quarter zoom. Each bar runs
 * from the scheduled date to the due date: drag it to move both, drag an end to change one.
 * The arrow keys do the same on a focused bar (Shift for its end). A task with no dates has
 * an empty track; clicking a day on it schedules it then.
 */
export function ProjectTimelineView({ project, today }: { project: ProjectRead; today: string }) {
  const tasks = useProjectTasks(project.id);
  const zoom = useTaskBoard((state) => state.timelineZoom);
  const setZoom = useTaskBoard((state) => state.setTimelineZoom);

  if (tasks.isError) {
    return (
      <div className="px-(--page-gutter) pt-4">
        <QueryError error={tasks.error} onRetry={tasks.refetch} />
      </div>
    );
  }
  if (!tasks.visible) {
    return (
      <div className="max-w-3xl px-(--page-gutter) pt-4">
        <SkeletonRows label="Loading tasks" />
      </div>
    );
  }
  const rows = listGroups(project, tasks.visible).flatMap((group) => group.tasks);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-(--page-gutter) pt-4 pb-(--page-gutter)">
      <div className="flex items-center gap-3">
        <SegmentSwitch
          label="Zoom"
          value={zoom}
          options={[
            { key: "week", label: "Week" },
            { key: "month", label: "Month" },
            { key: "quarter", label: "Quarter" },
          ]}
          onChange={setZoom}
        />
        <p className="type-meta text-(--text-tertiary)">
          Drag a bar to move it, or an end to change its dates.
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={ChartGantt} title="No tasks in this project yet." />
      ) : (
        <Timeline rows={rows} project={project} today={today} zoom={zoom} />
      )}
    </div>
  );
}

function Timeline({
  rows,
  project,
  today,
  zoom,
}: {
  rows: TaskRead[];
  project: ProjectRead;
  today: string;
  zoom: TimelineZoom;
}) {
  const update = useTaskUpdate();
  const openPanel = useDetailPanel((state) => state.open);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const range = timelineRange(
    [
      project.start_date,
      project.due_date,
      ...rows.flatMap((task) => [task.scheduled_date, task.due_date]),
    ],
    today,
    zoom,
  );
  const dayWidth = DAY_WIDTH[zoom];
  const width = range.days * dayWidth;
  const todayX = xOf(today, range, zoom) + dayWidth / 2;

  // Open on today, a little in from the left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the zoom changes
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollLeft = Math.max(0, todayX - dayWidth * 7);
  }, [zoom]);

  const startDrag = (event: PointerEvent<HTMLElement>, task: TaskRead, mode: DragMode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({ taskId: task.id, mode, originX: event.clientX, delta: 0 });
  };
  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    if (!drag) return;
    const delta = daysMoved(event.clientX - drag.originX, zoom);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  };
  const endDrag = (task: TaskRead) => {
    if (!drag) return;
    const change = dragChange(task, drag.mode, drag.delta);
    setDrag(null);
    if (change) update.change(task.id, change);
    else if (drag.mode === "move") openPanel({ kind: "task", id: task.id });
  };
  const onBarKey = (event: KeyboardEvent<HTMLElement>, task: TaskRead) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const change = dragChange(
      task,
      event.shiftKey ? "end" : "move",
      event.key === "ArrowLeft" ? -1 : 1,
    );
    if (change) update.change(task.id, change);
  };

  return (
    <Scroll
      ref={scrollRef}
      direction="both"
      fade={false}
      className="min-h-0 flex-1 rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface)"
    >
      <div className="relative" style={{ width: LABEL_WIDTH + width }}>
        <Scale range={range} zoom={zoom} today={today} />
        <ul aria-label="Timeline">
          {rows.map((task) => {
            const bar = barOf(task);
            const shown: Bar | null =
              bar && drag?.taskId === task.id ? draggedBar(bar, drag.mode, drag.delta) : bar;
            const done = task.status !== "todo";
            return (
              <li
                key={task.id}
                className="flex border-b border-(--border-default)/70 last:border-b-0"
                style={{ height: ROW_HEIGHT }}
              >
                <div
                  className="sticky left-0 z-20 flex shrink-0 items-center border-r border-(--border-default) bg-(--bg-surface) px-3"
                  style={{ width: LABEL_WIDTH }}
                >
                  <PanelLink
                    target={{ kind: "task", id: task.id }}
                    className={`truncate type-body ${done ? "text-(--text-tertiary) line-through" : "text-(--text-primary)"}`}
                  >
                    {task.title}
                  </PanelLink>
                </div>
                {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the keyboard way to date a task is its panel */}
                <div
                  className={`relative shrink-0 ${shown ? "" : "cursor-copy"}`}
                  style={{ width, ...gridLines(zoom) }}
                  onClick={(event) => {
                    if (shown) return;
                    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
                    update.change(task.id, { scheduled_date: dateAt(x, range, zoom) });
                  }}
                >
                  {shown && (
                    <button
                      type="button"
                      aria-label={`${task.title}, ${dateLabel(shown)}`}
                      {...itemMenuProps({ kind: "task", id: task.id })}
                      onPointerDown={(event) => startDrag(event, task, "move")}
                      onPointerMove={moveDrag}
                      onPointerUp={() => endDrag(task)}
                      onPointerCancel={() => setDrag(null)}
                      onKeyDown={(event) => onBarKey(event, task)}
                      onClick={(event) => {
                        // Pointer clicks are handled on pointer up; Enter and Space open it here.
                        if (event.detail === 0) openPanel({ kind: "task", id: task.id });
                      }}
                      className={`absolute top-1.5 bottom-1.5 flex cursor-grab touch-none items-center overflow-hidden rounded-(--radius-6) px-2 text-left type-meta outline-none select-none focus-visible:ring-2 focus-visible:ring-(--focus-ring) active:cursor-grabbing ${
                        done
                          ? "bg-(--area-tint-active) text-(--text-tertiary)"
                          : "bg-(--area-solid) text-(--text-on-accent)"
                      } ${drag?.taskId === task.id ? "shadow-md" : ""}`}
                      style={barStyle(shown, range, zoom)}
                    >
                      <span
                        aria-hidden
                        className={`${HANDLE} left-0`}
                        onPointerDown={(event) => startDrag(event, task, "start")}
                      />
                      <span className="truncate">{zoom === "quarter" ? "" : task.title}</span>
                      <span
                        aria-hidden
                        className={`${HANDLE} right-0`}
                        onPointerDown={(event) => startDrag(event, task, "end")}
                      />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {/* Today, a hairline down the whole timeline. */}
        <div
          aria-hidden
          data-testid="timeline-today"
          className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-(--color-brand-600)"
          style={{ left: LABEL_WIDTH + todayX }}
        />
      </div>
    </Scroll>
  );
}

function Scale({ range, zoom, today }: { range: Range; zoom: TimelineZoom; today: string }) {
  return (
    <div
      aria-hidden
      className="sticky top-0 z-30 flex border-b border-(--border-default) bg-(--bg-app)"
      style={{ height: SCALE_HEIGHT }}
    >
      <div
        className="sticky left-0 z-10 flex shrink-0 items-center border-r border-(--border-default) bg-(--bg-app) px-3 type-meta font-semibold text-(--text-tertiary)"
        style={{ width: LABEL_WIDTH }}
      >
        Task
      </div>
      <div className="relative shrink-0" style={{ width: range.days * DAY_WIDTH[zoom] }}>
        {ticks(range, zoom).map((tick) => (
          <span
            key={tick.date}
            className={`absolute top-0 flex h-full items-center pl-1 type-meta tabular-nums whitespace-nowrap ${
              tick.date === today
                ? "font-semibold text-(--color-brand-700)"
                : tick.major
                  ? "text-(--text-secondary)"
                  : "text-(--text-tertiary)"
            }`}
            style={{ left: xOf(tick.date, range, zoom) }}
          >
            {tick.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Faint lines at every day (Week zoom) or every Monday (Month and Quarter). */
function gridLines(zoom: TimelineZoom): React.CSSProperties {
  const step = zoom === "week" ? DAY_WIDTH.week : DAY_WIDTH[zoom] * 7;
  return {
    backgroundImage: "linear-gradient(to right, var(--border-default) 1px, transparent 1px)",
    backgroundSize: `${step}px 100%`,
  };
}

function barStyle(bar: Bar, range: Range, zoom: TimelineZoom): React.CSSProperties {
  const left = xOf(bar.start, range, zoom);
  const right = xOf(bar.end, range, zoom) + DAY_WIDTH[zoom];
  return { left, width: Math.max(right - left, DAY_WIDTH[zoom]) };
}

function dateLabel(bar: Bar): string {
  return bar.start === bar.end
    ? shortDate(bar.start)
    : `${shortDate(bar.start)} – ${shortDate(bar.end)}`;
}
