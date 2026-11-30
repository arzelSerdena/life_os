import { Button } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { exportData } from "../../client/sdk.gen";
import { useChangeToast } from "../../stores/changeToastStore";
import { SECONDARY_BUTTON, SettingRow } from "./controls";
import { attachmentName, sizeLabel } from "./settings";

/** Settings › Data: Export all data. (Backups of the old local database file are gone:
 * the data now lives in PostgreSQL.) */
export function DataSection() {
  return <ExportRow />;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A zip of CSVs, one per table; the toast names the file and its size. */
function ExportRow() {
  const show = useChangeToast((state) => state.show);
  const fail = useChangeToast((state) => state.fail);
  const exporting = useMutation({
    mutationFn: async () => {
      const { data, response } = await exportData({ throwOnError: true });
      const name = attachmentName(response.headers.get("Content-Disposition"), "life-os.zip");
      download(data, name);
      return { name, size: data.size };
    },
    onSuccess: ({ name, size }) => show(`Exported ${name} · ${sizeLabel(size)}`, null),
    onError: (error) => fail("Couldn't export.", error),
  });
  return (
    <SettingRow label="Export all data">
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
