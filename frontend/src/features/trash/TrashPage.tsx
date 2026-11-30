import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  CircleCheck,
  Folder,
  Gauge,
  type LucideIcon,
  Repeat,
  RotateCcw,
  Search,
  Shapes,
  Sun,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import {
  deleteForeverMutation,
  emptyTrashMutation,
  listTrashOptions,
  restoreFromTrashMutation,
} from "../../client/@tanstack/react-query.gen";
import type { TrashEntryRead } from "../../client/types.gen";
import { EmptyState } from "../../components/EmptyState";
import { PageHeader } from "../../components/PageHeader";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SkeletonRows } from "../../components/Skeleton";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { OptionChoice } from "../deleting/deleteDialogs";
import { plural } from "../life-areas/overview/format";

type Kind = TrashEntryRead["kind"];
type RestoreMode = "restore_with_parent" | "restore_to_inbox";

const KINDS: Record<Kind, { label: string; icon: LucideIcon }> = {
  life_area: { label: "Life area", icon: Shapes },
  project: { label: "Project", icon: Folder },
  routine: { label: "Routine", icon: Sun },
  task_template: { label: "Recurring task", icon: Repeat },
  event: { label: "Event", icon: CalendarDays },
  metric: { label: "Metric", icon: Gauge },
  routine_step: { label: "Routine step", icon: Sun },
  task: { label: "Task", icon: CircleCheck },
};

/** "Project · with 4 items · Expires in 12 days". */
export function trashMeta(entry: TrashEntryRead): string {
  const days = entry.expires_in_days;
  const expires = days <= 0 ? "Deleted for good today" : `Expires in ${plural(days, "day")}`;
  return [
    KINDS[entry.kind].label,
    entry.with_items > 0 ? `with ${plural(entry.with_items, "item")}` : null,
    entry.parent?.in_trash ? `${entry.parent.title} is in the Trash too` : null,
    expires,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Whether restoring asks: with its parent, or alone into the Inbox. A routine step comes
 * back with its routine and a metric with its owner, so they never ask. */
function asksWhere(entry: TrashEntryRead): boolean {
  if (!entry.parent?.in_trash) return false;
  if (entry.kind === "metric") return false;
  return !(entry.kind === "routine_step" && entry.parent.kind === "routine");
}

/**
 * The Trash: everything deleted in the last 30 days, one row per delete, newest first.
 * Restore brings back the item and what went with it; Delete forever and Empty trash
 * can't be undone.
 */
export function TrashPage() {
  const [query, setQuery] = useState("");
  const trash = useQuery(listTrashOptions({ query: query.trim() ? { q: query.trim() } : {} }));
  const showToast = useChangeToast((state) => state.show);
  const restore = useMutation(restoreFromTrashMutation());
  const purge = useMutation(deleteForeverMutation());
  const [restoring, setRestoring] = useState<TrashEntryRead | null>(null);
  const [purging, setPurging] = useState<TrashEntryRead | "all" | null>(null);
  const entries = trash.data?.entries ?? [];
  const error = restore.error ?? purge.error;

  const doRestore = (entry: TrashEntryRead, mode: RestoreMode = "restore_with_parent") =>
    restore.mutateAsync(
      { path: { kind: entry.kind, item_id: entry.id }, query: { mode } },
      {
        onSuccess: (change) =>
          showToast(
            mode === "restore_to_inbox"
              ? `Restored “${entry.title}” to the Inbox`
              : `Restored “${entry.title}”`,
            change.batch_id,
          ),
      },
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Trash"
        marker={<Trash2 aria-hidden className="size-[18px] text-(--text-tertiary)" />}
        description="Deleted items stay here for 30 days, then they’re deleted for good."
        actions={
          entries.length > 0 && !query ? (
            <Button size="sm" variant="danger" onPress={() => setPurging("all")}>
              Empty trash
            </Button>
          ) : undefined
        }
      />
      <div className="px-(--page-gutter) pt-4">
        <label className="flex h-8 max-w-[360px] items-center gap-2 rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface) px-2.5 focus-within:ring-2 focus-within:ring-(--focus-ring)">
          <Search aria-hidden className="size-4 shrink-0 text-(--text-tertiary)" />
          <input
            type="search"
            aria-label="Search the Trash"
            placeholder="Search the Trash"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent type-body text-(--text-primary) outline-none placeholder:text-(--text-muted)"
          />
        </label>
      </div>
      <Scroll className="flex min-h-0 flex-1 flex-col px-(--page-gutter) pt-3 pb-(--page-gutter)">
        {trash.isPending ? (
          <SkeletonRows rows={4} label="Loading the Trash" />
        ) : trash.isError ? (
          <QueryError error={trash.error} onRetry={trash.refetch} />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={Trash2}
            title={query ? "Nothing in the Trash matches." : "The Trash is empty."}
            description={query ? undefined : "Deleted items wait here for 30 days."}
          />
        ) : (
          <ul aria-label="Deleted items" className="flex flex-col">
            {error && (
              <li className="py-2">
                <QueryError error={error} />
              </li>
            )}
            {entries.map((entry) => {
              const { icon: Icon } = KINDS[entry.kind];
              return (
                <li
                  key={`${entry.kind}-${entry.id}`}
                  className="group flex h-11 items-center gap-2.5 px-2 not-first:shadow-[inset_0_1px_0_var(--border-default)] hover:bg-(--bg-hover)"
                >
                  <Icon aria-hidden className="size-4 shrink-0 text-(--text-tertiary)" />
                  <span className="shrink-0 type-body font-medium text-(--text-primary)">
                    {entry.title}
                  </span>
                  <span className="min-w-0 flex-1 truncate type-meta text-(--text-secondary) tabular-nums">
                    {trashMeta(entry)}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Restore “${entry.title}”`}
                    isDisabled={restore.isPending}
                    onPress={() => (asksWhere(entry) ? setRestoring(entry) : doRestore(entry))}
                  >
                    <RotateCcw aria-hidden className="size-3.5" />
                    Restore
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    isIconOnly
                    aria-label={`Delete “${entry.title}” forever`}
                    className="text-(--text-danger)"
                    onPress={() => setPurging(entry)}
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </Scroll>
      {restoring && (
        <RestoreDialog
          entry={restoring}
          onRestore={(mode) => doRestore(restoring, mode)}
          onClose={() => setRestoring(null)}
        />
      )}
      {purging && (
        <PurgeDialog
          target={purging}
          count={entries.length}
          onPurgeOne={(entry) =>
            purge.mutateAsync({ path: { kind: entry.kind, item_id: entry.id } })
          }
          onClose={() => setPurging(null)}
        />
      )}
    </div>
  );
}

/** Asks where an item whose parent is in the Trash too goes back to. */
function RestoreDialog({
  entry,
  onRestore,
  onClose,
}: {
  entry: TrashEntryRead;
  onRestore: (mode: RestoreMode) => Promise<unknown>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<RestoreMode>("restore_with_parent");
  const parent = entry.parent?.title ?? "";
  return (
    <ConfirmDialog
      title={`Restore “${entry.title}”?`}
      action="Restore"
      tone="plain"
      groups={[]}
      choice={
        <OptionChoice<RestoreMode>
          legend="Where it goes back to"
          name="restore-mode"
          value={mode}
          onChange={setMode}
          options={[
            {
              id: "restore_with_parent",
              label: `Restore with “${parent}”`,
              meta: "Brings both back",
            },
            { id: "restore_to_inbox", label: "Restore to Inbox", meta: "On its own" },
          ]}
        />
      }
      onConfirm={() => onRestore(mode)}
      onClose={onClose}
    />
  );
}

/** Delete forever (one entry) or Empty trash (all): can't be undone. */
function PurgeDialog({
  target,
  count,
  onPurgeOne,
  onClose,
}: {
  target: TrashEntryRead | "all";
  count: number;
  onPurgeOne: (entry: TrashEntryRead) => Promise<unknown>;
  onClose: () => void;
}) {
  const showToast = useChangeToast((state) => state.show);
  const empty = useMutation(emptyTrashMutation());
  const isAll = target === "all";
  return (
    <ConfirmDialog
      title={isAll ? "Empty the Trash?" : `Delete “${target.title}” forever?`}
      action={isAll ? "Empty trash" : "Delete forever"}
      tone="purge"
      groups={[]}
      choice={
        <p className="type-body text-(--text-secondary)">
          {isAll
            ? `${plural(count, "item")} and everything deleted with them will be gone for good.`
            : target.with_items > 0
              ? `It and the ${plural(target.with_items, "item")} deleted with it will be gone for good.`
              : "It will be gone for good."}
        </p>
      }
      onConfirm={async () => {
        if (isAll) {
          await empty.mutateAsync({});
          showToast("Emptied the Trash", null);
        } else {
          await onPurgeOne(target);
          showToast(`Deleted “${target.title}” forever`, null);
        }
      }}
      onClose={onClose}
    />
  );
}
