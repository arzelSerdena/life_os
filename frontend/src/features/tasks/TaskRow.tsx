import { useMutation } from "@tanstack/react-query";
import { CalendarDays, Flag, FolderInput, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  completeTaskMutation,
  moveTaskMutation,
  reopenTaskMutation,
} from "../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { EntityCheckbox } from "../../components/EntityCheckbox";
import { useChangeToast } from "../../stores/changeToastStore";
import { PanelLink } from "../detail-panel/PanelLink";
import { shortDate } from "../life-areas/overview/format";
import { areaDataAttribute } from "../life-areas/palette";
import { MenuChip } from "../pickers/chips";
import { DateChip } from "../pickers/DatePicker";
import { OwnerCrumb } from "../pickers/OwnerPicker";
import { TagPills } from "../tags/TagPills";
import { isOverdue } from "./board";
import { formatEstimate } from "./table";
import { useTaskUpdate } from "./useTaskUpdate";

/** How long a checked-off row stays, ticked and struck through, before it moves. */
export const SETTLE_MS = 180;

const PRIORITY_OPTIONS = [
  { id: "high", label: "High" },
  { id: "medium", label: "Medium" },
  { id: "low", label: "Low" },
  { id: "none", label: "None" },
] as const;
type Priority = (typeof PRIORITY_OPTIONS)[number]["id"];

/**
 * A compact one-line task row (36–40 px): checkbox, title (click opens the panel,
 * double-click renames it in place), and its date, priority and owner as small pickers that
 * show when set, or on hover and focus. The row is a keyboard stop for `TaskList`'s keys:
 * J/K or ↑/↓ move, Space completes, Enter opens, P/D/M open the priority, date and move
 * pickers.
 */
export function TaskRow({
  task,
  today,
  areaColor,
  lifeAreas,
  projects,
  showOwner = true,
}: {
  task: TaskRead;
  today: string;
  areaColor: string | null;
  lifeAreas: readonly LifeAreaRead[];
  projects: readonly ProjectRead[];
  /** Hidden where the owner is already the group (an area's or project's list). */
  showOwner?: boolean;
}) {
  const showToast = useChangeToast((state) => state.show);
  const complete = useMutation({
    ...completeTaskMutation(),
    onSuccess: (change) => showToast(`Completed “${task.title}”`, change.batch_id ?? null),
  });
  const reopen = useMutation(reopenTaskMutation());
  const update = useTaskUpdate();
  const move = useMutation({
    ...moveTaskMutation(),
    onSuccess: (change) => change.batch_id && showToast(`Moved “${task.title}”`, change.batch_id),
  });
  const [settling, setSettling] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);

  const done = task.status === "done" || settling;
  const isOpen = task.status === "todo";
  const date = task.scheduled_date ?? task.due_date;
  const late = isOverdue(task, today);
  const path = { task_id: task.id };
  const project = projects.find((p) => p.id === task.project_id);
  const area = lifeAreas.find((a) => a.id === task.life_area_id);

  const toggle = () => {
    if (task.status === "done") {
      reopen.mutate({ path });
      return;
    }
    // A brief tick and strike-through before the row moves away.
    setSettling(true);
    settle.current = setTimeout(() => {
      complete.mutate({ path }, { onSettled: () => setSettling(false) });
    }, SETTLE_MS);
  };

  const hidden = "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";
  return (
    <li
      data-task-row={task.id}
      data-area={areaDataAttribute(areaColor)}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the row is a keyboard stop for list keys
      tabIndex={0}
      aria-label={task.title}
      className="group relative flex h-10 items-center gap-2.5 border-b border-(--border-default)/70 px-2 outline-none transition-colors duration-100 hover:bg-(--bg-hover) focus-visible:bg-(--bg-hover) focus-visible:shadow-[inset_2px_0_0_var(--focus-ring)]"
    >
      <EntityCheckbox
        checked={done}
        label={task.status === "done" ? `Reopen ${task.title}` : `Complete ${task.title}`}
        onChange={toggle}
        disabled={task.status === "cancelled"}
        className="relative z-10"
      />
      {renaming ? (
        <RenameField
          title={task.title}
          onDone={(title) => {
            setRenaming(false);
            if (title && title !== task.title) update.mutate({ path, body: { title } });
          }}
        />
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for renaming; the panel's title is the keyboard way
        <span className="flex min-w-0 flex-1" onDoubleClick={() => isOpen && setRenaming(true)}>
          <PanelLink
            target={{ kind: "task", id: task.id }}
            stretched
            className={`min-w-0 truncate type-body transition-colors duration-150 ${
              done ? "text-(--text-tertiary) line-through" : "text-(--text-primary)"
            }`}
          >
            {task.title}
          </PanelLink>
        </span>
      )}
      <TagPills tags={task.tags ?? []} className="shrink-0" />
      {(task.attachment_count ?? 0) > 0 && (
        <Paperclip
          role="img"
          aria-label="Has files"
          className="size-3 shrink-0 text-(--text-tertiary)"
          strokeWidth={2}
        />
      )}
      {isOpen && task.estimate_minutes != null && (
        <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">
          <span className="sr-only">Estimate </span>
          {formatEstimate(task.estimate_minutes)}
        </span>
      )}
      {isOpen && (
        <div className="relative z-10 flex shrink-0 items-center gap-1">
          {showOwner && (
            <span className={area || project ? "" : hidden}>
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
                  className="flex max-w-[140px] items-center gap-1 type-meta text-(--text-tertiary)"
                >
                  <FolderInput aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{project?.title ?? area?.title ?? "Inbox"}</span>
                </span>
              </OwnerCrumb>
            </span>
          )}
          <span data-triage="priority" className={task.priority !== "none" ? "" : hidden}>
            <MenuChip<Priority>
              icon={Flag}
              label="Priority"
              tone={
                task.priority === "high" ? "danger" : task.priority === "none" ? "ghost" : "default"
              }
              value={task.priority}
              options={[...PRIORITY_OPTIONS]}
              onChange={(priority) => update.mutate({ path, body: { priority } })}
            >
              {task.priority === "none"
                ? "Priority"
                : PRIORITY_OPTIONS.find((p) => p.id === task.priority)?.label}
            </MenuChip>
          </span>
          <span data-triage="date" className={date ? "" : hidden}>
            <DateChip
              icon={CalendarDays}
              label="Date"
              tone={late ? "danger" : date ? "default" : "ghost"}
              value={task.scheduled_date}
              today={today}
              clearLabel="No date"
              onChange={(scheduled_date) =>
                update.mutate({
                  path,
                  body: scheduled_date
                    ? { scheduled_date }
                    : { scheduled_date, scheduled_time: null, scheduled_end_time: null },
                })
              }
            >
              <span className="tabular-nums">{date ? shortDate(date) : "Date"}</span>
            </DateChip>
          </span>
        </div>
      )}
    </li>
  );
}

/** An in-place title input: Enter or leaving saves, Escape keeps the old title. */
export function RenameField({ title, onDone }: { title: string; onDone: (title: string) => void }) {
  const [value, setValue] = useState(title);
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: renaming starts typing at once
      autoFocus
      aria-label="Task title"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => onDone(value.trim())}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") onDone(value.trim());
        if (event.key === "Escape") onDone(title);
      }}
      className="relative z-10 h-7 min-w-0 flex-1 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 type-body text-(--text-primary) outline-none focus:border-(--color-brand-600)"
    />
  );
}
