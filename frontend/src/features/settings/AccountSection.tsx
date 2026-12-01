import { Alert, AlertDialog, Button, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useAccount } from "../../auth/account";
import { deleteAccount } from "../../client/sdk.gen";
import { errorMessage } from "../../errors";
import { SECONDARY_BUTTON, SettingRow } from "./controls";

/** What the user types to confirm: deleting an account can't be undone. */
export const DELETE_WORD = "DELETE";

/** Settings › Account: who is signed in, and deleting the account. */
export function AccountSection() {
  const account = useAccount();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <SettingRow label="Signed in as" data={account.email ?? "This computer (local)"}>
        {account.signOut ? (
          <Button className={SECONDARY_BUTTON} onPress={() => void account.signOut?.()}>
            Sign out
          </Button>
        ) : null}
      </SettingRow>
      <SettingRow label="Delete my account" data="Your data, Trash included, is deleted for good">
        <Button
          variant="danger-soft"
          className="h-7 px-2.5 text-xs font-medium"
          onPress={() => setConfirming(true)}
        >
          Delete account…
        </Button>
      </SettingRow>
      {confirming && <DeleteAccountDialog onClose={() => setConfirming(false)} />}
    </>
  );
}

function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: async () => {
      await deleteAccount({ throwOnError: true });
    },
    onSuccess: async () => {
      queryClient.clear();
      if (account.signOut) {
        await account.signOut();
      } else {
        onClose();
        navigate("/", { replace: true });
      }
    },
  });
  const confirmed = typed.trim() === DELETE_WORD;
  return (
    <AlertDialog.Backdrop
      isOpen
      isDismissable={!remove.isPending}
      onOpenChange={(isOpen) => !isOpen && onClose()}
      className="bg-[rgb(17_24_39/0.32)]"
    >
      <AlertDialog.Container>
        <AlertDialog.Dialog className="flex w-[440px] max-w-[calc(100vw-32px)] flex-col gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay) sm:max-w-[440px]">
          <AlertDialog.Header className="flex h-[52px] shrink-0 flex-row items-center justify-between border-b border-(--border-default) py-0 pr-3 pl-5">
            <AlertDialog.Heading className="truncate type-panel-title text-(--text-primary)">
              Delete your account?
            </AlertDialog.Heading>
            <AlertDialog.CloseTrigger className="static" />
          </AlertDialog.Header>
          <AlertDialog.Body className="m-0 flex flex-col gap-3 px-5 pt-3 pb-4">
            <p className="type-body text-(--text-secondary)">
              Every life area, project, task, event, routine and block, everything in the Trash, and
              your settings are deleted for good, along with your sign-in. Export your data first if
              you want a copy.
            </p>
            <TextField value={typed} onChange={setTyped} className="gap-1.5" autoFocus>
              <Label className="text-xs leading-4 font-semibold text-(--text-primary)">
                Type {DELETE_WORD} to confirm
              </Label>
              <Input
                autoComplete="off"
                spellCheck={false}
                className="h-8 type-body text-(--text-primary)"
              />
            </TextField>
            {remove.error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{errorMessage(remove.error)}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}
          </AlertDialog.Body>
          <AlertDialog.Footer className="m-0 flex items-center gap-2 border-t border-(--border-default) px-5 py-3">
            <span className="mr-auto type-meta text-(--text-danger)">Can’t be undone</span>
            <Button
              slot="close"
              variant="secondary"
              className="border border-(--button-secondary-border) bg-(--bg-surface) text-(--button-secondary-text)"
            >
              Go back
            </Button>
            <Button
              variant="danger"
              isDisabled={!confirmed}
              isPending={remove.isPending}
              onPress={() => remove.mutate()}
            >
              Delete account
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}
