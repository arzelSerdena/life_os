import { useMutation, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, CalendarDays, Flag, FolderInput } from "lucide-react";
import { useRef, useState } from "react";
import {
  cancelTaskMutation,
  completeTaskMutation,
  listTagsOptions,
  moveTaskMutation,
  reopenTaskMutation,
  setTaskTagsMutation,
} from "../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { Scroll } from "../../components/Scroll";
import { useChangeToast } from "../../stores/changeToastStore";
import { PanelLink } from "../detail-panel/PanelLink";
import { shortDate } from "../life-areas/overview/format";
import { areaDataAttribute } from "../life-areas/palette";
import { MenuChip } from "../pickers/chips";
import { DateChip } from "../pickers/DatePicker";
import { OwnerCrumb } from "../pickers/OwnerPicker";
import { TagsChip } from "../tags/TagPicker";
import { isOverdue } from "./board";
import { onListKey } from "./TaskList";
import { RenameField } from "./TaskRow";
import {
  formatEstimate,
  nextSort,
  ownerName,
  parseEstimate,
  sortRows,
  TABLE_ROW_HEIGHT,
  type TableColumn,
  type TableSort,
  VIRTUALIZE_AT,
} from "./table";
import { useTaskUpdate } from "./useTaskUpdate";

const PRIORITY_OPTIONS = [
  { id: "high", label: "High" },
  { id: "medium", label: "Medium" },
  { id: "low", label: "Low" },
  { id: "none", label: "None" },
] as const;
type Priority = (typeof PRIORITY_OPTIONS)[number]["id"];

const STATUS_OPTIONS = [
  { id: "todo", label: "To do" },
  { id: "done", label: "Done" },
  { id: "cancelled", label: "Cancelled" },
] as const;
type Status = (typeof STATUS_OPTIONS)[number]["id"];

const HEADERS: { column: TableColumn; label: string }[] = [
  { column: "title", label: "Title" },
  { column: "status", label: "Status" },
  { column: "priority", label: "Priority" },
  { column: "scheduled", label: "Scheduled" },
  { column: "due", label: "Due" },
  { column: "estimate", label: "Estimate" },
  { column: "tags", label: "Tags" },
  { column: "owner", label: "Area / Project" },
];

/**
 * Title, status, priority, scheduled, due, estimate, tags and owner. Tags show once there are
 * tags at all; the owner column is optional.
 */
function gridColumns(showTags: boolean, showOwner: boolean): string {
  return `minmax(280px,1fr) 120px 112px 124px 124px 96px${showTags ? " 200px" : ""}${
    showOwner ? " 200px" : ""
  }`;
}

/**
 * Tasks as a dense table (36 px rows): the header and the Title column stay put while the
 * rest scrolls, a header click sorts (ascending, descending, then the view's own order), and
 * every cell edits in place. Long lists render only the rows on screen.
 */
export function TaskTableView({
  tasks,
  today,
  lifeAreas,
  projects,
  showOwner = true,
}: {
  tasks: readonly TaskRead[];
  today: string;
  lifeAreas: readonly LifeAreaRead[];
  projects: readonly ProjectRead[];
  /** Hidden where every row has the same owner (a project's table). */
  showOwner?: boolean;
}) {
  const [sort, setSort] = useState<TableSort>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = sortRows(tasks, sort, { lifeAreas, projects });
  const virtual = rows.length >= VIRTUALIZE_AT;
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TABLE_ROW_HEIGHT,
    overscan: 12,
    // The sticky header sits above the first row inside the same scroller.
    scrollMargin: TABLE_ROW_HEIGHT,
  });
  const hasTags =
    (useQuery(listTagsOptions()).data?.length ?? 0) > 0 ||
    tasks.some((t) => (t.tags ?? []).length > 0);
  const columns = gridColumns(hasTags, showOwner);
  const headers = HEADERS.filter(
    (h) => (showOwner || h.column !== "owner") && (hasTags || h.column !== "tags"),
  );
  const row = (task: TaskRead, style?: React.CSSProperties) => (
    <TableRow
      key={task.id}
      task={task}
      today={today}
      lifeAreas={lifeAreas}
      projects={projects}
      showOwner={showOwner}
      showTags={hasTags}
      columns={columns}
      style={style}
    />
  );

  return (
    <Scroll
      ref={scrollRef}
      direction="both"
      fade={false}
      className="min-h-0 flex-1 px-(--page-gutter) pt-4 pb-(--page-gutter)"
    >
      <table
        aria-label="Tasks"
        aria-rowcount={rows.length + 1}
        onKeyDown={onListKey}
        className="block w-max min-w-full rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface)"
      >
        <thead className="sticky top-0 z-20 block">
          <tr
            className="grid h-9 border-b border-(--border-default) bg-(--bg-app)"
            style={{ gridTemplateColumns: columns }}
          >
            {headers.map(({ column, label }) => {
              const active = sort?.column === column ? sort.direction : null;
              return (
                <th
                  key={column}
                  scope="col"
                  aria-sort={
                    active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"
                  }
                  className={`flex items-center bg-(--bg-app) ${
                    column === "title"
                      ? "sticky left-0 z-10 border-r border-(--border-default)"
                      : ""
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSort((current) => nextSort(current, column))}
                    className="flex h-full w-full items-center gap-1 px-3 type-meta font-semibold text-(--text-tertiary) outline-none hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring) focus-visible:ring-inset"
                  >
                    {label}
                    {active === "asc" && <ArrowUp aria-hidden className="size-3.5" />}
                    {active === "desc" && <ArrowDown aria-hidden className="size-3.5" />}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        {virtual ? (
          <tbody className="relative block" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const task = rows[item.index];
              return task
                ? row(task, {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
                  })
                : null;
            })}
          </tbody>
        ) : (
          <tbody className="block">{rows.map((task) => row(task))}</tbody>
        )}
      </table>
    </Scroll>
  );
}

const CELL = "flex min-w-0 items-center px-2";

function TableRow({
  task,
  today,
  lifeAreas,
  projects,
  showOwner,
  showTags,
  columns,
  style,
}: {
  task: TaskRead;
  today: string;
  lifeAreas: readonly LifeAreaRead[];
  projects: readonly ProjectRead[];
  showOwner: boolean;
  showTags: boolean;
  columns: string;
  style?: React.CSSProperties;
}) {
  const showToast = useChangeToast((state) => state.show);
  const update = useTaskUpdate();
  const complete = useMutation({
    ...completeTaskMutation(),
    onSuccess: (change) => showToast(`Completed “${task.title}”`, change.batch_id ?? null),
  });
  const cancel = useMutation({
    ...cancelTaskMutation(),
    onSuccess: (change) => showToast(`Cancelled “${task.title}”`, change.batch_id ?? null),
  });
  const reopen = useMutation(reopenTaskMutation());
  const setTags = useMutation(setTaskTagsMutation());
  const move = useMutation({
    ...moveTaskMutation(),
    onSuccess: (change) => change.batch_id && showToast(`Moved “${task.title}”`, change.batch_id),
  });
  const [renaming, setRenaming] = useState(false);
  const path = { task_id: task.id };
  const isOpen = task.status === "todo";
  const area = lifeAreas.find((a) => a.id === task.life_area_id);
  const late = isOverdue(task, today);

  const setStatus = (status: Status) => {
    if (status === "todo") reopen.mutate({ path });
    if (status === "done") complete.mutate({ path });
    if (status === "cancelled") cancel.mutate({ path });
  };

  return (
    <tr
      data-task-row={task.id}
      data-area={areaDataAttribute(area?.color ?? null)}
      tabIndex={0}
      aria-label={task.title}
      style={{ ...style, gridTemplateColumns: columns, height: TABLE_ROW_HEIGHT }}
      className="group grid border-b border-(--border-default)/70 outline-none last:border-b-0 hover:bg-(--bg-hover) focus-visible:shadow-[inset_2px_0_0_var(--focus-ring)]"
    >
      <th
        scope="row"
        className={`${CELL} sticky left-0 z-10 border-r font-normal border-(--border-default) bg-(--bg-surface) group-hover:bg-(--bg-hover)`}
      >
        {renaming ? (
          <RenameField
            title={task.title}
            onDone={(title) => {
              setRenaming(false);
              if (title && title !== task.title) update.change(task.id, { title });
            }}
          />
        ) : (
          // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for renaming; the panel's title is the keyboard way
          <span
            className="relative flex h-full min-w-0 flex-1 items-center px-1"
            onDoubleClick={() => setRenaming(true)}
          >
            <PanelLink
              target={{ kind: "task", id: task.id }}
              stretched
              className={`min-w-0 truncate type-body ${
                isOpen ? "text-(--text-primary)" : "text-(--text-tertiary) line-through"
              }`}
            >
              {task.title}
            </PanelLink>
          </span>
        )}
      </th>
      <td className={CELL}>
        <MenuChip<Status>
          label="Status"
          tone={isOpen ? "default" : "ghost"}
          value={task.status}
          options={[...STATUS_OPTIONS]}
          onChange={setStatus}
        >
          {STATUS_OPTIONS.find((s) => s.id === task.status)?.label}
        </MenuChip>
      </td>
      <td data-triage="priority" className={CELL}>
        <MenuChip<Priority>
          icon={Flag}
          label="Priority"
          tone={
            task.priority === "high" ? "danger" : task.priority === "none" ? "ghost" : "default"
          }
          value={task.priority}
          options={[...PRIORITY_OPTIONS]}
          onChange={(priority) => update.change(task.id, { priority })}
        >
          {task.priority === "none"
            ? "None"
            : PRIORITY_OPTIONS.find((p) => p.id === task.priority)?.label}
        </MenuChip>
      </td>
      <td data-triage="date" className={CELL}>
        <DateChip
          icon={CalendarDays}
          label="Scheduled"
          tone={task.scheduled_date ? "default" : "ghost"}
          value={task.scheduled_date}
          today={today}
          clearLabel="No date"
          onChange={(scheduled_date) =>
            update.change(
              task.id,
              scheduled_date
                ? { scheduled_date }
                : { scheduled_date, scheduled_time: null, scheduled_end_time: null },
            )
          }
        >
          <span className="tabular-nums">
            {task.scheduled_date ? shortDate(task.scheduled_date) : "—"}
          </span>
        </DateChip>
      </td>
      <td className={CELL}>
        <DateChip
          icon={CalendarDays}
          label="Due"
          tone={late ? "danger" : task.due_date ? "default" : "ghost"}
          value={task.due_date}
          today={today}
          clearLabel="No due date"
          onChange={(due_date) =>
            update.change(task.id, due_date ? { due_date } : { due_date, due_time: null })
          }
        >
          <span className="tabular-nums">{task.due_date ? shortDate(task.due_date) : "—"}</span>
        </DateChip>
      </td>
      <td className={CELL}>
        <EstimateCell
          minutes={task.estimate_minutes}
          onChange={(estimate_minutes) => update.change(task.id, { estimate_minutes })}
        />
      </td>
      {showTags && (
        <td className={CELL}>
          <TagsChip
            tags={task.tags ?? []}
            onChange={(tag_ids) => setTags.mutate({ path, body: { tag_ids } })}
          />
        </td>
      )}
      {showOwner && (
        <td className={CELL}>
          <OwnerCrumb
            label="Move to"
            value={{ lifeAreaId: task.life_area_id, projectId: task.project_id }}
            lifeAreas={lifeAreas}
            projects={projects}
            onChange={(owner) =>
              move.mutate({
                path,
                body: {
                  life_area_id: owner.lifeAreaId,
                  project_id: owner.projectId,
                  section_id: null,
                },
              })
            }
          >
            <span
              data-triage="move"
              className="flex max-w-[176px] items-center gap-1 type-meta text-(--text-secondary)"
            >
              <FolderInput aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{ownerName(task, { lifeAreas, projects })}</span>
            </span>
          </OwnerCrumb>
        </td>
      )}
    </tr>
  );
}

/** The estimate as `30m` or `1h 30m`; click to type a new one (empty clears it). */
function EstimateCell({
  minutes,
  onChange,
}: {
  minutes: number | null;
  onChange: (minutes: number | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const parsed = parseEstimate(text);
  const commit = () => {
    if (parsed === undefined) return;
    setEditing(false);
    if (parsed !== minutes) onChange(parsed);
  };

  if (!editing) {
    return (
      <button
        type="button"
        aria-label={minutes === null ? "Set estimate" : `Estimate ${formatEstimate(minutes)}`}
        onClick={() => {
          setText(formatEstimate(minutes));
          setEditing(true);
        }}
        className="h-6 w-full rounded-(--radius-6) px-1.5 text-left type-meta tabular-nums text-(--text-secondary) outline-none hover:bg-(--bg-app) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
      >
        {minutes === null ? (
          <span className="text-(--text-tertiary)">—</span>
        ) : (
          formatEstimate(minutes)
        )}
      </button>
    );
  }
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: editing starts typing at once
      autoFocus
      aria-label="Estimate"
      aria-invalid={parsed === undefined}
      placeholder="30m"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => (parsed === undefined ? setEditing(false) : commit())}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") commit();
        if (event.key === "Escape") setEditing(false);
      }}
      className="h-6 w-full min-w-0 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-1.5 type-meta tabular-nums text-(--text-primary) outline-none focus:border-(--color-brand-600) aria-invalid:border-(--text-danger)"
    />
  );
}
