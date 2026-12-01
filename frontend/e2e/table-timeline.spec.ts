import { expect, type Page, test } from "@playwright/test";
import {
  addDays,
  createArea,
  createProject,
  getTask,
  type Project,
  postTask,
  serverToday,
  unique,
} from "./api.ts";

// The Table and Timeline views against a real API: sorting and editing cells in place, and
// dragging Timeline bars to move and stretch a task's dates.

type TaskFields = {
  priority: string;
  estimate_minutes: number | null;
  scheduled_date: string | null;
  due_date: string | null;
};
const fieldsOf = async (request: Parameters<typeof getTask>[0], id: number) =>
  (await getTask(request, id)) as unknown as TaskFields;

async function openView(page: Page, project: Project, view: "table" | "timeline") {
  await page.goto(`/projects/${project.id}?view=${view}`);
  await expect(page.getByRole("heading", { name: project.title, level: 1 })).toBeVisible();
}

test("the project Table sorts by a column and edits priority and estimate in place", async ({
  page,
  request,
}) => {
  const area = await createArea(request, unique("Table area"));
  const project = await createProject(request, area, unique("Table project"));
  const zebra = await postTask(request, { project_id: project.id, title: "Zebra task" });
  await postTask(request, { project_id: project.id, title: "Apple task" });

  await openView(page, project, "table");
  const table = page.getByRole("table", { name: "Tasks" });
  const titles = table.getByRole("rowheader");
  await expect(titles).toHaveText(["Zebra task", "Apple task"]);

  await table.getByRole("columnheader", { name: "Title" }).getByRole("button").click();
  await expect(titles).toHaveText(["Apple task", "Zebra task"]);
  await table.getByRole("columnheader", { name: "Title" }).getByRole("button").click();
  await expect(titles).toHaveText(["Zebra task", "Apple task"]);

  const row = table.getByRole("row", { name: "Zebra task" });
  await row.getByRole("button", { name: "Priority" }).click();
  await page.getByRole("menuitemradio", { name: "High" }).click();
  await expect(row.getByRole("button", { name: "Priority" })).toHaveText("High");

  await row.getByRole("button", { name: "Set estimate" }).click();
  await row.getByRole("textbox", { name: "Estimate" }).fill("45m");
  await row.getByRole("textbox", { name: "Estimate" }).press("Enter");
  await expect(row.getByRole("button", { name: "Estimate 45m" })).toBeVisible();

  await expect
    .poll(async () => {
      const task = await fieldsOf(request, zebra.id);
      return [task.priority, task.estimate_minutes];
    })
    .toEqual(["high", 45]);
});

test("Tasks › All switches to the Table layout", async ({ page, request }) => {
  const area = await createArea(request, unique("All table area"));
  const title = unique("Table row");
  await postTask(request, { life_area_id: area.id, title });

  await page.goto("/tasks/all");
  await page.getByRole("radio", { name: "Table" }).click();
  const table = page.getByRole("table", { name: "Tasks" });
  const row = table.getByRole("row", { name: title });
  // The tests share one database, so the list may pass 100 rows and render only those
  // near the scroll position: scroll down until the new row is drawn.
  await table.hover();
  await expect
    .poll(async () => {
      if ((await row.count()) > 0) return true;
      await page.mouse.wheel(0, 600);
      return false;
    })
    .toBe(true);
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeVisible();
  await expect(row.getByText(area.title)).toBeVisible();
});

test("Timeline bars move when dragged and stretch from an end", async ({ page, request }) => {
  const today = await serverToday(request);
  const area = await createArea(request, unique("Timeline area"));
  const project = await createProject(request, area, unique("Timeline project"));
  const task = await postTask(request, {
    project_id: project.id,
    title: "Ship it",
    scheduled_date: today,
    due_date: addDays(today, 1),
  });

  await openView(page, project, "timeline");
  await page.getByRole("radiogroup", { name: "Zoom" }).getByRole("radio", { name: "Week" }).click();
  const bar = page.getByRole("button", { name: /^Ship it, / });
  await expect(bar).toBeVisible();

  // Week zoom is 48 px a day: drag the bar two days right.
  let box = await bar.boundingBox();
  if (!box) throw new Error("No bar");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 96, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const fields = await fieldsOf(request, task.id);
      return [fields.scheduled_date, fields.due_date];
    })
    .toEqual([addDays(today, 2), addDays(today, 3)]);

  // Then stretch its right end one more day.
  await expect(bar).toHaveAccessibleName(/–/);
  box = await bar.boundingBox();
  if (!box) throw new Error("No bar");
  await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 3 + 48, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const fields = await fieldsOf(request, task.id);
      return [fields.scheduled_date, fields.due_date];
    })
    .toEqual([addDays(today, 2), addDays(today, 4)]);
});

test("a project's Table and List render only the rows on screen once there are 100+", async ({
  page,
  request,
}) => {
  const area = await createArea(request, unique("Long list area"));
  const project = await createProject(request, area, unique("Long list project"));
  for (let start = 0; start < 120; start += 20) {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        postTask(request, {
          project_id: project.id,
          title: `Row ${String(start + i).padStart(3, "0")}`,
        }),
      ),
    );
  }

  await openView(page, project, "table");
  const table = page.getByRole("table", { name: "Tasks" });
  await expect(table.getByRole("rowheader").first()).toBeVisible();
  expect(await table.getByRole("rowheader").count()).toBeLessThan(120);
  // Sorting descending brings the last task to the top.
  const title = table.getByRole("columnheader", { name: "Title" }).getByRole("button");
  await title.click();
  await title.click();
  await expect(table.getByRole("rowheader").first()).toHaveText("Row 119");

  // Loaded directly, not switched to, so the rows must appear without a second render.
  await page.goto(`/projects/${project.id}?view=list`);
  const list = page.getByRole("list", { name: "Tasks" });
  await expect(list.getByRole("listitem", { name: /^Row / }).first()).toBeVisible();
  expect(await list.getByRole("listitem", { name: /^Row / }).count()).toBeLessThan(120);
});
