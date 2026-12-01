import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { CsvPreview } from "../../client/types.gen";
import { renderApp } from "../../test-utils";
import { previewLine } from "./CsvImportDialog";
import { backupRowCount } from "./settings";

let requests: { method: string; path: string; search: string; body: unknown }[];

const PREVIEW: CsvPreview = {
  source: "todoist",
  headers: ["TYPE", "CONTENT", "PRIORITY", "DATE"],
  mapping: {
    title: "CONTENT",
    notes: null,
    status: null,
    priority: "PRIORITY",
    scheduled_date: null,
    due_date: "DATE",
    tags: null,
    project: null,
    area: null,
    estimate_minutes: null,
  },
  total: 2,
  skipped: 1,
  rows: [
    {
      title: "Call the bank",
      notes: null,
      status: "todo",
      priority: "high",
      scheduled_date: null,
      due_date: "2026-11-20",
      tags: [],
      owner: "Inbox",
      estimate_minutes: null,
      warnings: [],
    },
    {
      title: "Water plants",
      notes: null,
      status: "todo",
      priority: "none",
      scheduled_date: null,
      due_date: null,
      tags: [],
      owner: "Inbox",
      estimate_minutes: null,
      warnings: ["Couldn't read the due date 'every day'"],
    },
  ],
  tag: "import-2026-11-18",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method !== "GET") {
        const text = await request.text();
        requests.push({
          method: request.method,
          path: url.pathname,
          search: url.search,
          body: text ? JSON.parse(text) : null,
        });
      }
      switch (url.pathname) {
        case "/api/settings":
          return json({
            open_on_start: "home",
            time_format: "12h",
            day_ends_at: 0,
            theme: "system",
            timezone: "UTC",
            week_starts_on: 0,
            enabled_modules: {},
            onboarding_seeded: false,
            onboarded_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-11-18T00:00:00Z",
          });
        case "/api/about":
          return json({ version: "0.1.0", database: "evern_dev on 127.0.0.1:5432" });
        case "/api/import/json":
          return json({ mode: "replace", imported: 3, skipped: 0, tables: { tasks: 3 } });
        case "/api/import/tasks.csv/preview":
          return json(PREVIEW);
        case "/api/import/tasks.csv":
          return json({ created: 2, skipped: 1, tag: null });
        default:
          return json([]);
      }
    }),
  );
});

function row(name: string) {
  return screen.findByRole("group", { name });
}

test("Data offers the backup, the tasks CSV and the zip", async () => {
  renderApp("/settings");

  for (const [label, button] of [
    ["Back up everything", "Back up"],
    ["Restore from backup", "Restore…"],
    ["Export tasks", "Export CSV"],
    ["Import tasks", "Import CSV…"],
    ["Export all data", "Export"],
  ]) {
    expect(within(await row(label)).getByRole("button", { name: button })).toBeInTheDocument();
  }
});

test("restoring a backup asks how, and Replace says so on the button", async () => {
  const user = userEvent.setup();
  renderApp("/settings");
  const backup = { schema_version: 1, tables: { tasks: [{}, {}], tags: [{}] } };

  await user.upload(
    await screen.findByLabelText("Restore…"),
    new File([JSON.stringify(backup)], "evern-backup.json", { type: "application/json" }),
  );

  const dialog = await screen.findByRole("alertdialog", {
    name: "Restore “evern-backup.json”?",
  });
  expect(within(dialog).getByText("3 items")).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Restore" })).toBeInTheDocument();
  await user.click(within(dialog).getByRole("radio", { name: /Replace everything/ }));
  await user.click(within(dialog).getByRole("button", { name: "Replace everything" }));

  await waitFor(() =>
    expect(requests).toEqual([
      { method: "POST", path: "/api/import/json", search: "?mode=replace", body: backup },
    ]),
  );
  expect(await screen.findByText("Restored 3 items")).toBeInTheDocument();
});

test("importing a CSV previews the rows, then imports them with the shown mapping", async () => {
  const user = userEvent.setup();
  renderApp("/settings");
  const content = "TYPE,CONTENT,PRIORITY,DATE\ntask,Call the bank,4,Nov 20\n";

  await user.upload(
    await screen.findByLabelText("Import CSV…"),
    new File([content], "todoist.csv", { type: "text/csv" }),
  );

  const dialog = await screen.findByRole("alertdialog", {
    name: "Import tasks from “todoist.csv”",
  });
  expect(
    await within(dialog).findByText("Read as a Todoist export · 2 tasks · 1 row skipped"),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("Call the bank")).toBeInTheDocument();
  expect(within(dialog).getByText("Due Nov 20")).toBeInTheDocument();
  expect(within(dialog).getByText("Couldn't read the due date 'every day'")).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Title column" })).toHaveTextContent("CONTENT");
  await user.click(within(dialog).getByRole("switch", { name: "Tag them #import-2026-11-18" }));
  const importButton = within(dialog).getByRole("button", { name: "Import 2 tasks" });
  await user.click(importButton);

  await waitFor(() =>
    expect(requests.find((request) => request.path === "/api/import/tasks.csv")).toEqual({
      method: "POST",
      path: "/api/import/tasks.csv",
      search: "",
      body: { content, mapping: PREVIEW.mapping, tag_imported: false },
    }),
  );
  expect(requests[0]).toMatchObject({
    path: "/api/import/tasks.csv/preview",
    body: { content, mapping: null },
  });
  expect(await screen.findByText("Imported 2 tasks")).toBeInTheDocument();
});

test("the helpers count a backup's rows and describe a preview", () => {
  expect(backupRowCount({ tables: { a: [1, 2], b: [3], c: "x" } })).toBe(3);
  expect(backupRowCount({})).toBe(0);
  expect(previewLine({ ...PREVIEW, source: "generic", total: 1, skipped: 0 })).toBe(
    "Read as a spreadsheet · 1 task",
  );
});
