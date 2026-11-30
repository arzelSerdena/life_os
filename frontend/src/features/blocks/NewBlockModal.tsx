import { Alert, Button, Input, Label, Modal, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { createBlockTemplateMutation } from "../../client/@tanstack/react-query.gen";
import type { BlockTemplateRead } from "../../client/types.gen";
import { submitOnModEnter } from "../../components/forms";
import { IconButton } from "../../components/IconButton";
import { errorMessage } from "../../errors";
import { useDiscardGuard } from "../confirming/useDiscardGuard";
import { useBlocksRefresh } from "./useBlocksRefresh";

/**
 * New block: just its name. Its steps, child blocks, slots and schedules are added on the
 * block's own page, which opens next.
 */
export function NewBlockModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (template: BlockTemplateRead) => void;
}) {
  const [title, setTitle] = useState("");
  const guard = useDiscardGuard(title.trim() !== "", onClose);
  const refresh = useBlocksRefresh();
  const create = useMutation(createBlockTemplateMutation());

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || create.isPending) return;
    create.mutate(
      { body: { title: title.trim() } },
      {
        onSuccess: (template) => {
          refresh();
          onCreated(template);
        },
      },
    );
  };

  return (
    <>
      <Modal.Backdrop {...guard.backdropProps}>
        <Modal.Container>
          <Modal.Dialog className="w-[420px] max-w-[calc(100vw-32px)] gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay)">
            <Modal.Header className="flex h-[52px] flex-row items-center justify-between border-b border-(--border-default) py-0 pr-3 pl-5">
              <Modal.Heading className="type-panel-title text-(--text-primary)">
                New block
              </Modal.Heading>
              <IconButton label="Close" size="md" onPress={onClose}>
                <X />
              </IconButton>
            </Modal.Header>
            <form
              onKeyDown={submitOnModEnter}
              noValidate
              onSubmit={submit}
              className="flex min-h-0 flex-col"
            >
              <Modal.Body className="m-0 flex flex-col gap-4 px-5 py-4">
                <TextField
                  fullWidth
                  autoFocus
                  name="title"
                  value={title}
                  onChange={setTitle}
                  className="gap-1.5"
                >
                  <Label className="text-xs leading-4 font-semibold text-(--text-primary)">
                    Name
                  </Label>
                  <Input
                    placeholder="Block name"
                    maxLength={200}
                    className="h-8 type-body text-(--text-primary)"
                  />
                </TextField>
                {create.error && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{errorMessage(create.error)}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}
              </Modal.Body>
              <Modal.Footer className="m-0 flex justify-end gap-2 border-t border-(--border-default) px-5 py-3">
                <Button
                  variant="secondary"
                  onPress={onClose}
                  className="border border-(--button-secondary-border) bg-(--bg-surface) text-(--button-secondary-text)"
                >
                  Cancel
                </Button>
                <Button type="submit" isPending={create.isPending} isDisabled={!title.trim()}>
                  Create block
                </Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      {guard.dialog}
    </>
  );
}
