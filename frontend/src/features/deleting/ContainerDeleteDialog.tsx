import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  previewLifeAreaDeleteOptions,
  previewProjectDeleteOptions,
} from "../../client/@tanstack/react-query.gen";
import { deleteLifeArea, deleteProject } from "../../client/sdk.gen";
import type { DeleteContents } from "../../client/types.gen";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { plural } from "../life-areas/overview/format";
import { OptionChoice } from "./deleteDialogs";

type DeleteMode = "cascade" | "unlink";

type Container = { kind: "life_area" | "project"; id: string; title: string };

type ContainerDeleteDialogProps = {
  item: Container;
  onClose: () => void;
  onDeleted?: () => void;
};

/** "2 projects · 5 tasks · 1 event": what the container holds. */
export function contentsLine(counts: DeleteContents): string {
  const parts: [number, string][] = [
    [counts.projects, "project"],
    [counts.tasks, "task"],
    [counts.events, "event"],
    [counts.templates, "recurring task"],
    [counts.routine_steps, "routine step"],
    [counts.metrics, "metric"],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, noun]) => plural(count, noun))
    .join(" · ");
}

/** What "Keep its contents" does, in a few words. */
function unlinkMeta(item: Container, counts: DeleteContents): string {
  const stay =
    item.kind === "life_area" ? "Projects stay, without an area" : "Items move up a level";
  const lost = counts.metrics_trashed_on_unlink;
  return lost > 0 ? `${stay} · ${plural(lost, "metric")} to Trash` : stay;
}

/**
 * The two-option delete for a life area or a project. Empty, it simply goes to the Trash.
 * With contents, the user chooses: everything goes to the Trash with it (cascade), or its
 * contents stay without it (unlink). Either way the toast offers Undo, and the Trash keeps
 * it for 30 days.
 */
export function ContainerDeleteDialog({ item, onClose, onDeleted }: ContainerDeleteDialogProps) {
  const [mode, setMode] = useState<DeleteMode>("cascade");
  const showToast = useChangeToast((state) => state.show);
  const isArea = item.kind === "life_area";
  const areaPreview = useQuery({
    ...previewLifeAreaDeleteOptions({ path: { life_area_id: item.id } }),
    enabled: isArea,
  });
  const projectPreview = useQuery({
    ...previewProjectDeleteOptions({ path: { project_id: item.id } }),
    enabled: !isArea,
  });
  const preview = isArea ? areaPreview : projectPreview;
  const counts = preview.data;
  const hasContents = (counts?.total ?? 0) > 0;
  const noun = item.kind === "life_area" ? "area" : "project";

  return (
    <ConfirmDialog
      title={`Delete “${item.title}”?`}
      action={`Delete ${noun}`}
      tone="delete"
      groups={counts ? [] : undefined}
      previewError={preview.error}
      choice={
        counts &&
        hasContents && (
          <OptionChoice<DeleteMode>
            legend={`What happens to what’s in this ${noun}`}
            name="delete-mode"
            value={mode}
            onChange={setMode}
            options={[
              {
                id: "cascade",
                label: "Move everything to the Trash",
                meta: contentsLine(counts),
              },
              { id: "unlink", label: "Keep its contents", meta: unlinkMeta(item, counts) },
            ]}
          />
        )
      }
      onConfirm={async () => {
        const query = hasContents ? { mode } : undefined;
        const { data } =
          item.kind === "life_area"
            ? await deleteLifeArea({ path: { life_area_id: item.id }, query, throwOnError: true })
            : await deleteProject({ path: { project_id: item.id }, query, throwOnError: true });
        showToast(`Moved “${item.title}” to the Trash`, data.batch_id);
      }}
      onClose={onClose}
      onDone={onDeleted}
    />
  );
}
