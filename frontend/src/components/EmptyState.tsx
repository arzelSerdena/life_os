import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A calm one-line empty state, with an optional icon and action. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className = "",
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={`flex flex-col items-center gap-2 px-4 py-8 text-center ${className}`}
    >
      {Icon && <Icon aria-hidden className="size-5 text-(--text-tertiary)" strokeWidth={1.75} />}
      <p className="type-body font-medium text-(--text-secondary)">{title}</p>
      {description && <p className="type-meta text-(--text-tertiary)">{description}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}
