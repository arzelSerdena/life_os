import { expect, test } from "@playwright/test";
import {
  addDays,
  createArea,
  createProject,
  getTask,
  postTask,
  serverToday,
  unique,
} from "./api.ts";

// Real-browser checks of the Tasks boards against a real API and database: loading the
// week first (rollover), the placement rule, and completing with Undo.

test("Today lists overdue tasks first, and a completed task comes back with Undo", async ({
  page,
  request,
}) => {
  const today = await serverToday(request);
  const area = await createArea(request, unique("Career"));
  const late = await postTask(request, {
    life_area_id: area.id,
    title: unique("Update resume"),
    priority: "high",
    due_date: addDays(today, -2),
  });
  const now = await postTask(request, {
    life_area_id: area.id,
    title: unique("Reply to the recruiter"),
    priority: "high",
    scheduled_date: today,
  });
  const later = await postTask(request, {
    life_area_id: area.id,
    title: unique("Draft the pitch"),
    priority: "high",
    scheduled_date: addDays(today, 1),
  });

  await page.goto("/tasks/today");
  const high = page.getByRole("region", { name: "High" });
  await expect(high.getByRole("button", { name: /^Overdue/ })).toBeVisible();
  await expect(high.getByRole("button", { name: late.title })).toBeVisible();
  await expect(high.getByRole("button", { name: now.title })).toBeVisible();
  await expect(page.getByRole("button", { name: later.title })).toHaveCount(0);

  await high.getByRole("checkbox", { name: `Mark ${now.title} done` }).click();
  await expect(high.getByRole("button", { name: now.title })).toHaveCount(0);
  await expect(page.getByText(`Completed “${now.title}”`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(high.getByRole("button", { name: now.title })).toBeVisible();
});

test("All by area splits a column by project, and subgroups collapse", async ({
  page,
  request,
}) => {
  const area = await createArea(request, unique("Finance"), "teal");
  const project = await createProject(request, area, unique("Emergency fund"));
  const inProject = await postTask(request, {
    project_id: project.id,
    title: unique("Transfer to savings"),
  });
  const loose = await postTask(request, {
    life_area_id: area.id,
    title: unique("Review budget categories"),
  });

  await page.goto("/tasks/all");
  await page.getByRole("radio", { name: "Area" }).click();
  const column = page.getByRole("region", { name: area.title });
  const subgroup = column.getByRole("button", { name: `${project.title} 1`, exact: true });
  await expect(subgroup).toHaveAttribute("aria-expanded", "true");
  // The project's card leads its subgroup, then its task.
  await expect(column.getByRole("button", { name: project.title, exact: true })).toBeVisible();
  await expect(column.getByRole("button", { name: inProject.title })).toBeVisible();
  await expect(column.getByRole("button", { name: /^No project/ })).toBeVisible();
  await expect(column.getByRole("button", { name: loose.title })).toBeVisible();

  await subgroup.click();
  await expect(subgroup).toHaveAttribute("aria-expanded", "false");
  await expect(column.getByRole("button", { name: inProject.title })).toHaveCount(0);
  await subgroup.click();
  await expect(column.getByRole("button", { name: inProject.title })).toBeVisible();
});

test("Completed lists the tasks checked off", async ({ page, request }) => {
  const area = await createArea(request, unique("Home"), "ochre");
  const undated = await postTask(request, {
    life_area_id: area.id,
    title: unique("Fix the faucet"),
  });

  await page.goto("/tasks/all");
  const completed = page.waitForResponse(
    (response) =>
      response.request().method() !== "GET" &&
      response.url().includes(`/api/tasks/${undated.id}`) &&
      response.ok(),
  );
  await page.getByRole("checkbox", { name: `Mark ${undated.title} done` }).click();
  await completed;

  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Completed" })
    .click();
  const column = page.getByRole("region", { name: area.title });
  await expect(column.getByRole("button", { name: undated.title })).toBeVisible();
  await expect(column.getByText(/^Done /)).toBeVisible();
});

test("List view: J/K move, Space completes after a settle, and a double-click renames", async ({
  page,
  request,
}) => {
  const today = await serverToday(request);
  const area = await createArea(request, unique("Home"));
  const first = await postTask(request, {
    life_area_id: area.id,
    title: unique("Water plants"),
    scheduled_date: today,
    priority: "high",
  });
  const second = await postTask(request, {
    life_area_id: area.id,
    title: unique("Fold laundry"),
    scheduled_date: today,
    priority: "high",
  });

  await page.goto("/tasks/today");
  await page.getByRole("radio", { name: "List" }).click();
  const firstRow = page.getByRole("listitem", { name: first.title });
  const secondRow = page.getByRole("listitem", { name: second.title });
  await expect(firstRow).toBeVisible();

  await firstRow.focus();
  await page.keyboard.press("j");
  await expect(secondRow).toBeFocused();
  await page.keyboard.press("k");
  await expect(firstRow).toBeFocused();
  await page.keyboard.press(" ");
  await expect.poll(async () => (await getTask(request, first.id)).status).toBe("done");

  await secondRow.getByRole("button", { name: second.title }).dblclick();
  const field = page.getByRole("textbox", { name: "Task title" });
  await field.fill(`${second.title} and towels`);
  await field.press("Enter");
  await expect
    .poll(async () => (await getTask(request, second.id)).title)
    .toBe(`${second.title} and towels`);
  // The layout is remembered for the view.
  await page.reload();
  await expect(page.getByRole("radio", { name: "List" })).toBeChecked();
});
