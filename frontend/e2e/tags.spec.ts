import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { createArea, postTask, serverToday, unique } from "./api.ts";

// Tags (picked in the detail panel, shown on cards, managed in Settings) and the Ctrl K
// palette's full-text search and `>` commands, against a real API.

let tagCounter = 0;
/** A tag name no other test uses (no spaces). */
const tagName = (stem: string) => `${stem}-${Date.now().toString(36)}${tagCounter++}`;

const field = (page: Page) => page.getByRole("combobox", { name: "Search or run a command" });

async function postTag(request: APIRequestContext, name: string) {
  const response = await request.post("/api/tags", { data: { name } });
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as { id: string; name: string };
}

test("a tag made in a task's panel shows on its card and finds it with #", async ({
  page,
  request,
}) => {
  const today = await serverToday(request);
  const area = await createArea(request, unique("Work"), "indigo");
  const task = await postTask(request, {
    life_area_id: area.id,
    title: unique("Draft the brief"),
    scheduled_date: today,
    priority: "medium",
  });
  const name = tagName("focus");

  await page.goto("/tasks/today");
  await page.getByRole("button", { name: task.title, exact: true }).first().click();
  const panel = page.getByRole("complementary", { name: "Details" });
  await panel.getByRole("button", { name: "Add property" }).click();
  await page.getByRole("menuitem", { name: "Tags" }).click();
  await panel.getByRole("button", { name: "Tags", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Tags" });
  await picker.getByRole("textbox", { name: "Find or create a tag" }).fill(`#${name}`);
  await expect(picker.getByRole("button", { name: `Create #${name}` })).toBeVisible();
  await picker.getByRole("textbox", { name: "Find or create a tag" }).press("Enter");
  await expect(picker.getByRole("button", { name: `#${name}` })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: `Tags: #${name}` })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.locator("li", { hasText: task.title }).first()).toContainText(`#${name}`);

  await page.keyboard.press("Control+k");
  await field(page).fill(`#${name}`);
  await expect(page.getByRole("option", { name: new RegExp(task.title) })).toContainText(
    `#${name}`,
  );
});

test("Ctrl K finds a task by a word in its notes, and > lists only commands", async ({
  page,
  request,
}) => {
  const word = `marmalade${Date.now().toString(36)}`;
  const task = await postTask(request, {
    title: unique("Shopping"),
    notes: `Oranges for the ${word} jars`,
  });

  await page.goto("/home");
  await page.keyboard.press("Control+k");
  await field(page).fill(word.slice(0, -2));
  const row = page.getByRole("option", { name: new RegExp(task.title) });
  await expect(row).toContainText(`Notes: Oranges for the ${word} jars`);

  await field(page).fill("> inbox");
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("option", { name: /Go to Inbox/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/tasks\/inbox$/);

  // Opened items come back under Recent before anything is typed.
  await page.keyboard.press("Control+k");
  await field(page).fill(word);
  await row.click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("option", { name: new RegExp(task.title) })).toBeVisible();
});

test("Settings › Tags renames a tag and merges one into another", async ({ page, request }) => {
  const job = await postTag(request, tagName("job"));
  const work = await postTag(request, tagName("work"));
  const task = await postTask(request, { title: unique("Expenses"), tag_ids: [job.id] });
  const renamed = tagName("office");

  await page.goto("/settings");
  const tags = page.getByRole("list", { name: "Tags" });
  const row = (name: string) => tags.locator("li", { hasText: `#${name}` });

  await row(work.name)
    .getByRole("button", { name: `More for #${work.name}` })
    .click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const input = page.getByRole("textbox", { name: `Rename #${work.name}` });
  await input.fill(renamed);
  await input.press("Enter");
  await expect(row(renamed)).toBeVisible();

  await row(job.name)
    .getByRole("button", { name: `More for #${job.name}` })
    .click();
  await page.getByRole("menuitem", { name: "Merge into…" }).click();
  await page.getByRole("textbox", { name: "Find a tag" }).fill(renamed);
  await page
    .getByRole("dialog", { name: "Merge into" })
    .getByRole("button", { name: `#${renamed}`, exact: true })
    .click();
  await page.getByRole("button", { name: "Merge tags" }).click();
  await expect(page.getByText(`Merged #${job.name} into #${renamed}`)).toBeVisible();
  await expect(row(job.name)).toHaveCount(0);

  const after = await (await request.get(`/api/tasks/${task.id}`)).json();
  expect(after.tags.map((tag: { name: string }) => tag.name)).toEqual([renamed]);
});
