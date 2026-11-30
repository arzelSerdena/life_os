import { Plus } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import type { LifeAreaRead, ProjectRead } from "../../client/types.gen";
import { Scroll } from "../../components/Scroll";
import { canUsePageKey } from "../../keyboard";
import type { Column } from "./board";
import { TaskRow } from "./TaskRow";

/** Moves focus between rows, and runs a row's own controls, from the keyboard. */
export function onListKey(event: KeyboardEvent<HTMLElement>) {
  if (!canUsePageKey(event.nativeEvent)) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-task-row]")];
  const row = (event.target as HTMLElement).closest<HTMLElement>("[data-task-row]");
  const index = row ? rows.indexOf(row) : -1;
  const key = event.key.toLowerCase();
  const focusAt = (next: number) => {
    const target = rows[Math.max(0, Math.min(rows.length - 1, next))];
    if (!target) return;
    event.preventDefault();
    target.focus();
    target.scrollIntoView?.({ block: "nearest" });
  };
  if (key === "j" || key === "arrowdown") return focusAt(index + 1);
  if (key === "k" || key === "arrowup") return focusAt(index < 0 ? 0 : index - 1);
  if (!row || event.target !== row) return;
  const press = (selector: string) => {
    const control = row.querySelector<HTMLElement>(selector);
    if (!control) return;
    event.preventDefault();
    control.click();
  };
  if (key === " ") return press('input[type="checkbox"]');
  if (key === "enter") return press("[data-stretched]");
  const trigger = (name: string) =>
    `[data-triage="${name}"] button, [data-triage="${name}"] [role="button"]`;
  if (key === "p") return press(trigger("priority"));
  if (key === "d") return press(trigger("date"));
  if (key === "m") return press('[data-triage="move"]');
}

/**
 * A Tasks view as a list: each column of the board becomes a section with compact rows,
 * and an inline + Add task at its end.
 */
export function TaskList({
  columns,
  today,
  lifeAreas,
  projects,
  areaColor,
  onAdd,
  footer,
}: {
  columns: Column[];
  today: string;
  lifeAreas: readonly LifeAreaRead[];
  projects: readonly ProjectRead[];
  areaColor: (lifeAreaId: number | null) => string | null;
  onAdd?: (columnKey: string, subgroupKey: string | null) => void;
  footer?: ReactNode;
}) {
  return (
    <Scroll className="min-h-0 flex-1 px-(--page-gutter) pt-4 pb-(--page-gutter)">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: keys move between the rows inside */}
      <div onKeyDown={onListKey} className="flex max-w-3xl flex-col gap-5">
        {columns.map((column) => {
          const tasks = column.subgroups.flatMap((subgroup) => subgroup.tasks);
          return (
            <section key={column.key} aria-label={column.title}>
              <h2 className="mb-1 flex items-center gap-2 px-2 type-meta font-semibold text-(--text-tertiary)">
                {column.title}
                <span className="tabular-nums">{column.count}</span>
              </h2>
              <ul className="flex flex-col border-t border-(--border-default)/70">
                {tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    today={today}
                    areaColor={areaColor(task.life_area_id)}
                    lifeAreas={lifeAreas}
                    projects={projects}
                  />
                ))}
              </ul>
              {onAdd && (
                <button
                  type="button"
                  onClick={() => onAdd(column.key, column.subgroups[0]?.key ?? null)}
                  className="mt-1 flex h-8 items-center gap-1.5 rounded-(--radius-6) px-2 type-meta text-(--text-tertiary) outline-none hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
                >
                  <Plus aria-hidden className="size-3.5" />
                  Add task
                </button>
              )}
            </section>
          );
        })}
        {footer}
      </div>
    </Scroll>
  );
}
