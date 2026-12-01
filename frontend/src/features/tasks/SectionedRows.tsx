import { useVirtualizer } from "@tanstack/react-virtual";
import type { ReactNode } from "react";
import type { TaskRead } from "../../client/types.gen";
import { onListKey } from "./TaskList";
import { VIRTUALIZE_AT } from "./table";

export type RowSection = {
  key: string;
  title: string;
  count: number;
  tasks: readonly TaskRead[];
  /** Drawn under the section's rows, such as its + Add task. */
  footer?: ReactNode;
};

const HEADER_HEIGHT = 28;
const ROW_HEIGHT = 40;
const FOOTER_HEIGHT = 36;
const SECTION_GAP = 20;

type Item =
  | { kind: "header"; key: string; section: RowSection; first: boolean }
  | { kind: "row"; key: string; task: TaskRead }
  | { kind: "footer"; key: string; section: RowSection };

/** The sections as one flat list of headers, rows and footers, for the virtualizer. */
export function flattenSections(sections: readonly RowSection[]): Item[] {
  return sections.flatMap((section, index) => [
    { kind: "header" as const, key: `h-${section.key}`, section, first: index === 0 },
    ...section.tasks.map((task) => ({ kind: "row" as const, key: task.id, task })),
    ...(section.footer ? [{ kind: "footer" as const, key: `f-${section.key}`, section }] : []),
  ]);
}

function itemHeight(item: Item): number {
  if (item.kind === "row") return ROW_HEIGHT;
  if (item.kind === "footer") return FOOTER_HEIGHT;
  return HEADER_HEIGHT + (item.first ? 0 : SECTION_GAP);
}

function SectionTitle({ section }: { section: RowSection }) {
  return (
    <h2 className="mb-1 flex items-center gap-2 px-2 type-meta font-semibold text-(--text-tertiary)">
      {section.title}
      <span className="tabular-nums">{section.count}</span>
    </h2>
  );
}

/**
 * Task rows grouped under section titles. With `VIRTUALIZE_AT` rows or more, only the rows
 * on screen are in the page (the scroller is `scroller`); shorter lists render in full.
 */
export function SectionedRows({
  sections,
  scroller,
  renderRow,
  after,
}: {
  sections: readonly RowSection[];
  /** The scrolling element, as state (a callback ref), so the rows render once it exists:
   * a ref object would still be empty when this child's effects first run. */
  scroller: HTMLElement | null;
  renderRow: (task: TaskRead) => ReactNode;
  /** Drawn after the last section. */
  after?: ReactNode;
}) {
  const items = flattenSections(sections);
  const rowCount = sections.reduce((sum, section) => sum + section.tasks.length, 0);
  const virtual = rowCount >= VIRTUALIZE_AT;
  const virtualizer = useVirtualizer({
    count: items.length,
    enabled: virtual,
    getScrollElement: () => scroller,
    estimateSize: (index) => (items[index] ? itemHeight(items[index]) : ROW_HEIGHT),
    getItemKey: (index) => items[index]?.key ?? index,
    overscan: 12,
  });

  if (!virtual) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: keys move between the rows inside
      <div onKeyDown={onListKey} className="flex max-w-3xl flex-col gap-5">
        {sections.map((section) => (
          <section key={section.key} aria-label={section.title}>
            <SectionTitle section={section} />
            <ul className="flex flex-col border-t border-(--border-default)/70">
              {section.tasks.map(renderRow)}
            </ul>
            {section.footer}
          </section>
        ))}
        {after}
      </div>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keys move between the rows inside
    <div onKeyDown={onListKey} className="max-w-3xl">
      <ul aria-label="Tasks" className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((virtualItem) => {
          const item = items[virtualItem.index];
          if (!item) return null;
          const style = {
            position: "absolute" as const,
            top: 0,
            left: 0,
            width: "100%",
            height: virtualItem.size,
            transform: `translateY(${virtualItem.start}px)`,
          };
          if (item.kind === "row") {
            // The row is an <li>; a wrapper keeps the list's own markup valid.
            return (
              <li key={item.key} style={style} className="list-none">
                <ul>{renderRow(item.task)}</ul>
              </li>
            );
          }
          return (
            <li
              key={item.key}
              style={style}
              className={`list-none ${
                item.kind === "header"
                  ? `flex flex-col justify-end border-b border-(--border-default)/70 ${item.first ? "" : "pt-5"}`
                  : ""
              }`}
            >
              {item.kind === "header" ? (
                <SectionTitle section={item.section} />
              ) : (
                item.section.footer
              )}
            </li>
          );
        })}
      </ul>
      {after}
    </div>
  );
}
