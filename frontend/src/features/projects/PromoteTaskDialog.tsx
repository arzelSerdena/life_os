import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { promoteTaskToProject } from "../../client/sdk.gen";
import type { TaskRead } from "../../client/types.gen";
import { useChangeToast } from "../../stores/changeToastStore";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { plural } from "../life-areas/overview/format";
import { projectPath } from "./paths";

/** What promoting does to this task, said before it happens. */
export function promoteSummary(task: Pick<TaskRead, "subtasks" | "project_id">): string {
  const subtasks = task.subtasks.length;
  const where = task.project_id ? "a sub-project of its project" : "a project in the same place";
  const tasks =
    subtasks === 1
      ? " Its subtask becomes the project’s first task."
      : subtasks > 1
        ? ` Its ${plural(subtasks, "subtask")} become the project’s tasks.`
        : "";
  return `It becomes ${where}, with its title, notes and dates.${tasks} The task moves to the Trash, with its tags and files.`;
}

/** Promote to project: asks first, then opens the new project's page. */
export function PromoteTaskDialog({ task, onClose }: { task: TaskRead; onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const showToast = useChangeToast((state) => state.show);
  const closePanel = useDetailPanel((state) => state.close);
  return (
    <ConfirmDialog
      title={`Turn “${task.title}” into a project?`}
      action="Promote to project"
      tone="plain"
      groups={[]}
      choice={<p className="type-body text-(--text-secondary)">{promoteSummary(task)}</p>}
      onConfirm={async () => {
        const { data } = await promoteTaskToProject({
          path: { task_id: task.id },
          throwOnError: true,
        });
        await queryClient.invalidateQueries();
        showToast(`Promoted “${data.project_title}” to a project`, null);
        closePanel();
        navigate(projectPath(data.project_id));
      }}
      onClose={onClose}
    />
  );
}
