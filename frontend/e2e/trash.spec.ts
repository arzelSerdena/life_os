import { expect, test } from "@playwright/test";
import { createArea, createProject, createTask, postTask, unique } from "./api.ts";

// The Trash at /trash, against a real API. Other specs share the database, so each test
// searches for its own rows.

test("deleting a project with tasks asks, and the Trash restores it all", async ({
  page,
  request,
}) => {
  const area = await createArea(request, unique("Career"), "teal");
  const project = await createProject(request, area, unique("Portfolio"));
  const task = await createTask(request, project, unique("Case study"));

  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: `More actions for ${project.title}` }).click();
  await page.getByRole("menuitem", { name: "Delete project" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("radio", { name: /Move everything to the Trash/ })).toBeChecked();
  await expect(dialog).toContainText("1 task");
  await dialog.getByRole("button", { name: "Delete project", exact: true }).click();
  await expect(page.getByText(`Moved “${project.title}” to the Trash`)).toBeVisible();
  expect((await request.get(`/api/tasks/${task.id}`)).status()).toBe(404);

  await page.getByRole("link", { name: "Trash", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trash" })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the Trash" }).fill(project.title);
  const row = page.getByRole("listitem").filter({ hasText: project.title });
  await expect(row).toContainText("Project · with 1 item · Expires in 30 days");

  await row.getByRole("button", { name: `Restore “${project.title}”` }).click();
  await expect(page.getByText(`Restored “${project.title}”`)).toBeVisible();
  await expect(row).toHaveCount(0);
  expect((await request.get(`/api/tasks/${task.id}`)).ok()).toBe(true);
});

test("Delete forever removes an item from the Trash for good", async ({ page, request }) => {
  const area = await createArea(request, unique("Home"), "ochre");
  const task = await postTask(request, { title: unique("Fix the tap"), life_area_id: area.id });
  expect((await request.delete(`/api/tasks/${task.id}`)).ok()).toBe(true);

  await page.goto("/trash");
  await page.getByRole("searchbox", { name: "Search the Trash" }).fill(task.title);
  const row = page.getByRole("listitem").filter({ hasText: task.title });
  await row.getByRole("button", { name: `Delete “${task.title}” forever` }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Can’t be undone");
  await dialog.getByRole("button", { name: "Delete forever" }).click();

  await expect(row).toHaveCount(0);
  await expect(page.getByText("Nothing in the Trash matches.")).toBeVisible();
  // Other specs share the sidebar: leave it as it was.
  expect((await request.delete(`/api/life-areas/${area.id}`)).ok()).toBe(true);
});
