import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ProjectPageRead, ProjectRead, TaskRead } from "../../client/types.gen";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { emptyProjectPage, lifeArea, renderApp, taskRead } from "../../test-utils";

const career = lifeArea({ id: "1", title: "Career", color: "blue" });

const project = (overrides: Partial<ProjectRead> = {}): ProjectRead => ({
  id: "7",
  life_area_id: "1",
  parent_project_id: null,
  title: "Resume & portfolio",
  notes: null,
  start_date: "2026-10-20",
  due_date: "2026-11-30",
  status: "active",
  completed_at: null,
  cancelled_at: null,
  sort_order: 0,
  metrics_enabled: false,
  created_at: "2026-10-20T00:00:00Z",
  updated_at: "2026-10-20T00:00:00Z",
  sections: [{ id: "3", project_id: "7", title: "Resume", sort_order: 0 }],
  progress: { done: 3, total: 5 },
  has_items: true,
  ...overrides,
});

let page: ProjectPageRead;
let listTasks: TaskRead[];
let posts: string[];
let deletes: string[];
let patches: { path: string; body: unknown }[];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  posts = [];
  deletes = [];
  patches = [];
  listTasks = [];
  page = emptyProjectPage(career, project(), { pace: 26 / 41, pace_status: "on_pace" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "POST") {
        posts.push(url.pathname);
        return json({ title: "Portfolio", id: "4", project_id: "7", sort_order: 1 }, 201);
      }
      if (request.method === "PATCH") {
        const body = await request.json();
        patches.push({ path: url.pathname, body });
        listTasks = listTasks.map((t) => (url.pathname.endsWith(t.id) ? { ...t, ...body } : t));
        return json(listTasks.find((t) => url.pathname.endsWith(t.id)));
      }
      if (request.method === "DELETE") {
        deletes.push(url.pathname);
        return new Response(null, { status: 204 });
      }
      switch (url.pathname) {
        case "/api/life-areas":
          return json([career]);
        case "/api/projects":
          return json([page.project]);
        case "/api/projects/7":
          return json(page.project);
        case "/api/projects/7/page":
          return json(page);
        case "/api/tasks":
          return json(listTasks);
        case "/api/days":
          return json({
            start: "2026-11-14",
            days: [
              { day: "2026-11-14", events: [], routine_steps: [] },
              { day: "2026-11-15", events: [], routine_steps: [] },
            ],
          });
        default:
          return json([]);
      }
    }),
  );
});

afterEach(() => {
  act(() => useDetailPanel.getState().close());
});

test("the header shows the area, status, dates and progress against pace", async () => {
  renderApp("/projects/7");

  expect(await screen.findByRole("heading", { name: "Resume & portfolio" })).toBeInTheDocument();
  expect(screen.getByText("Active")).toBeInTheDocument();
  expect(screen.getByText("Oct 20 – Nov 30 · 16 days left")).toBeInTheDocument();
  expect(screen.getByText("60% · 3 of 5 tasks · on pace")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "60% done, 63% of the time passed" })).toBeInTheDocument();
});

test("a project with no due date says when it started", async () => {
  page = emptyProjectPage(
    career,
    project({ due_date: null, start_date: "2026-11-14", progress: { done: 0, total: 0 } }),
  );
  renderApp("/projects/7");

  expect(await screen.findByText("Started Nov 14 · no due date")).toBeInTheDocument();
  expect(screen.getByText("No sub-projects yet.")).toBeInTheDocument();
  expect(screen.getByText("No tasks yet.")).toBeInTheDocument();
  // The Routines card shows only while the project owns steps.
  expect(screen.queryByRole("heading", { name: "Routines" })).not.toBeInTheDocument();
});

test("task rows note their section", async () => {
  page = emptyProjectPage(career, project(), {
    overdue_tasks: [
      taskRead({
        title: "Update resume",
        life_area_id: "1",
        project_id: "7",
        section_id: "3",
        due_date: "2026-11-04",
      }),
    ],
    contents: { ...page.contents, open_tasks: 1 },
  });
  renderApp("/projects/7");

  const lists = await screen.findByRole("tabpanel");
  expect(within(lists).getByText("Resume · Overdue 10 days")).toBeInTheDocument();
});

test("Edit project opens the detail panel; Delete is offered with contents too", async () => {
  const user = userEvent.setup();
  renderApp("/projects/7");

  await user.click(
    await screen.findByRole("button", { name: "More actions for Resume & portfolio" }),
  );
  const menu = await screen.findByRole("menu");
  expect(within(menu).getByRole("menuitem", { name: /Delete project/ })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(within(menu).getByRole("menuitem", { name: "Put on hold" })).toBeInTheDocument();
  await user.click(within(menu).getByRole("menuitem", { name: "Edit project" }));
  expect(useDetailPanel.getState().target).toEqual({ kind: "project", id: "7" });
});

test("Add › Section creates a section in the project", async () => {
  const user = userEvent.setup();
  renderApp("/projects/7");

  await user.click(await screen.findByRole("button", { name: "Add" }));
  await user.click(await screen.findByRole("menuitem", { name: "Section" }));
  const dialog = await screen.findByRole("dialog", { name: "New section" });
  const create = within(dialog).getByRole("button", { name: "Create section" });
  expect(create).toBeDisabled();
  await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Portfolio");
  await user.click(create);

  await waitFor(() => expect(posts).toEqual(["/api/projects/7/sections"]));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "New section" })).not.toBeInTheDocument(),
  );
});

test("Board section menu deletes a section after confirmation", async () => {
  const user = userEvent.setup();
  renderApp("/projects/7");

  await user.click(await screen.findByRole("radio", { name: "Board" }));
  await user.click(await screen.findByRole("radio", { name: "Section" }));
  await user.pointer({
    keys: "[MouseRight]",
    target: await screen.findByRole("heading", { name: "Resume" }),
  });
  await user.click(await screen.findByRole("menuitem", { name: "Delete section" }));

  const dialog = await screen.findByRole("alertdialog", { name: /Delete “Resume”/ });
  await user.click(within(dialog).getByRole("button", { name: "Delete section" }));

  await waitFor(() => expect(deletes).toEqual(["/api/sections/3"]));
});

test("Board Next 7 days view shows No date and day columns", async () => {
  const user = userEvent.setup();
  renderApp("/projects/7?view=board");

  await user.click(await screen.findByRole("radio", { name: "Next 7 days" }));

  expect(await screen.findByRole("heading", { name: "No date" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Tomorrow" })).toBeInTheDocument();
});

test.each([
  ["/areas/projects/7", "Overview"],
  ["/tasks/projects/7", "Board"],
])("the old address %s opens the one project page (%s)", async (path, view) => {
  renderApp(path);

  expect(await screen.findByRole("heading", { name: "Resume & portfolio" })).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: view })).toBeChecked();
});

test("the breadcrumb links back to the area", async () => {
  renderApp("/projects/7");

  const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
  expect(within(crumbs).getByRole("link", { name: "Career" })).toHaveAttribute("href", "/areas/1");
});

test("List shows open tasks by section, then done ones", async () => {
  listTasks = [
    taskRead({ title: "Draft summary", life_area_id: "1", project_id: "7", section_id: "3" }),
    taskRead({ title: "Pick a template", life_area_id: "1", project_id: "7" }),
    taskRead({
      title: "Old draft",
      life_area_id: "1",
      project_id: "7",
      status: "done",
      completed_at: "2026-11-10T10:00:00Z",
    }),
  ];
  const user = userEvent.setup();
  renderApp("/projects/7");

  await user.click(await screen.findByRole("radio", { name: "List" }));

  const resume = await screen.findByRole("region", { name: "Resume" });
  expect(within(resume).getByText("Draft summary")).toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: "No section" })).getByText("Pick a template"),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: "Done" })).getByText("Old draft"),
  ).toBeInTheDocument();
});

test("Table sorts by a header and edits a cell in place", async () => {
  const user = userEvent.setup();
  listTasks = [
    taskRead({ title: "Later", project_id: "7", life_area_id: "1", due_date: "2026-11-28" }),
    taskRead({ title: "Sooner", project_id: "7", life_area_id: "1", due_date: "2026-11-20" }),
  ];
  renderApp("/projects/7?view=table");

  const table = await screen.findByRole("table", { name: "Tasks" });
  const titles = () =>
    within(table)
      .getAllByRole("rowheader")
      .map((cell) => cell.textContent);
  expect(titles()).toEqual(["Later", "Sooner"]);

  const due = within(table).getByRole("columnheader", { name: "Due" });
  await user.click(within(due).getByRole("button", { name: "Due" }));
  expect(titles()).toEqual(["Sooner", "Later"]);
  expect(due).toHaveAttribute("aria-sort", "ascending");

  const later = within(table).getByRole("row", { name: "Later" });
  await user.click(within(later).getByRole("button", { name: "Set estimate" }));
  await user.type(within(later).getByRole("textbox", { name: "Estimate" }), "1h 30m{Enter}");
  expect(await within(later).findByRole("button", { name: "Estimate 1h 30m" })).toBeInTheDocument();
  await waitFor(() =>
    expect(patches).toEqual([
      { path: `/api/tasks/${listTasks[0]?.id}`, body: { estimate_minutes: 90 } },
    ]),
  );
});

test("Timeline draws dated tasks as bars and moves them with the arrow keys", async () => {
  const user = userEvent.setup();
  listTasks = [
    taskRead({
      title: "Draft",
      project_id: "7",
      life_area_id: "1",
      scheduled_date: "2026-11-16",
      due_date: "2026-11-18",
    }),
    taskRead({ title: "Someday", project_id: "7", life_area_id: "1" }),
  ];
  renderApp("/projects/7?view=timeline");

  const bar = await screen.findByRole("button", { name: "Draft, Nov 16 – Nov 18" });
  const zoom = screen.getByRole("radiogroup", { name: "Zoom" });
  expect(within(zoom).getByRole("radio", { name: "Month" })).toBeChecked();
  expect(screen.getByTestId("timeline-today")).toBeInTheDocument();
  // A task with no dates is listed with an empty track.
  expect(screen.getByRole("button", { name: "Someday" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Someday,/ })).not.toBeInTheDocument();

  bar.focus();
  await user.keyboard("{ArrowRight}");
  await waitFor(() =>
    expect(patches[0]?.body).toEqual({ scheduled_date: "2026-11-17", due_date: "2026-11-19" }),
  );
  await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
  await waitFor(() =>
    expect(patches[1]?.body).toEqual({ scheduled_date: "2026-11-17", due_date: "2026-11-20" }),
  );
});

test("a parent's progress can include its sub-projects", async () => {
  const user = userEvent.setup();
  page = emptyProjectPage(career, project(), {
    sub_projects: [
      {
        id: "8",
        title: "Cover letter",
        status: "active",
        start: "2026-10-20",
        due_date: null,
        completed_on: null,
        done: 1,
        total: 5,
      },
    ],
  });
  renderApp("/projects/7");

  expect(await screen.findByText(/40% · 4 of 10 tasks/)).toBeInTheDocument();
  await user.click(screen.getByRole("checkbox", { name: "Include sub-projects" }));
  expect(screen.getByText(/60% · 3 of 5 tasks/)).toBeInTheDocument();
});
