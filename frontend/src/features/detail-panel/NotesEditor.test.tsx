import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { isSafeLink, NotesEditor } from "./NotesEditor";

function Notes({
  id,
  onSave,
}: {
  id: string;
  onSave: (markdown: string | null) => Promise<unknown>;
}) {
  return (
    <NotesEditor
      key={id}
      initialMarkdown={null}
      onSave={onSave}
      showSource
      toolbarContainer={null}
    />
  );
}

test("switching to another item saves the notes not yet saved", async () => {
  const onSave = vi.fn(async () => {});
  const user = userEvent.setup();
  const { rerender } = render(<Notes id="task-1" onSave={onSave} />);

  await user.type(screen.getByRole("textbox", { name: "Notes in Markdown" }), "Call Sam");
  expect(onSave).not.toHaveBeenCalled();
  rerender(<Notes id="task-2" onSave={onSave} />);

  expect(onSave).toHaveBeenCalledWith("Call Sam");
  expect(screen.getByRole("textbox", { name: "Notes in Markdown" })).toHaveValue("");
});

test("a failed save says Unsaved, and Retry sends it again", async () => {
  const onSave = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<Notes id="task-1" onSave={onSave} />);

  await user.type(screen.getByRole("textbox", { name: "Notes in Markdown" }), "Draft");
  expect(await screen.findByText("Unsaved —", {}, { timeout: 2000 })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await act(async () => {});

  expect(onSave).toHaveBeenLastCalledWith("Draft");
  expect(await screen.findByText("Saved")).toBeInTheDocument();
});

test.each([
  ["https://example.com", true],
  ["http://example.com/a?b=1", true],
  ["mailto:sam@example.com", true],
  ["example.com", true],
  ["javascript:alert(1)", false],
  ["JavaScript:alert(1)", false],
  ["data:text/html;base64,PHNjcmlwdD4=", false],
  ["vbscript:msgbox", false],
])("a link to %s is allowed: %s", (url, allowed) => {
  expect(isSafeLink(url)).toBe(allowed);
});
