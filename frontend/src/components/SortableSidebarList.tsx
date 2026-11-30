import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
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
import { type HTMLAttributes, type ReactNode, useRef, useState } from "react";

/** Spread on the part of a row that picks it up (its own link, not rows nested under it). */
export type DragHandleProps = HTMLAttributes<HTMLElement>;

/**
 * Sidebar rows that drag into a new order (a 4 px move lifts one; Space lifts it from the
 * keyboard, Enter still opens it). The dragged row leaves a dashed drop spot behind.
 */
export function SortableSidebarList<T extends { id: string }>({
  items,
  dropSpotTestId,
  onReorder,
  renderItem,
  renderOverlay,
}: {
  items: T[];
  dropSpotTestId: string;
  onReorder: (ids: string[]) => void;
  renderItem: (item: T, handle: DragHandleProps) => ReactNode;
  /** What follows the pointer while a row is dragged. */
  renderOverlay: (item: T) => ReactNode;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  // A drop ends with a click on the row under the pointer, which shouldn't open it.
  const justDropped = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space"] },
    }),
  );

  const onDragStart = ({ active }: DragStartEvent) => setDragging(String(active.id));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    justDropped.current = true;
    setTimeout(() => {
      justDropped.current = false;
    });
    if (!over || active.id === over.id) return;
    const ids = items.map((item) => item.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(ids, from, to));
  };
  const lifted = items.find((item) => item.id === dragging);

  return (
    <div
      className="flex flex-col gap-0.5"
      onClickCapture={(event) => {
        if (justDropped.current) event.preventDefault();
      }}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragging(null)}
      >
        <SortableContext
          items={items.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          {items.map((item) => (
            <SortableRow
              key={item.id}
              id={item.id}
              dropSpotTestId={dropSpotTestId}
              render={(handle) => renderItem(item, handle)}
            />
          ))}
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {lifted && (
            <div className="cursor-grabbing rounded-(--radius-6) bg-(--bg-surface) shadow-(--effect-overlay)">
              {renderOverlay(lifted)}
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function SortableRow({
  id,
  dropSpotTestId,
  render,
}: {
  id: string;
  dropSpotTestId: string;
  render: (handle: DragHandleProps) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const style = { transform: CSS.Transform.toString(transform), transition };
  if (isDragging) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        data-testid={dropSpotTestId}
        className="h-(--sidebar-item-height) rounded-(--radius-6) border-[1.5px] border-dashed border-(--color-neutral-300)"
      />
    );
  }
  // The link inside gets focus (Space lifts the row from there), so the wrapper is neither
  // a button nor a second tab stop.
  const { role: _role, tabIndex: _tabIndex, ...handle } = attributes;
  return (
    <div ref={setNodeRef} style={style}>
      {render({ ...handle, ...listeners } as DragHandleProps)}
    </div>
  );
}
