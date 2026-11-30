import type { ProjectRead } from "../../client/types.gen";
import { ContainerDeleteDialog } from "../deleting/ContainerDeleteDialog";

type DeleteProjectDialogProps = {
  project: Pick<ProjectRead, "id" | "title">;
  onClose: () => void;
  onDeleted?: () => void;
};

/** Moves the project and its sections to the Trash; with contents, asks whether they go
 * too or stay (sub-projects move up, items fall back to its area or the Inbox). */
export function DeleteProjectDialog({ project, onClose, onDeleted }: DeleteProjectDialogProps) {
  return (
    <ContainerDeleteDialog
      item={{ kind: "project", id: project.id, title: project.title }}
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );
}
