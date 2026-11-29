import { type APIRequestContext, expect, test } from "@playwright/test";
import { unique } from "./api.ts";

// Plan › Blocks against a real API (slice 1): the library of named durations and reusable
// steps, a parent block built from two child blocks (one level only), and scheduling.

type Template = { id: number; title: string };

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(path, { data });
  expect(response.ok(), `POST ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** A block with a 25-minute task slot and a 5-minute reusable step: 30 minutes. */
async function learningBlock(request: APIRequestContext): Promise<Template> {
  const step = await post<{ id: number }>(request, "/api/blocks/steps", {
    title: unique("Recall"),
    default_minutes: 5,
  });
  const template = await post<Template>(request, "/api/blocks/templates", {
    title: unique("Learning"),
  });
  const items = `/api/blocks/templates/${template.id}/items`;
  await post(request, items, { kind: "task_slot", duration_minutes: 25 });
  await post(request, items, { kind: "block_step", block_step_id: step.id });
  return template;
}

test("named durations and reusable steps are made in the library", async ({ page }) => {
  const duration = unique("Learning focus mode");
  const step = unique("Recall");

  await page.goto("/areas/blocks?tab=durations");
  await page.getByRole("textbox", { name: "Duration name" }).fill(duration);
  await page.getByRole("spinbutton", { name: "Duration minutes" }).fill("25");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("textbox", { name: `Rename ${duration}` })).toHaveValue(duration);
  await expect(page.getByRole("spinbutton", { name: `Minutes for ${duration}` })).toHaveValue("25");

  await page.getByRole("radio", { name: /^Steps/ }).click();
  await page.getByRole("textbox", { name: "Add step" }).fill(step);
  await page.getByRole("textbox", { name: "Add step" }).press("Enter");
  await expect(page.getByRole("textbox", { name: `Rename ${step}` })).toHaveValue(step);

  await page.getByRole("button", { name: `Length of ${step}` }).click();
  await page.getByRole("button", { name: new RegExp(`^${duration}`) }).click();
  await expect(page.getByRole("button", { name: `Length of ${step}` })).toHaveText(
    `${duration} · 25m`,
  );
});

test("a parent block holds the same child block twice, one level deep", async ({
  page,
  request,
}) => {
  const child = await learningBlock(request);
  const parent = unique("Morning deep work");

  await page.goto("/areas/blocks");
  await page
    .getByRole("complementary", { name: "Plan" })
    .getByRole("button", { name: "New block" })
    .click();
  const dialog = page.getByRole("dialog", { name: "New block" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(parent);
  await dialog.getByRole("button", { name: "Create block" }).click();
  await expect(page.getByRole("textbox", { name: "Block name" })).toHaveValue(parent);

  for (let time = 0; time < 2; time++) {
    await page.getByRole("button", { name: "Add child block" }).click();
    await page.getByRole("button", { name: new RegExp(`^${child.title}`) }).click();
  }

  const items = page.getByRole("list", { name: "Items" });
  await expect(items.getByRole("list", { name: `Inside ${child.title}` })).toHaveCount(2);
  await expect(page.getByTestId("block-total")).toHaveText("Total length 1h");
  await expect(
    page.getByRole("navigation", { name: "Blocks" }).getByRole("link", { name: parent }),
  ).toBeVisible();

  // The child is now used inside a parent, so it can't take child blocks of its own.
  await page.goto(`/areas/blocks/${child.id}`);
  await expect(page.getByText(`Child block in ${parent}`)).toBeVisible();
  await page.getByRole("button", { name: "Add child block" }).click();
  await expect(page.getByText("blocks nest one level")).toBeVisible();
});

test("a block is scheduled to repeat at a start time, and paused", async ({ page, request }) => {
  const block = await learningBlock(request);

  await page.goto(`/areas/blocks/${block.id}`);
  const form = page.getByRole("form", { name: "New schedule" });
  await form.getByRole("button", { name: "Repeat" }).click();
  await page.getByRole("button", { name: /^Every day/ }).click();
  await form.getByRole("button", { name: "Start time" }).click();
  await page.getByLabel("Starts at").fill("09:00");
  await page.keyboard.press("Escape");
  await expect(form.getByRole("button", { name: "Start time" })).toHaveText("9 – 9:30 AM");
  await form.getByRole("button", { name: "Schedule" }).click();

  const schedule = page.getByRole("list", { name: "Schedules" }).getByRole("listitem");
  await expect(schedule).toHaveCount(1);
  await expect(schedule.getByText("Every day")).toBeVisible();
  await expect(schedule.getByRole("button", { name: "Start time" })).toHaveText("9 – 9:30 AM");

  await schedule.getByRole("button", { name: "Pause" }).click();
  await expect(schedule.getByText("Paused")).toBeVisible();

  await page.goto("/areas/blocks?tab=schedules");
  const row = page.getByRole("listitem").filter({ hasText: block.title });
  await expect(row.getByText("Every day")).toBeVisible();
  await expect(row.getByText("Paused")).toBeVisible();
});
