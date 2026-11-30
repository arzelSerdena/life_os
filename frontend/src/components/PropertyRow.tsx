import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** One property in a detail grid: a muted icon and label on the left, its value on the right. */
export function PropertyRow({
  icon: Icon,
  label,
  children,
}: {
  icon?: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-8 grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
      <span className="flex items-center gap-1.5 type-meta text-(--text-tertiary)">
        {Icon && <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />}
        {label}
      </span>
      <div className="min-w-0 type-body text-(--text-primary)">{children}</div>
    </div>
  );
}
