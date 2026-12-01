import { expect, type Page, test } from "@playwright/test";
import {
  addDays,
  createArea,
  createProject,
  listTasks,
  postTask,
  postTemplate,
  serverToday,
  unique,
} from "./api.ts";

// Slice 2B.3 in a real browser: Smart Typing in New task, files in the detail panel,
// Promote to project, and Skip next on a recurring task.

const details = (page: Page) => page.getByRole("complementary", { name: "Details" });

async function openTask(page: Page, title: string) {
  await page.goto("/tasks/today");
  await page.getByRole("button", { name: title, exact: true }).click();
  await expect(details(page).getByRole("textbox", { name: "Title" })).toHaveValue(title);
}

test("Smart Typing files, tags, schedules and flags a new task", async ({ page, request }) => {
  const today = await serverToday(request);
  const area = await createArea(request, unique("Home"));
  const project = await createProject(request, area, unique("Kitchen reno"));
  const slug = project.title.toLowerCase().replace(/\s+/g, "-");
  const tag = `tiles-${Date.now().toString(36)}`;
  const title = unique("Order tiles");

  await page.goto("/tasks/all");
  await page.getByRole("button", { name: "New task" }).first().click();
  const modal = page.getByRole("dialog", { name: "New task" });
  const field = modal.getByRole("textbox", { name: "Title" });
  await field.fill(`${title} #${tag} !h @tomorrow +${slug} `);

  const chips = modal.getByRole("list", { name: "Smart Typing" });
  await expect(chips).toContainText(`New tag #${tag}`);
  await expect(chips).toContainText("High");
  await expect(chips).toContainText("Tomorrow");
  await expect(chips).toContainText(project.title);
  await expect(modal.getByRole("button", { name: "Owner" })).toHaveText(project.title);
  await expect(modal.getByRole("button", { name: "Priority" })).toHaveText("High");

  await modal.getByRole("button", { name: "Create task" }).click();
  await expect(modal).toHaveCount(0);

  const created = (await listTasks(request)).find((task) => task.title === title);
  expect(created).toMatchObject({
    priority: "high",
    scheduled_date: addDays(today, 1),
    project_id: project.id,
  });
  expect(((created?.tags ?? []) as { name: string }[]).map((t) => t.name)).toEqual([tag]);
});

test("a token kept as text stays in the title", async ({ page, request }) => {
  const title = unique("Learn C");

  await page.goto("/tasks/all");
  await page.getByRole("button", { name: "New task" }).first().click();
  const modal = page.getByRole("dialog", { name: "New task" });
  await modal.getByRole("textbox", { name: "Title" }).fill(`${title} !h`);
  await modal.getByRole("button", { name: "Keep !h as text" }).click();
  await modal.getByRole("button", { name: "Create task" }).click();
  await expect(modal).toHaveCount(0);

  const created = (await listTasks(request)).find((task) => task.title === `${title} !h`);
  expect(created).toMatchObject({ priority: "none" });
});

test("files are attached, shown, refused over 10 MB and deleted", async ({ page, request }) => {
  const today = await serverToday(request);
  const task = await postTask(request, { title: unique("File taxes"), scheduled_date: today });
  await openTask(page, task.title);
  const files = details(page).getByRole("region", { name: "Files" });

  await details(page)
    .getByLabel("Choose files to attach")
    .setInputFiles([
      { name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 test") },
      {
        name: "scan.png",
        mimeType: "image/png",
        // A 1×1 PNG.
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
          "base64",
        ),
      },
    ]);
  await expect(files.getByRole("link", { name: "receipt.pdf" })).toBeVisible();
  await expect(files.getByRole("button", { name: "Open scan.png" })).toBeVisible();

  // The image opens larger, from the stored file.
  await files.getByRole("button", { name: "Open scan.png" }).click();
  const lightbox = page.getByRole("dialog", { name: "scan.png" });
  await expect(lightbox.getByRole("img", { name: "scan.png" })).toBeVisible();
  await expect
    .poll(() =>
      lightbox
        .getByRole("img", { name: "scan.png" })
        .evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth),
    )
    .toBe(1);
  await lightbox.getByRole("button", { name: "Close" }).click();

  // Over 10 MB is refused at once.
  await details(page)
    .getByLabel("Choose files to attach")
    .setInputFiles({
      name: "talk.mov",
      mimeType: "video/quicktime",
      buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
    });
  await expect(files.getByRole("alert")).toContainText("Files can be at most 10 MB.");

  await files.getByRole("button", { name: "Delete receipt.pdf" }).hover();
  await files.getByRole("button", { name: "Delete receipt.pdf" }).click();
  await expect(files.getByRole("link", { name: "receipt.pdf" })).toHaveCount(0);
});

test("Promote to project turns a task and its subtasks into a project", async ({
  page,
  request,
}) => {
  const today = await serverToday(request);
  const area = await createArea(request, unique("Life"));
  const task = await postTask(request, {
    title: unique("Plan the move"),
    life_area_id: area.id,
    scheduled_date: today,
    subtasks: ["Book a van", "Pack books"],
  });
  await openTask(page, task.title);

  await details(page).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Promote to project" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Its 2 subtasks become the project’s tasks.");
  await confirm.getByRole("button", { name: "Promote to project" }).click();

  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByRole("heading", { name: task.title })).toBeVisible();
  await expect(page.getByRole("button", { name: "Book a van", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pack books", exact: true })).toBeVisible();
});

test("Skip next cancels a recurring task's next occurrence", async ({ page, request }) => {
  const today = await serverToday(request);
  const title = unique("Water plants");
  await postTemplate(request, { title, rrule: "FREQ=DAILY", starts_on: today });
  await openTask(page, title);

  await details(page).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Skip next" }).click();

  await expect(page.getByRole("status").filter({ hasText: `Skipped “${title}”` })).toBeVisible();
  const occurrence = (await listTasks(request)).find(
    (task) => task.title === title && task.occurrence_date === today,
  );
  expect(occurrence).toMatchObject({ status: "cancelled" });
});
