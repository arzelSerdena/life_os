import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { updateMetricEntryMutation } from "../../client/@tanstack/react-query.gen";
import type { EntryRead, MetricRead } from "../../client/types.gen";
import { shortDate } from "../life-areas/overview/format";
import { formatForInput, formatValue, inputPlaceholder, parseValue, valueProblem } from "./format";

type Editing = "value" | "note" | null;

/**
 * One entry in a metric's log history. A typed entry edits in place: click its value or
 * note, then Enter (or leaving the field) saves and Escape cancels. Derived entries are
 * read-only.
 */
export function EntryRow({
  metric,
  entry,
  canEdit,
  onDelete,
}: {
  metric: MetricRead;
  entry: EntryRead;
  canEdit: boolean;
  onDelete: () => void;
}) {
  const queryClient = useQueryClient();
  const update = useMutation(updateMetricEntryMutation());
  const [editing, setEditing] = useState<Editing>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const label = formatValue(entry.value, metric);
  const editable = canEdit && entry.id !== null;

  const start = (field: Exclude<Editing, null>) => {
    if (!editable) return;
    setText(field === "value" ? formatForInput(entry.value, metric.format) : (entry.note ?? ""));
    setProblem(null);
    setEditing(field);
  };

  const save = () => {
    const entryId = entry.id;
    if (editing === null || entryId === null) return;
    if (editing === "value") {
      const value = parseValue(text, metric.format);
      if (value === null) {
        setProblem(valueProblem(text, metric.format) ?? "Enter a number.");
        return;
      }
      if (value === entry.value) return setEditing(null);
      update.mutate(
        { path: { entry_id: entryId }, body: { value } },
        { onSuccess: () => queryClient.invalidateQueries() },
      );
    } else {
      const note = text.trim();
      if (note === (entry.note ?? "")) return setEditing(null);
      update.mutate(
        { path: { entry_id: entryId }, body: { note: note || null } },
        { onSuccess: () => queryClient.invalidateQueries() },
      );
    }
    setEditing(null);
  };

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      save();
    } else if (event.key === "Escape") {
      event.stopPropagation();
      setEditing(null);
    }
  };

  const input =
    "h-6 min-w-0 rounded-(--radius-4) border border-brand-600 bg-(--bg-surface) px-1.5 type-body text-(--text-primary) tabular-nums outline-none ring-2 ring-brand-200";

  return (
    <li className="group flex min-h-7 flex-col">
      <div className="flex min-h-7 items-center gap-2 type-body">
        <span className="w-[62px] shrink-0 type-meta text-(--text-tertiary) tabular-nums">
          {shortDate(entry.date)}
        </span>
        {editing === "value" ? (
          <input
            // biome-ignore lint/a11y/noAutofocus: the click that opened the editor moves focus here.
            autoFocus
            aria-label={`Value on ${shortDate(entry.date)}`}
            inputMode={metric.format === "duration" ? "text" : "decimal"}
            placeholder={inputPlaceholder(metric.format)}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setProblem(null);
            }}
            onKeyDown={keys}
            onBlur={save}
            className={`${input} w-[96px]`}
          />
        ) : editable ? (
          <button
            type="button"
            aria-label={`Edit ${label} on ${shortDate(entry.date)}`}
            onClick={() => start("value")}
            className="shrink-0 rounded-(--radius-4) px-1 font-medium text-(--text-primary) tabular-nums hover:bg-(--bg-hover)"
          >
            {label}
          </button>
        ) : (
          <span className="shrink-0 font-medium text-(--text-primary) tabular-nums">{label}</span>
        )}
        {editing === "note" ? (
          <input
            // biome-ignore lint/a11y/noAutofocus: the click that opened the editor moves focus here.
            autoFocus
            aria-label={`Note on ${shortDate(entry.date)}`}
            maxLength={500}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={keys}
            onBlur={save}
            className={`${input} flex-1`}
          />
        ) : editable ? (
          <button
            type="button"
            aria-label={entry.note ? `Edit note: ${entry.note}` : "Add a note"}
            onClick={() => start("note")}
            className={`min-w-0 flex-1 truncate rounded-(--radius-4) px-1 text-left type-meta hover:bg-(--bg-hover) ${
              entry.note
                ? "text-(--text-secondary)"
                : "text-transparent group-hover:text-(--text-disabled) focus-visible:text-(--text-disabled)"
            }`}
          >
            {entry.note || "Add a note"}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate type-meta text-(--text-secondary)">
            {entry.note}
          </span>
        )}
        {editable && editing === null && (
          <button
            type="button"
            aria-label={`Delete ${label} on ${shortDate(entry.date)}`}
            onClick={onDelete}
            className="grid size-6 shrink-0 place-items-center rounded-(--radius-6) text-(--text-tertiary) opacity-0 outline-none group-hover:opacity-100 hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="pl-[70px] type-meta text-(--text-danger)">
          {problem}
        </p>
      )}
    </li>
  );
}
