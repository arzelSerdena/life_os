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

test("raw HTML and script links in stored notes render inert", async () => {
  const hostile = [
    "Hello",
    "",
    "<script>window.__xss = 1</script>",
    "",
    '<img src="x" onerror="window.__xss = 2">',
    "",
    '<a href="javascript:window.__xss=3">click</a> [md](javascript:alert(1)) [ok](https://example.com)',
    "",
    '<iframe src="https://evil.example"></iframe>',
  ].join("\n");
  const { container } = render(
    <NotesEditor
      initialMarkdown={hostile}
      onSave={async () => {}}
      showSource={false}
      toolbarContainer={null}
      readOnly
    />,
  );
  await screen.findByText(/Hello/);
  const notes = container.querySelector(".notes-content");
  expect(notes).not.toBeNull();
  expect(notes?.querySelector("script, img, iframe, object, embed, style")).toBeNull();
  for (const element of notes?.querySelectorAll("*") ?? []) {
    for (const attribute of element.attributes) {
      expect(attribute.name.startsWith("on")).toBe(false);
    }
  }
  const hrefs = [...(notes?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href"));
  expect(hrefs.some((href) => href?.trim().toLowerCase().startsWith("javascript:"))).toBe(false);
  expect(hrefs).toContain("https://example.com");
  expect((window as { __xss?: number }).__xss).toBeUndefined();
});
