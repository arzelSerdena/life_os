import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type {
  EventRead,
  MetricRead,
  ProjectRead,
  RoutineRead,
  TaskRead,
} from "../../client/types.gen";
import { createQueryClient } from "../../queryClient";
import { useChangeToast } from "../../stores/changeToastStore";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { usePendingDeletes } from "../../stores/pendingDeleteStore";
import { lifeArea, renderApp } from "../../test-utils";
import { DeleteStepDialog } from "./deleteDialogs";

const career = lifeArea({ id: "1", title: "Career", color: "blue" });

const metric = {
  id: "9",
  life_area_id: "1",
  project_id: null,
  title: "Networking chats",
  notes: null,
  format: "number",
  unit: null,
  aggregation: "sum",
  direction: "higher",
  targets: [],
} as unknown as MetricRead;

const project = {
  id: "7",
  life_area_id: "1",
  title: "Resume & portfolio",
  notes: null,
  due_date: null,
  status: "active",
  created_at: "2026-11-01T00:00:00Z",
  sections: [],
  progress: { done: 0, total: 2 },
  has_items: true,
} as unknown as ProjectRead;

const task = {
  id: "2",
  life_area_id: "1",
  project_id: null,
  section_id: null,
  template_id: null,
  occurrence_date: null,
  title: "Update resume",
  notes: null,
  status: "todo",
  priority: "none",
  scheduled_date: null,
  due_date: null,
  archived_at: null,
  rollover_count: 0,
  subtasks: [{ id: "21", task_id: "2", title: "Fix formatting", status: "todo" }],
} as unknown as TaskRead;

const routine = {
  id: "4",
  title: "Morning",
  notes: null,
  is_paused: false,
  schedules: [],
  steps: [
    {
      id: "1",
      routine_id: "4",
      life_area_id: "1",
      project_id: null,
      title: "Practice LeetCode",
      notes: null,
      starts_on: "2026-11-01",
      is_paused: false,
      current_streak: 0,
      best_streak: 0,
    },
  ],
} as unknown as RoutineRead;

const standup = {
  id: "3",
  life_area_id: "1",
  project_id: null,
  title: "Standup",
  notes: null,
  start_date: "2026-11-02",
  end_date: null,
  start_time: null,
  end_time: null,
  location: null,
  rrule: "FREQ=WEEKLY;BYDAY=MO",
  cancelled_at: null,
} as unknown as EventRead;

let requests: { method: string; path: string; body: unknown }[];
let currentTask: TaskRead;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const writes = () => requests.filter((r) => r.method !== "GET");
/** The query string of the last DELETE: a container's `mode`. */
let lastDeleteQuery = "";

beforeEach(() => {
  requests = [];
  currentTask = task;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const body =
        request.method === "GET" ? undefined : await request.json().catch(() => undefined);
      requests.push({ method: request.method, path: url.pathname, body });
      if (request.method === "DELETE") lastDeleteQuery = url.search;
      if (request.method === "DELETE" && /^\/api\/(projects|life-areas)\//.test(url.pathname)) {
        return json({ batch_id: "b1" });
      }
      if (request.method !== "GET") return new Response(null, { status: 204 });
      switch (url.pathname) {
        case "/api/archive":
          return json({ areas: [], projects: [], routines: [] });
        case "/api/life-areas":
          return json([career]);
        case "/api/life-areas/1":
          return json(career);
        case "/api/metrics/9":
          return json(metric);
        case "/api/metrics/9/delete-preview":
          return json({
            groups: [
              {
                effect: "deleted",
                rows: [
                  { kind: "entries", counts: [{ of: "entries", count: 9 }] },
                  { kind: "targets", counts: [{ of: "targets", count: 1 }] },
                ],
              },
            ],
          });
        case "/api/projects/7":
          return json(project);
        case "/api/projects/7/delete-preview":
          return json({
            projects: 0,
            tasks: 2,
            events: 1,
            templates: 0,
            routine_steps: 0,
            metrics: 0,
            metrics_trashed_on_unlink: 0,
            total: 3,
          });
        case "/api/tasks/2":
          return json(currentTask);
        case "/api/routine-steps/1/delete-preview":
          return json({
            groups: [
              {
                effect: "deleted",
                rows: [
                  {
                    kind: "history",
                    counts: [
                      { of: "logs", count: 12 },
                      { of: "days", count: 12 },
                    ],
                  },
                ],
              },
            ],
            metrics: [{ id: "9", title: "Networking chats" }],
          });
        case "/api/events/3/delete-preview": {
          const scope = url.searchParams.get("scope");
          const row =
            scope === "following"
              ? { kind: "event", id: "3", title: "Standup", date: "2026-11-16", and_later: true }
              : {
                  kind: "event",
                  id: "3",
                  title: "Standup",
                  rrule: "FREQ=DAILY",
                  from_date: "2026-10-01",
                };
          return json({
            groups: scope === "this" ? [] : [{ effect: "deleted", rows: [row] }],
            past_occurrences: 7,
            has_upcoming: true,
          });
        }
        case "/api/events/3":
          return json(standup);
        case "/api/events/occurrences":
          return json([{ ...standup, event_id: "3", occurrence_date: "2026-11-16" }]);
        case "/api/events/3/occurrences/2026-11-16":
          return json({ ...standup, event_id: "3", occurrence_date: "2026-11-16" });
        default:
          return json([]);
      }
    }),
  );
});

afterEach(() => {
  act(() => {
    for (const item of usePendingDeletes.getState().pending)
      usePendingDeletes.getState().undo(item.key);
    usePendingDeletes.setState({ pending: [], failure: null });
    useDetailPanel.getState().close();
    useChangeToast.getState().dismiss();
  });
});

async function openPanel(
  target: Parameters<ReturnType<typeof useDetailPanel.getState>["open"]>[0],
) {
  renderApp("/areas/archived");
  act(() => useDetailPanel.getState().open(target));
  return screen.findByRole("complementary", { name: "Details" });
}

async function chooseFromMenu(panel: HTMLElement, name: RegExp | string) {
  const user = userEvent.setup();
  await user.click(await within(panel).findByRole("button", { name: "More actions" }));
  return { user, item: await screen.findByRole("menuitem", { name }) };
}

test("deleting a metric asks first and lists what goes with it", async () => {
  const panel = await openPanel({ kind: "metric", id: "9" });
  await within(panel).findByRole("textbox", { name: "Title" });
  const { user, item } = await chooseFromMenu(panel, "Delete metric");
  await user.click(item);

  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("Delete “Networking chats”?");
  const deleted = await within(dialog).findByRole("region", { name: "Deleted" });
  expect(deleted).toHaveTextContent("Entries9");
  expect(deleted).toHaveTextContent("Targets1");
  expect(dialog).toHaveTextContent("You can restore it from the Trash for 30 days");
  expect(writes()).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: "Delete metric" }));

  await waitFor(() =>
    expect(screen.queryByRole("complementary", { name: "Details" })).not.toBeInTheDocument(),
  );
  expect(writes()).toEqual([{ method: "DELETE", path: "/api/metrics/9", body: undefined }]);
  const toast = screen.getByText("Deleted “Networking chats” · In the Trash for 30 days");
  expect(
    within(toast.closest("[role=status]") as HTMLElement).queryByRole("button", { name: "Undo" }),
  ).not.toBeInTheDocument();
});

test("a step that feeds a metric can't be deleted, and the dialog names the metric", async () => {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <DeleteStepDialog step={routine.steps[0]} onClose={() => {}} />
    </QueryClientProvider>,
  );

  const dialog = await screen.findByRole("alertdialog");
  await waitFor(() =>
    expect(dialog).toHaveTextContent("It feeds Networking chats. Archive it instead."),
  );
  expect(within(dialog).getByRole("button", { name: "Delete step" })).toBeDisabled();
});

test("a repeating event asks which events to delete", async () => {
  const panel = await openPanel({ kind: "event", id: "3", day: "2026-11-16" });
  await within(panel).findByRole("textbox", { name: "Title" });
  const { user, item } = await chooseFromMenu(panel, "Delete event");
  await user.click(item);

  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).not.toHaveTextContent("Deleted");
  await waitFor(() => expect(dialog).toHaveTextContent("All events7 past · upcoming"));
  await user.click(within(dialog).getByRole("radio", { name: /This and following/ }));
  const deleted = await within(dialog).findByRole("region", { name: "Deleted" });
  expect(deleted).toHaveTextContent("StandupMon, Nov 16 and later");
  await user.click(within(dialog).getByRole("button", { name: "Delete event" }));

  await waitFor(() =>
    expect(writes()).toEqual([
      {
        method: "POST",
        path: "/api/events/3/occurrences/2026-11-16/delete",
        body: { scope: "following" },
      },
    ]),
  );
});

test("a project with items asks whether its contents go to the Trash too", async () => {
  const panel = await openPanel({ kind: "project", id: "7" });
  await within(panel).findByRole("textbox", { name: "Title" });
  const { user, item } = await chooseFromMenu(panel, /^Delete project/);
  await user.click(item);

  const dialog = await screen.findByRole("alertdialog");
  const everything = await within(dialog).findByRole("radio", {
    name: /Move everything to the Trash/,
  });
  expect(everything).toBeChecked();
  expect(dialog).toHaveTextContent("2 tasks · 1 event");
  await user.click(within(dialog).getByRole("radio", { name: /Keep its contents/ }));
  await user.click(within(dialog).getByRole("button", { name: "Delete project" }));

  await waitFor(() =>
    expect(writes()).toEqual([{ method: "DELETE", path: "/api/projects/7", body: undefined }]),
  );
  expect(lastDeleteQuery).toBe("?mode=unlink");
  expect(await screen.findByText("Moved “Resume & portfolio” to the Trash")).toBeInTheDocument();
});

test("a recurring occurrence can only be cancelled", async () => {
  currentTask = { ...task, template_id: "5", occurrence_date: "2026-11-16" };
  const panel = await openPanel({ kind: "task", id: "2" });
  await within(panel).findByRole("textbox", { name: "Title" });
  const { user, item } = await chooseFromMenu(panel, "Cancel task");

  expect(screen.queryByRole("menuitem", { name: /Delete/ })).not.toBeInTheDocument();
  await user.click(item);
  await waitFor(() =>
    expect(writes()).toEqual([{ method: "POST", path: "/api/tasks/2/cancel", body: undefined }]),
  );
});

test("deleting a task waits behind an undo toast, and Undo cancels it", async () => {
  const panel = await openPanel({ kind: "task", id: "2" });
  await within(panel).findByRole("textbox", { name: "Title" });
  const { user, item } = await chooseFromMenu(panel, "Delete task");
  await user.click(item);

  // The sidebar's drag-and-drop has its own (empty) status region.
  const toast = (await screen.findByText(/Deleted “Update resume”/)).closest('[role="status"]');
  if (!(toast instanceof HTMLElement)) throw new Error("No undo toast");
  expect(screen.queryByRole("complementary", { name: "Details" })).not.toBeInTheDocument();
  await user.click(within(toast).getByRole("button", { name: "Undo" }));

  expect(screen.queryByText(/Deleted “Update resume”/)).not.toBeInTheDocument();
  expect(writes()).toEqual([]);
});

test("closing the toast deletes a subtask at once", async () => {
  const panel = await openPanel({ kind: "task", id: "2" });
  const subtasks = await within(panel).findByRole("region", { name: "Subtasks" });
  const user = userEvent.setup();
  await user.click(within(subtasks).getByRole("button", { name: "Delete Fix formatting" }));

  expect(within(subtasks).queryByText("Fix formatting")).not.toBeInTheDocument();
  const toast = (await screen.findByText(/Deleted “Fix formatting”/)).closest(
    "[role=status]",
  ) as HTMLElement;
  await user.click(within(toast).getByRole("button", { name: "Close" }));

  await waitFor(() =>
    expect(writes()).toEqual([{ method: "DELETE", path: "/api/subtasks/21", body: undefined }]),
  );
});
