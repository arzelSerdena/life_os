import type { LifeAreaRead } from "../../client/types.gen";
import { ContainerDeleteDialog } from "../deleting/ContainerDeleteDialog";

type DeleteLifeAreaDialogProps = {
  lifeArea: Pick<LifeAreaRead, "id" | "title">;
  onClose: () => void;
  onDeleted?: () => void;
};

/** Moves the area to the Trash; with contents, asks whether they go too or stay. */
export function DeleteLifeAreaDialog({ lifeArea, onClose, onDeleted }: DeleteLifeAreaDialogProps) {
  return (
    <ContainerDeleteDialog
      item={{ kind: "life_area", id: lifeArea.id, title: lifeArea.title }}
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );
}
