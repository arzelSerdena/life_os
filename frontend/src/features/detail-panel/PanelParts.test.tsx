import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Archive, CalendarClock, CalendarDays, Flag, Pencil, Trash2 } from "lucide-react";
import { expect, test, vi } from "vitest";
import { actionGroup, orderActions, type PanelAction, PanelMenu, PropertyGrid } from "./PanelParts";

const action = (id: string, extra: Partial<PanelAction> = {}): PanelAction => ({
  id,
  label: id,
  icon: Pencil,
  onAction: vi.fn(),
  ...extra,
});

test("every menu orders edits, then state changes, then destructive actions", () => {
  const actions = [
    action("delete", { isDanger: true, icon: Trash2 }),
    action("archive", { icon: Archive }),
    action("edit"),
    action("priority", { submenu: [] }),
    action("complete"),
  ];
  expect(orderActions(actions).map((a) => a.id)).toEqual([
    "edit",
    "priority",
    "archive",
    "complete",
    "delete",
  ]);
  expect(actions.map(actionGroup)).toEqual(["danger", "state", "edit", "edit", "state"]);
});

test("the ⋯ menu shows the groups in order, Delete after a divider, with shortcut hints", async () => {
  const user = userEvent.setup();
  render(
    <PanelMenu
      actions={[
        action("Delete task", { isDanger: true, icon: Trash2 }),
        action("Archive task", { icon: Archive, shortcut: "E" }),
        action("edit", { label: "Edit task" }),
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "More actions" }));
  const menu = await screen.findByRole("menu");
  const items = within(menu).getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual([
    "Edit task",
    "Archive taskE",
    "Delete task",
  ]);
  const separator = within(menu).getByRole("separator");
  expect(
    separator.compareDocumentPosition(items[2]) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    separator.compareDocumentPosition(items[1]) & Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
});

test("optional properties with no value wait behind + Add property", async () => {
  const user = userEvent.setup();
  render(
    <PropertyGrid
      properties={[
        { id: "date", label: "Date", icon: CalendarDays, value: "Today" },
        {
          id: "priority",
          label: "Priority",
          icon: Flag,
          value: "High",
          optional: true,
          isSet: true,
        },
        { id: "due", label: "Due date", icon: CalendarClock, value: "No due date", optional: true },
      ]}
    />,
  );
  expect(screen.getByText("Date")).toBeInTheDocument();
  expect(screen.getByText("Priority")).toBeInTheDocument();
  expect(screen.queryByText("Due date")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Add property" }));
  await user.click(await screen.findByRole("menuitem", { name: "Due date" }));
  expect(screen.getByText("No due date")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add property" })).not.toBeInTheDocument();
});
