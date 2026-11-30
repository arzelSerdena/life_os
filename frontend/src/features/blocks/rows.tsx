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
import { GripVertical } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

/** A list whose rows are dragged into order by their grip; `onReorder` gets the new ids. */
export function SortableRows<T extends { id: string }>({
  label,
  items,
  onReorder,
  renderRow,
}: {
  label: string;
  items: readonly T[];
  onReorder: (ids: string[]) => void;
  renderRow: (item: T, grip: ReactNode) => ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = items.map((item) => item.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) onReorder(arrayMove(ids, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
        <ul aria-label={label} className="flex flex-col">
          {items.map((item) => (
            <SortableRow key={item.id} id={item.id} name={rowName(item)}>
              {(grip) => renderRow(item, grip)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function rowName(item: { id: string }): string {
  const named = item as { title?: string; name?: string };
  return named.title ?? named.name ?? `item ${item.id}`;
}

function SortableRow({
  id,
  name,
  children,
}: {
  id: string;
  name: string;
  children: (grip: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const grip = (
    <button
      type="button"
      aria-label={`Move ${name}`}
      className="grid size-5 shrink-0 cursor-grab place-items-center rounded-(--radius-4) text-(--color-neutral-400) outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring) active:cursor-grabbing"
      {...attributes}
      {...listeners}
    >
      <GripVertical aria-hidden className="size-3" strokeWidth={2} />
    </button>
  );
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={
        isDragging
          ? "relative z-10 rounded-(--radius-6) bg-(--bg-surface) shadow-(--effect-overlay)"
          : ""
      }
    >
      {children(grip)}
    </li>
  );
}

/**
 * Text edited in place: saved on Enter or when focus leaves, put back on Escape. Saving the
 * same or an empty value changes nothing.
 */
export function InlineText({
  label,
  value,
  maxLength = 200,
  className = "",
  onSave,
}: {
  label: string;
  value: string;
  maxLength?: number;
  className?: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next && next !== value) onSave(next);
    else setDraft(value);
  };
  return (
    <input
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.stopPropagation();
          setDraft(value);
          requestAnimationFrame(() => event.currentTarget?.blur());
        }
      }}
      className={`h-7 min-w-0 rounded-(--radius-6) border border-transparent bg-transparent px-1.5 type-body text-(--text-primary) outline-none hover:border-(--border-default) focus:border-(--color-brand-600) focus:bg-(--bg-surface) ${className}`}
    />
  );
}

/** A small text button in a row, such as Restore or Delete. */
export function RowAction({
  onPress,
  tone = "default",
  children,
}: {
  onPress: () => void;
  tone?: "default" | "danger";
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      className={`h-6 shrink-0 rounded-(--radius-6) px-2 text-xs font-medium outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring) ${
        tone === "danger"
          ? "text-(--text-danger)"
          : "text-(--text-secondary) hover:text-(--text-primary)"
      }`}
    >
      {children}
    </button>
  );
}

/** The faint label over a group of rows, such as ARCHIVED. */
export function RowsHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="px-4 pt-3 pb-1 type-label tracking-[0.04em] text-(--text-tertiary) uppercase">
      {children}
    </h3>
  );
}

/** What a list shows with nothing in it. */
export function RowsEmpty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-3 type-meta text-(--text-tertiary)">{children}</p>;
}
