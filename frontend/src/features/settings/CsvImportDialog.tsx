import { Alert, AlertDialog, Button, Skeleton, Switch } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { importTasksCsv, previewTasksCsv } from "../../client/sdk.gen";
import type { CsvMapping, CsvPreview, CsvPreviewRow } from "../../client/types.gen";
import { errorMessage } from "../../errors";
import { useChangeToast } from "../../stores/changeToastStore";
import { plural, shortDate } from "../life-areas/overview/format";
import { SelectMenu } from "./controls";

type Field = keyof CsvMapping;

/** The task fields a column can fill, in the order the dialog lists them. */
const FIELDS: { key: Field; label: string }[] = [
  { key: "title", label: "Title" },
  { key: "notes", label: "Notes" },
  { key: "due_date", label: "Due" },
  { key: "scheduled_date", label: "Scheduled" },
  { key: "priority", label: "Priority" },
  { key: "status", label: "Status" },
  { key: "tags", label: "Tags" },
  { key: "project", label: "Project" },
  { key: "area", label: "Area" },
  { key: "estimate_minutes", label: "Estimate" },
];

const SOURCES: Record<CsvPreview["source"], string> = {
  evern: "an Evern export",
  todoist: "a Todoist export",
  ticktick: "a TickTick export",
  generic: "a spreadsheet",
};

const NONE = "";

/** "Read as a Todoist export · 42 tasks · 3 rows skipped" */
export function previewLine(preview: CsvPreview): string {
  const parts = [`Read as ${SOURCES[preview.source]}`, plural(preview.total, "task")];
  if (preview.skipped > 0) parts.push(`${plural(preview.skipped, "row")} skipped`);
  return parts.join(" · ");
}

/** A preview row's dates: "Due Nov 20 · Scheduled Nov 18". */
function datesLine(row: CsvPreviewRow): string {
  const parts: string[] = [];
  if (row.due_date) parts.push(`Due ${shortDate(row.due_date)}`);
  if (row.scheduled_date) parts.push(`Scheduled ${shortDate(row.scheduled_date)}`);
  return parts.join(" · ");
}

/**
 * Import tasks from a CSV: the columns mapped to task fields (guessed from the headers,
 * and changeable), the first five rows as they'll be read, and an optional import tag.
 * The import runs in one transaction, so a failure adds nothing.
 */
export function CsvImportDialog({
  file,
  onClose,
}: {
  file: { name: string; content: string };
  onClose: () => void;
}) {
  const [mapping, setMapping] = useState<CsvMapping | null>(null);
  const [tagImported, setTagImported] = useState(true);
  const queryClient = useQueryClient();
  const show = useChangeToast((state) => state.show);
  const preview = useQuery({
    queryKey: ["csv-import-preview", file.name, file.content.length, mapping],
    queryFn: async () => {
      const { data } = await previewTasksCsv({
        body: { content: file.content, mapping },
        throwOnError: true,
      });
      return data;
    },
    placeholderData: (previous) => previous,
    retry: false,
    gcTime: 0,
  });
  const current = preview.data;
  const shown = mapping ?? current?.mapping ?? null;
  const importing = useMutation({
    mutationFn: async () => {
      const { data } = await importTasksCsv({
        body: { content: file.content, mapping: shown, tag_imported: tagImported },
        throwOnError: true,
      });
      return data;
    },
    onSuccess: (result) => {
      onClose();
      show(
        `Imported ${plural(result.created, "task")}${result.tag ? ` · tagged #${result.tag}` : ""}`,
        null,
      );
      void queryClient.invalidateQueries();
    },
  });
  const error = importing.error ?? preview.error;
  const canImport = Boolean(shown?.title) && (current?.total ?? 0) > 0;

  return (
    <AlertDialog.Backdrop
      isOpen
      isDismissable
      isKeyboardDismissDisabled={false}
      onOpenChange={(isOpen) => !isOpen && onClose()}
      className="bg-[rgb(17_24_39/0.32)]"
    >
      <AlertDialog.Container>
        <AlertDialog.Dialog className="flex max-h-[calc(100vh-96px)] w-[640px] max-w-[calc(100vw-32px)] flex-col gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay) sm:max-w-[640px]">
          <AlertDialog.Header className="flex h-[52px] shrink-0 flex-row items-center justify-between border-b border-(--border-default) py-0 pr-3 pl-5">
            <AlertDialog.Heading className="truncate type-panel-title text-(--text-primary)">
              Import tasks from “{file.name}”
            </AlertDialog.Heading>
            <AlertDialog.CloseTrigger className="static" />
          </AlertDialog.Header>
          <AlertDialog.Body className="m-0 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-3 pb-4">
            {!current ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-1/2 rounded" />
                <Skeleton className="h-24 w-full rounded" />
              </div>
            ) : (
              <>
                <p className="type-meta text-(--text-secondary)">{previewLine(current)}</p>
                <fieldset className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
                  <legend className="mb-1.5 type-label text-(--text-secondary)">Columns</legend>
                  {FIELDS.map(({ key, label }) => (
                    <div key={key} className="flex items-center justify-between gap-3">
                      <span className="type-body text-(--text-primary)">{label}</span>
                      <SelectMenu<string>
                        label={`${label} column`}
                        value={shown?.[key] ?? NONE}
                        options={[NONE, ...current.headers]}
                        format={(header) => header || "—"}
                        onChange={(header) =>
                          setMapping({ ...(shown ?? {}), [key]: header || null })
                        }
                      />
                    </div>
                  ))}
                </fieldset>
                <PreviewList rows={current.rows} total={current.total} />
                <Switch size="sm" isSelected={tagImported} onChange={setTagImported}>
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <span className="type-body text-(--text-primary)">Tag them #{current.tag}</span>
                  </Switch.Content>
                </Switch>
              </>
            )}
            {error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{errorMessage(error)}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}
          </AlertDialog.Body>
          <AlertDialog.Footer className="m-0 flex shrink-0 items-center gap-2 border-t border-(--border-default) px-5 py-3">
            <span className="mr-auto type-meta text-(--text-tertiary)">
              {shown && !shown.title ? "Choose the column with the titles" : ""}
            </span>
            <Button
              slot="close"
              variant="secondary"
              className="border border-(--button-secondary-border) bg-(--bg-surface) text-(--button-secondary-text)"
            >
              Go back
            </Button>
            <Button
              variant="primary"
              isDisabled={!canImport || preview.isFetching}
              isPending={importing.isPending}
              onPress={() => importing.mutate()}
            >
              {current && canImport ? `Import ${plural(current.total, "task")}` : "Import"}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}

function PreviewList({ rows, total }: { rows: CsvPreviewRow[]; total: number }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label="Preview" className="flex flex-col gap-1.5">
      <h3 className="type-label text-(--text-secondary)">
        Preview{total > rows.length ? ` · first ${rows.length} of ${total}` : ""}
      </h3>
      <ul className="flex flex-col divide-y divide-(--border-default)/60 rounded-(--radius-8) border border-(--border-default)">
        {rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: preview rows have no ids
          <li key={index} className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`min-w-0 flex-1 truncate type-body ${row.status === "todo" ? "text-(--text-primary)" : "text-(--text-tertiary) line-through"}`}
              >
                {row.title}
              </span>
              <span className="shrink-0 type-meta text-(--text-secondary)">{row.owner}</span>
            </div>
            <div className="flex min-w-0 flex-wrap gap-x-2 type-meta text-(--text-tertiary)">
              {datesLine(row) && <span>{datesLine(row)}</span>}
              {row.priority !== "none" && <span className="capitalize">{row.priority}</span>}
              {row.tags.length > 0 && <span>{row.tags.map((tag) => `#${tag}`).join(" ")}</span>}
            </div>
            {row.warnings.map((warning) => (
              <span key={warning} className="type-meta text-(--text-danger)">
                {warning}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
