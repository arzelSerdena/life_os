import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";
import { SmartTitleInput } from "./SmartTitleInput";
import { findTokens, keepKey, type SmartContext, stripTokens } from "./smartTyping";

const context: SmartContext = {
  today: "2026-11-16",
  tags: [{ id: "t1", name: "errands" }],
  projects: [{ id: "p1", title: "Home reno", life_area_id: null }],
};

/** The field as New task uses it, showing what would be created. */
function Field() {
  const [value, setValue] = useState("");
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const tokens = findTokens(value, context, kept);
  return (
    <>
      <SmartTitleInput
        label="Title"
        value={value}
        onChange={setValue}
        tokens={tokens}
        context={context}
        onKeep={(token) => setKept((old) => new Set([...old, keepKey(token)]))}
      />
      <output aria-label="Saved title">{stripTokens(value, tokens)}</output>
    </>
  );
}

const title = () => screen.getByRole("textbox", { name: "Title" });
const saved = () => screen.getByRole("status", { name: "Saved title" });

test("tokens are listed with what they set and leave the title", async () => {
  const user = userEvent.setup();
  render(<Field />);

  await user.type(title(), "Buy paint #errands !h @tom");

  const chips = within(screen.getByRole("list", { name: "Smart Typing" }));
  expect(chips.getByText("#errands")).toBeInTheDocument();
  expect(chips.getByText("High")).toBeInTheDocument();
  expect(chips.getByText("Tomorrow")).toBeInTheDocument();
  expect(saved()).toHaveTextContent(/^Buy paint$/);
});

test("× keeps a token as text", async () => {
  const user = userEvent.setup();
  render(<Field />);
  await user.type(title(), "Learn C !h ");

  await user.click(screen.getByRole("button", { name: "Keep !h as text" }));

  expect(saved()).toHaveTextContent("Learn C !h");
  expect(screen.queryByRole("list", { name: "Smart Typing" })).not.toBeInTheDocument();
});

test("Backspace right after a finished token keeps it as text; while typing it deletes", async () => {
  const user = userEvent.setup();
  render(<Field />);
  await user.type(title(), "Call !hi");
  // Still typing the word: Backspace deletes a letter, and "!h" is read.
  await user.keyboard("{Backspace}");
  expect(title()).toHaveValue("Call !h");
  expect(saved()).toHaveTextContent(/^Call$/);

  await user.type(title(), " now{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{Backspace}");

  expect(title()).toHaveValue("Call !h now");
  expect(saved()).toHaveTextContent("Call !h now");
});

test("a # word offers tags, and Enter takes one without submitting", async () => {
  const user = userEvent.setup();
  render(
    <form onSubmit={() => {}}>
      <Field />
    </form>,
  );

  await user.type(title(), "Pick up #er");
  const offered = within(screen.getByRole("list", { name: "Tag suggestions" }));
  expect(offered.getByRole("button", { name: "#errands" })).toBeInTheDocument();
  expect(offered.getByRole("button", { name: "Create #er" })).toBeInTheDocument();
  await user.keyboard("{Enter}");

  expect(title()).toHaveValue("Pick up #errands ");
  expect(screen.queryByRole("list", { name: "Tag suggestions" })).not.toBeInTheDocument();
});

test("a + word offers projects; Escape closes the list", async () => {
  const user = userEvent.setup();
  render(<Field />);

  await user.type(title(), "Paint +ho");
  expect(screen.getByRole("button", { name: "Home reno" })).toBeInTheDocument();
  await user.keyboard("{Escape}");

  expect(screen.queryByRole("list", { name: "Project suggestions" })).not.toBeInTheDocument();
  await user.type(title(), "me-reno");
  expect(saved()).toHaveTextContent(/^Paint$/);
});
