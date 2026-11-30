import {
  type CollisionDetection,
  closestCorners,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  type SortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  createSectionMutation,
  deleteSectionMutation,
  getDaysOptions,
  listProjectsQueryKey,
  listTasksOptions,
  listTasksQueryKey,
  moveTaskMutation,
  reorderSectionsMutation,
  reorderTasksMutation,
  updateSectionMutation,
  updateTaskMutation,
} from "../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { useChangeToast } from "../../stores/changeToastStore";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { useNewTask } from "../../stores/newTaskStore";
import { isPendingDelete, usePendingDeletes } from "../../stores/pendingDeleteStore";
import { useTaskBoard } from "../../stores/taskBoardStore";
import { BlockEntries } from "../blocks/BlockGroupCard";
import { entryTasks, groupByBlock } from "../blocks/groupByBlock";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import type { Column, Subgroup } from "../tasks/board";
import { tasksForView } from "../tasks/board";
import { useClearFilters, useViewFilters } from "../tasks/FilterMenu";
import { openFirst, sectionShown, sortTasks, taskShown } from "../tasks/filters";
import { Next7Board } from "../tasks/Next7Page";
import { spotFor, type TaskSpot } from "../tasks/newTask";
import { AddButton, Counter, MarkerSquare, SubgroupBlock } from "../tasks/TaskBoard";
import { TaskCard } from "../tasks/TaskCard";
import { NoMatch } from "../tasks/TasksPage";
import {
  applyDropChange,
  buildProjectColumns,
  type DropChange,
  dropChange,
  dropMessage,
} from "./boardRules";

/** Where a card is dropped: a column, and the subgroup inside it if any. */
type Spot = { columnKey: string; subgroupKey: string | null };
type Drag = { task: TaskRead; from: Spot; over: Spot | null };

const spotId = ({ columnKey, subgroupKey }: Spot) =>
  subgroupKey ? `sub|${columnKey}|${subgroupKey}` : `col|${columnKey}`;

/** Cards keep their places while a task is dragged over them (any sort but Manual). */
const noShift: SortingStrategy = () => null;

/** The task or subgroup under the pointer if any, else its column. */
const subgroupFirst: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  if (within.length === 0) return closestCorners(args);
  const tasks = within.filter((collision) => String(collision.id).startsWith("task:"));
  if (tasks.length > 0) return tasks;
  const subgroups = within.filter((collision) => String(collision.id).startsWith("sub|"));
  return subgroups.length > 0 ? subgroups : within;
};

/**
 * A project page's Board: the project's tasks in Priority or Section columns (the header's
 * switch), split by the other one or not at all. Dragging an open card to another column or
 * subgroup sets its priority or section, with the undo toast. Each column keeps the board's
 * order (Manual is the placement order), so there is no reordering by hand here.
 */
export function ProjectBoard({
  project,
  area,
  today,
  canAdd,
}: {
  project: ProjectRead;
  /** None for a standalone project. */
  area: LifeAreaRead | null;
  today: string;
  canAdd: boolean;
}) {
  const query = { project_id: project.id, include_cancelled: true };
  const tasksQuery = useQuery(listTasksOptions({ query }));
  const queryClient = useQueryClient();
  const group = useTaskBoard((state) => state.projectGroup);
  const daysQuery = useQuery({
    ...getDaysOptions({ query: { start: today, count: 7, project_id: project.id } }),
    enabled: group === "next7",
  });
  const filters = useViewFilters("project", group === "next7" ? "days" : group);
  const clearFilters = useClearFilters("project");
  const pending = usePendingDeletes((state) => state.pending);
  const openNewTask = useNewTask((state) => state.open);
  const showToast = useChangeToast((state) => state.show);
  const move = useMutation(moveTaskMutation());
  const update = useMutation(updateTaskMutation());
  const reorder = useMutation(reorderTasksMutation());
  const createSection = useMutation(createSectionMutation());
  const renameSection = useMutation(updateSectionMutation());
  const removeSection = useMutation(deleteSectionMutation());
  const reorderSections = useMutation(reorderSectionsMutation());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [deletingSection, setDeletingSection] = useState<{
    id: string;
    title: string;
    count: number;
  } | null>(null);
  const [sectionMenu, setSectionMenu] = useState<{
    id: string;
    title: string;
    count: number;
    x: number;
    y: number;
  } | null>(null);
  const [renamingSectionId, setRenamingSectionId] = useState<string | null>(null);

  useEffect(() => {
    if (!sectionMenu) return;
    const close = () => setSectionMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [sectionMenu]);
  const panelOpen = useDetailPanel((state) => state.target !== null);
  // A short move starts a drag, so a click still opens the card.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  if (tasksQuery.isError) {
    return (
      <div className="p-(--page-gutter)">
        <QueryError error={tasksQuery.error} onRetry={tasksQuery.refetch} />
      </div>
    );
  }
  if (!tasksQuery.data) return null;

  const all = tasksQuery.data.filter((task) => !isPendingDelete(pending, "task", task.id));
  const base: TaskSpot = { lifeAreaId: area?.id ?? null, projectId: project.id };
  if (group === "next7") {
    if (daysQuery.isError) {
      return (
        <div className="p-(--page-gutter)">
          <QueryError error={daysQuery.error} onRetry={daysQuery.refetch} />
        </div>
      );
    }
    if (!daysQuery.data) return null;
    return (
      <Next7Board
        view="project"
        data={{
          tasks: all.filter((task) => sectionShown(filters, task)),
          days: daysQuery.data.days,
          projects: [],
          today,
          lifeAreas: area ? [area] : [],
        }}
        tasksQueryKey={listTasksQueryKey({ query })}
        sections={project.sections}
        baseSpot={base}
        canAdd={canAdd}
        showProject={false}
        collapsePrefix={`project/${project.id}/next7`}
      />
    );
  }
  const unfiltered = tasksForView("all", all, today);
  const listed = tasksForView("all", all, today, filters.show).filter(
    (task) => taskShown(filters, task) && sectionShown(filters, task),
  );
  const tasks = openFirst(sortTasks(listed, filters.sort));
  const reorderable = filters.sort === "manual";
  const sections = project.sections;
  const columns = buildProjectColumns(tasks, sections, group, filters.subgroup).filter(
    (column) =>
      (column.marker.kind === "priority"
        ? !filters.hiddenPriorities.includes(column.marker.priority)
        : !filters.hiddenSections.includes(
            column.key === "no-section" ? "none" : column.key.slice("section-".length),
          )) &&
      (filters.show.emptyColumns || column.subgroups.some((s) => s.tasks.length > 0)),
  );
  const showFlag = group !== "priority" && filters.subgroup !== "priority";
  const onAdd = canAdd
    ? (columnKey: string, subgroupKey: string | null) =>
        openNewTask(spotFor(columnKey, subgroupKey, [], base), today)
    : undefined;

  // The drop the pointer is over now, if it would change something.
  const pendingChange = drag?.over
    ? dropChange(drag.task, drag.over.columnKey, drag.over.subgroupKey)
    : null;
  const target = pendingChange ? drag?.over : null;

  const onDragStart = ({ active }: DragStartEvent) => {
    if (String(active.id).startsWith("section-")) return;
    const data = active.data.current as { task: TaskRead; from: Spot } | undefined;
    if (data) setDrag({ task: data.task, from: data.from, over: null });
  };
  const onDragOver = ({ over }: DragOverEvent) => {
    if (!drag || !over) return;
    const overData = over.data.current as
      | { from?: Spot; columnKey?: string; subgroupKey?: string | null }
      | undefined;
    const spot: Spot | null = overData?.from
      ? overData.from
      : overData?.columnKey
        ? { columnKey: overData.columnKey, subgroupKey: overData.subgroupKey ?? null }
        : null;
    const id = (value: Spot | null) => (value ? spotId(value) : "");
    if (id(spot) !== id(drag.over)) setDrag({ ...drag, over: spot });
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (String(active.id).startsWith("section-") && over && active.id !== over.id) {
      const sectionCols = columns.filter((c) => c.key.startsWith("section-"));
      const keys = sectionCols.map((c) => c.key);
      const oldIndex = keys.indexOf(String(active.id));
      const newIndex = keys.indexOf(String(over.id));
      if (oldIndex !== -1 && newIndex !== -1) {
        const reorderedIds = arrayMove(sectionCols, oldIndex, newIndex).map((c) =>
          c.key.slice("section-".length),
        );
        void reorderSections
          .mutateAsync({ path: { project_id: project.id }, body: { section_ids: reorderedIds } })
          .then(() => queryClient.invalidateQueries({ queryKey: listProjectsQueryKey() }));
      }
      return;
    }
    const ended = drag;
    setDrag(null);
    if (!ended || !over) return;
    const overId = String(over.id);
    const overData = over.data.current as
      | { from?: Spot; columnKey?: string; subgroupKey?: string | null }
      | undefined;
    const to: Spot | null = overData?.from
      ? overData.from
      : overData?.columnKey
        ? { columnKey: overData.columnKey, subgroupKey: overData.subgroupKey ?? null }
        : null;
    if (!to) return;

    const sameSpot =
      ended.from.columnKey === to.columnKey && ended.from.subgroupKey === to.subgroupKey;
    if (sameSpot) {
      if (!reorderable || !overId.startsWith("task:")) return;
      const col = columns.find((c) => c.key === to.columnKey);
      const sub = to.subgroupKey
        ? col?.subgroups.find((s) => s.key === to.subgroupKey)
        : col?.subgroups.find((s) => !s.label);
      // In the order on screen, with each block's tasks together.
      const shown = sub?.tasks ?? col?.subgroups.flatMap((s) => s.tasks) ?? [];
      const openTasks = entryTasks(groupByBlock(shown)).filter((t) => t.status === "todo");
      const ids = openTasks.map((t) => t.id);
      const oldIndex = ids.indexOf(ended.task.id);
      const newIndex = ids.indexOf(overId.slice("task:".length));
      if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;
      const reordered = arrayMove(openTasks, oldIndex, newIndex).map((t) => t.id);
      const key = listTasksQueryKey({ query });
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<TaskRead[]>(key, (old) => {
        if (!old) return old;
        const orderMap = new Map(reordered.map((id, idx) => [id, idx]));
        return old.map((t) =>
          orderMap.has(t.id) ? { ...t, sort_order: orderMap.get(t.id) ?? t.sort_order } : t,
        );
      });
      reorder.mutate({ body: { project_id: project.id, task_ids: reordered } });
      return;
    }

    const change = dropChange(ended.task, to.columnKey, to.subgroupKey);
    if (change) void save(ended.task, change);
  };

  /** Shows the drop at once, then saves the section and the priority, each its own batch. */
  const save = async (task: TaskRead, change: DropChange) => {
    const key = listTasksQueryKey({ query });
    setFailed(null);
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<TaskRead[]>(key, (old) =>
      old?.map((item) => (item.id === task.id ? applyDropChange(item, change) : item)),
    );
    const batches: string[] = [];
    try {
      if (change.sectionId !== undefined) {
        const moved = await move.mutateAsync({
          path: { task_id: task.id },
          body: { project_id: project.id, section_id: change.sectionId },
        });
        if (moved.batch_id) batches.push(moved.batch_id);
      }
      if (change.priority !== undefined) {
        const updated = await update.mutateAsync({
          path: { task_id: task.id },
          body: { priority: change.priority },
        });
        if (updated.batch_id) batches.push(updated.batch_id);
      }
    } catch (error) {
      setFailed(error);
      await queryClient.invalidateQueries();
      return;
    }
    const last = batches.pop();
    if (last) showToast(dropMessage(task, change, sections), last, batches);
  };

  const colorOf = () => area?.color ?? null;
  const card = (task: TaskRead, containerProps?: React.ComponentPropsWithRef<"li">) => (
    <TaskCard
      key={task.id}
      task={task}
      today={today}
      areaColor={colorOf()}
      project={project}
      showFlag={showFlag}
      showProject={false}
      containerProps={containerProps}
    />
  );
  const item = (task: TaskRead, from: Spot) =>
    task.status === "todo" ? (
      <DraggableTask
        key={task.id}
        task={task}
        from={from}
        renderCard={(props) => card(task, props)}
      />
    ) : (
      card(task)
    );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={subgroupFirst}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDrag(null)}
    >
      {failed !== null && (
        <div className="px-(--page-gutter) pt-2">
          <QueryError error={failed} />
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Scroll
          direction="horizontal"
          fade={!panelOpen}
          className="board-scroll @container min-h-0 flex-1 px-(--page-gutter) pt-4"
        >
          <div className="flex h-full min-w-min gap-4">
            <SortableContext
              items={
                group === "section" && canAdd
                  ? columns.filter((c) => c.key.startsWith("section-")).map((c) => c.key)
                  : []
              }
              strategy={horizontalListSortingStrategy}
            >
              {columns.map((column) => {
                // The target column's counter shows the dragged card (+1), the source's drops it.
                const shift =
                  drag && target && target.columnKey !== drag.from.columnKey
                    ? Number(column.key === target.columnKey) -
                      Number(column.key === drag.from.columnKey)
                    : 0;
                const isEditableSection =
                  group === "section" && canAdd && column.key.startsWith("section-");
                const sectionId = isEditableSection ? column.key.slice("section-".length) : null;
                return (
                  <BoardColumn
                    key={column.key}
                    group={group}
                    column={column}
                    count={column.count + shift}
                    reorderable={reorderable}
                    sectionSortable={isEditableSection}
                    forceRename={sectionId !== null && renamingSectionId === sectionId}
                    onClearForceRename={() => setRenamingSectionId(null)}
                    target={target ?? null}
                    onAdd={onAdd}
                    onContextMenuSection={
                      sectionId !== null
                        ? (e) => {
                            e.preventDefault();
                            setSectionMenu({
                              id: sectionId,
                              title: column.title,
                              count: column.count,
                              x: e.clientX,
                              y: e.clientY,
                            });
                          }
                        : undefined
                    }
                    onRenameSection={
                      sectionId !== null
                        ? (title: string) => {
                            void renameSection
                              .mutateAsync({
                                path: { section_id: sectionId },
                                body: { title },
                              })
                              .then(() =>
                                queryClient.invalidateQueries({ queryKey: listProjectsQueryKey() }),
                              );
                          }
                        : undefined
                    }
                    renderItem={item}
                    today={today}
                  />
                );
              })}
            </SortableContext>
            {group === "section" && canAdd && (
              <AddSectionColumn
                onCreate={async (title) => {
                  await createSection.mutateAsync({
                    path: { project_id: project.id },
                    body: { title },
                  });
                  await queryClient.invalidateQueries({ queryKey: listProjectsQueryKey() });
                }}
              />
            )}
          </div>
        </Scroll>
        {tasks.length === 0 &&
          (unfiltered.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
              <p className="type-body text-(--text-secondary)">No tasks yet.</p>
            </div>
          ) : (
            <NoMatch onClear={clearFilters} />
          ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {drag && (
          <ul className="w-[260px] cursor-grabbing rounded-(--radius-8) shadow-(--effect-overlay)">
            {card(drag.task)}
          </ul>
        )}
      </DragOverlay>
      {sectionMenu && (
        <div
          role="menu"
          aria-label={`Section actions for ${sectionMenu.title}`}
          style={{ left: sectionMenu.x, top: sectionMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-50 min-w-[168px] rounded-(--radius-10) border border-(--border-default) bg-(--bg-surface) p-1 shadow-(--effect-overlay)"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setRenamingSectionId(sectionMenu.id);
              setSectionMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-(--radius-6) px-2.5 py-1.5 text-left type-body text-(--text-primary) hover:bg-(--bg-hover)"
          >
            <Pencil aria-hidden className="size-3.5 text-(--text-tertiary)" />
            <span>Rename section</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setDeletingSection({
                id: sectionMenu.id,
                title: sectionMenu.title,
                count: sectionMenu.count,
              });
              setSectionMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-(--radius-6) px-2.5 py-1.5 text-left type-body text-(--text-danger) hover:bg-(--bg-hover)"
          >
            <Trash2 aria-hidden className="size-3.5" />
            <span>Delete section</span>
          </button>
        </div>
      )}
      {deletingSection && (
        <ConfirmDialog
          title={`Delete “${deletingSection.title}”?`}
          action="Delete section"
          tone="purge"
          groups={[]}
          choice={
            deletingSection.count > 0 ? (
              <p className="type-body text-(--text-secondary)">
                Its tasks stay in the project under No section.
              </p>
            ) : undefined
          }
          onConfirm={async () => {
            await removeSection.mutateAsync({ path: { section_id: deletingSection.id } });
            await queryClient.invalidateQueries();
          }}
          onClose={() => setDeletingSection(null)}
        />
      )}
    </DndContext>
  );
}

function BoardColumn({
  group,
  column,
  count,
  reorderable,
  sectionSortable,
  forceRename,
  onClearForceRename,
  target,
  onAdd,
  onContextMenuSection,
  onRenameSection,
  renderItem,
  today,
}: {
  group: string;
  column: Column;
  count: number;
  reorderable: boolean;
  sectionSortable: boolean;
  forceRename: boolean;
  onClearForceRename: () => void;
  target: Spot | null;
  onAdd?: (columnKey: string, subgroupKey: string | null) => void;
  onContextMenuSection?: (e: React.MouseEvent<HTMLElement>) => void;
  onRenameSection?: (title: string) => void;
  renderItem: (task: TaskRead, from: Spot) => ReactNode;
  today: string;
}) {
  const spot: Spot = { columnKey: column.key, subgroupKey: null };
  const { setNodeRef } = useDroppable({ id: spotId(spot), data: spot });
  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: column.key,
    disabled: !sectionSortable,
  });
  const headingId = `project-column-${column.key}`;
  const isTarget = target?.columnKey === column.key;
  const [editingTitle, setEditingTitle] = useState<string | null>(null);

  useEffect(() => {
    if (forceRename) {
      setEditingTitle(column.title);
      onClearForceRename();
    }
  }, [forceRename, column.title, onClearForceRename]);

  const commitTitle = () => {
    if (editingTitle === null) return;
    const next = editingTitle.trim();
    setEditingTitle(null);
    if (next && next !== column.title && onRenameSection) {
      onRenameSection(next);
    }
  };

  return (
    <section
      ref={setSortableRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      aria-labelledby={headingId}
      className={`board-column flex min-h-0 min-w-[200px] flex-[0_0_calc((100cqw_-_68px)/5.25)] flex-col ${
        isDragging ? "z-10 opacity-60" : ""
      }`}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click opens section actions menu */}
      <header
        onContextMenu={onContextMenuSection}
        {...(sectionSortable && editingTitle === null ? attributes : {})}
        {...(sectionSortable && editingTitle === null ? listeners : {})}
        className={`flex h-7 shrink-0 items-center gap-2 ${
          sectionSortable && editingTitle === null ? "cursor-grab active:cursor-grabbing" : ""
        }`}
      >
        <MarkerSquare marker={column.marker} size="column" />
        {editingTitle !== null ? (
          <input
            ref={(el) => el?.focus()}
            aria-label={`Rename section ${column.title}`}
            value={editingTitle}
            onChange={(e) => setEditingTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitTitle();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditingTitle(null);
              }
            }}
            className="min-w-0 flex-1 rounded-(--radius-6) border border-(--color-brand-500) bg-(--bg-surface) px-1.5 py-0.5 text-base leading-6 font-semibold text-(--text-primary) outline-none"
          />
        ) : (
          <h2
            id={headingId}
            onDoubleClick={onRenameSection ? () => setEditingTitle(column.title) : undefined}
            title={
              onRenameSection
                ? "Drag to reorder · Double-click to rename · Right-click for actions"
                : undefined
            }
            className={`truncate text-base leading-6 font-semibold text-(--text-primary) ${
              onRenameSection ? "cursor-text" : ""
            }`}
          >
            {column.title}
          </h2>
        )}
        <Counter count={count} />
        {onAdd && (
          <div className="ml-auto flex items-center gap-0.5">
            <AddButton
              label={`New task in ${column.title}`}
              onPress={() => onAdd(column.key, null)}
            />
          </div>
        )}
      </header>
      <Scroll
        ref={setNodeRef}
        data-drop-target={column.key}
        className="mt-3.5 flex min-h-0 flex-1 flex-col gap-1.5 pb-6"
      >
        {column.subgroups.map((subgroup) =>
          subgroup.label ? (
            <SubgroupDrop
              key={subgroup.key}
              group={group}
              column={column}
              subgroup={subgroup}
              reorderable={reorderable}
              isTarget={isTarget && target?.subgroupKey === subgroup.key}
              onAdd={onAdd && (() => onAdd(column.key, subgroup.key))}
              renderItem={renderItem}
              today={today}
            />
          ) : (
            <TaskList
              key={subgroup.key}
              tasks={subgroup.tasks}
              reorderable={reorderable}
              today={today}
              renderTask={(task) => renderItem(task, spot)}
            />
          ),
        )}
        {isTarget && target?.subgroupKey === null && <DropSlot />}
      </Scroll>
    </section>
  );
}

function AddSectionColumn({ onCreate }: { onCreate: (title: string) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const submit = async () => {
    const trimmed = title.trim();
    setAdding(false);
    setTitle("");
    if (trimmed) await onCreate(trimmed);
  };
  return (
    <div className="flex min-w-[200px] flex-[0_0_calc((100cqw_-_68px)/5.25)] flex-col">
      {adding ? (
        <input
          ref={(el) => el?.focus()}
          aria-label="New section title"
          placeholder="Section name…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void submit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setAdding(false);
              setTitle("");
            }
          }}
          className="h-7 rounded-(--radius-6) border border-(--color-brand-500) bg-(--bg-surface) px-2 text-base leading-6 font-semibold text-(--text-primary) outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex h-7 items-center gap-1.5 rounded-(--radius-6) px-2 type-body font-medium text-(--text-tertiary) hover:bg-(--bg-hover) hover:text-(--text-primary)"
        >
          <Plus aria-hidden className="size-4" />
          <span>Add section</span>
        </button>
      )}
    </div>
  );
}

/** A subgroup that takes drops: they set its property as well as the column's. */
function SubgroupDrop({
  group,
  column,
  subgroup,
  reorderable,
  isTarget,
  onAdd,
  renderItem,
  today,
}: {
  group: string;
  column: Column;
  subgroup: Subgroup;
  reorderable: boolean;
  isTarget: boolean;
  onAdd?: () => void;
  renderItem: (task: TaskRead, from: Spot) => ReactNode;
  today: string;
}) {
  const spot: Spot = { columnKey: column.key, subgroupKey: subgroup.key };
  const { setNodeRef } = useDroppable({ id: spotId(spot), data: spot });
  return (
    <div ref={setNodeRef} data-drop-target={`${column.key}/${subgroup.key}`}>
      <SubgroupBlock
        collapseKey={`project/${group}/${column.key}/${subgroup.key}`}
        subgroup={subgroup}
        onAdd={onAdd}
      >
        <TaskList
          tasks={subgroup.tasks}
          reorderable={reorderable}
          today={today}
          renderTask={(task) => renderItem(task, spot)}
        >
          {isTarget && <DropSlot />}
        </TaskList>
      </SubgroupBlock>
    </div>
  );
}

/** A list of cards, each block's tasks inside its card; dragging follows the order shown. */
function TaskList({
  tasks,
  reorderable,
  today,
  renderTask,
  children,
}: {
  tasks: TaskRead[];
  reorderable: boolean;
  today: string;
  renderTask: (task: TaskRead) => ReactNode;
  children?: ReactNode;
}) {
  const entries = groupByBlock(tasks);
  return (
    <SortableContext
      items={entryTasks(entries)
        .filter((t) => t.status === "todo")
        .map((t) => `task:${t.id}`)}
      strategy={reorderable ? verticalListSortingStrategy : noShift}
    >
      <ul className="flex flex-col gap-1.5">
        <BlockEntries entries={entries} today={today} renderTask={renderTask} />
        {children}
      </ul>
    </SortableContext>
  );
}

/** The drop spot: a dashed outline (dashed borders mean drag-and-drop only). */
function DropSlot() {
  return (
    <li
      aria-hidden
      className="h-14 shrink-0 list-none rounded-(--radius-8) border-[1.5px] border-dashed border-(--color-brand-500) bg-(--bg-surface)"
    />
  );
}

/** An open task's card that can be dragged or sorted; while it is, its own spot shows as a dashed slot. */
function DraggableTask({
  task,
  from,
  renderCard,
}: {
  task: TaskRead;
  from: Spot;
  renderCard: (containerProps: React.ComponentPropsWithRef<"li">) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `task:${task.id}`,
    data: { task, from },
  });
  const { role: _role, tabIndex: _tabIndex, ...handle } = attributes;
  const style = { transform: CSS.Translate.toString(transform), transition };
  if (isDragging) {
    return (
      <li
        ref={setNodeRef}
        style={style}
        aria-hidden
        className="h-14 shrink-0 rounded-(--radius-8) border-[1.5px] border-dashed border-(--color-neutral-300) bg-(--bg-surface)"
      />
    );
  }
  return renderCard({ ref: setNodeRef, style, ...handle, ...listeners });
}
