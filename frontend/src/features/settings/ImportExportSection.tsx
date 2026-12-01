import { Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useRef, useState } from "react";
import { exportData, exportJson, exportTasksCsv, importJson } from "../../client/sdk.gen";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { OptionChoice } from "../deleting/deleteDialogs";
import { plural } from "../life-areas/overview/format";
import { CsvImportDialog } from "./CsvImportDialog";
import { SECONDARY_BUTTON, SettingRow } from "./controls";
import { attachmentName, backupRowCount, sizeLabel } from "./settings";

/** Settings › Data: the JSON backup (download and restore), the tasks CSV (export and
 * import), and the zip of every table. */
export function ImportExportSection() {
  return (
    <>
      <BackupRow />
      <RestoreRow />
      <TasksCsvRow />
      <ImportCsvRow />
      <ExportRow />
    </>
  );
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A download from one of the export endpoints, named by its Content-Disposition. */
export function useDownload(
  fetchFile: () => Promise<{ data: Blob; response: Response }>,
  fallback: string,
) {
  const show = useChangeToast((state) => state.show);
  const fail = useChangeToast((state) => state.fail);
  return useMutation({
    mutationFn: async () => {
      const { data, response } = await fetchFile();
      const name = attachmentName(response.headers.get("Content-Disposition"), fallback);
      download(data, name);
      return { name, size: data.size };
    },
    onSuccess: ({ name, size }) => show(`Exported ${name} · ${sizeLabel(size)}`, null),
    onError: (error) => fail("Couldn't export.", error),
  });
}

function BackupRow() {
  const backingUp = useDownload(async () => {
    const result = await exportJson({ throwOnError: true, parseAs: "blob" });
    return { data: result.data as unknown as Blob, response: result.response };
  }, "evern-backup.json");
  return (
    <SettingRow label="Back up everything" data="A JSON file you can restore from">
      <Button
        className={SECONDARY_BUTTON}
        isPending={backingUp.isPending}
        onPress={() => backingUp.mutate()}
      >
        Back up
      </Button>
    </SettingRow>
  );
}

/** A file picker behind a button. */
export function FileButton({
  label,
  accept,
  onFile,
}: {
  label: string;
  accept: string;
  onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="hidden"
        aria-label={label}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      <Button className={SECONDARY_BUTTON} onPress={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}

type Backup = { name: string; content: Record<string, unknown>; rows: number };

function RestoreRow() {
  const fail = useChangeToast((state) => state.fail);
  const [backup, setBackup] = useState<Backup | null>(null);
  return (
    <SettingRow label="Restore from backup" data="Adds what’s missing, or replaces everything">
      <FileButton
        label="Restore…"
        accept=".json,application/json"
        onFile={async (file) => {
          try {
            const content = JSON.parse(await file.text()) as Record<string, unknown>;
            setBackup({ name: file.name, content, rows: backupRowCount(content) });
          } catch (error) {
            fail("That file isn’t an Evern backup.", error);
          }
        }}
      />
      {backup && <RestoreDialog backup={backup} onClose={() => setBackup(null)} />}
    </SettingRow>
  );
}

type Mode = "merge" | "replace";

function RestoreDialog({ backup, onClose }: { backup: Backup; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>("merge");
  const queryClient = useQueryClient();
  const show = useChangeToast((state) => state.show);
  return (
    <ConfirmDialog
      title={`Restore “${backup.name}”?`}
      action={mode === "replace" ? "Replace everything" : "Restore"}
      tone={mode === "replace" ? "purge" : "plain"}
      groups={[]}
      choice={
        <>
          <p className="type-meta text-(--text-secondary)">{plural(backup.rows, "item")}</p>
          <OptionChoice<Mode>
            legend="How to restore"
            name="restore-mode"
            value={mode}
            onChange={setMode}
            options={[
              { id: "merge", label: "Add what’s missing", meta: "Keeps your current data" },
              { id: "replace", label: "Replace everything", meta: "Deletes your data first" },
            ]}
          />
        </>
      }
      onConfirm={async () => {
        const { data } = await importJson({
          body: backup.content,
          query: { mode },
          throwOnError: true,
        });
        await queryClient.invalidateQueries();
        show(
          data.imported === 0
            ? "Nothing to restore: it’s all here already"
            : `Restored ${plural(data.imported, "item")}`,
          null,
        );
      }}
      onClose={onClose}
    />
  );
}

function TasksCsvRow() {
  const exporting = useDownload(async () => {
    const result = await exportTasksCsv({ throwOnError: true, parseAs: "blob" });
    return { data: result.data as unknown as Blob, response: result.response };
  }, "evern-tasks.csv");
  return (
    <SettingRow label="Export tasks" data="A CSV for spreadsheets and other apps">
      <Button
        className={SECONDARY_BUTTON}
        isPending={exporting.isPending}
        onPress={() => exporting.mutate()}
      >
        Export CSV
      </Button>
    </SettingRow>
  );
}

function ImportCsvRow() {
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  return (
    <SettingRow label="Import tasks" data="From a CSV: Todoist, TickTick, Notion or a spreadsheet">
      <FileButton
        label="Import CSV…"
        accept=".csv,text/csv"
        onFile={async (chosen) => setFile({ name: chosen.name, content: await chosen.text() })}
      />
      {file && <CsvImportDialog file={file} onClose={() => setFile(null)} />}
    </SettingRow>
  );
}

/** A zip of CSVs, one per table; the toast names the file and its size. */
function ExportRow() {
  const exporting = useDownload(async () => {
    const { data, response } = await exportData({ throwOnError: true });
    return { data, response };
  }, "life-os.zip");
  return (
    <SettingRow label="Export all data" data="A zip with one CSV per table">
      <Button
        className={SECONDARY_BUTTON}
        isPending={exporting.isPending}
        onPress={() => exporting.mutate()}
      >
        Export
      </Button>
    </SettingRow>
  );
}
