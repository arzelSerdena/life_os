import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "brand" | "danger" | "area";

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-(--bg-hover) text-(--text-secondary)",
  brand: "bg-brand-50 text-brand-700",
  danger: "bg-(--danger-bg) text-(--text-danger)",
  // Inside a data-area element: the area's tint and text.
  area: "bg-(--area-tint-active) text-(--area-text)",
};

/** A small rounded label: a status, a count, a tag. */
export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex h-5 items-center gap-1 rounded-full px-2 type-tag font-medium whitespace-nowrap tabular-nums ${TONES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
