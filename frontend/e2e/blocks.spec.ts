import { type APIRequestContext, expect, test } from "@playwright/test";
import { addDays, createArea, createProject, postTask, serverToday, unique } from "./api.ts";

// Plan › Blocks against a real API (slice 1): the library of named durations and reusable
// steps, a parent block built from two child blocks (one level only), and scheduling. The
// Blocks tab is a split view: the blocks on the left, the selected one (`?block=`) edited
// on the right.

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
  await page.getByRole("button", { name: "New block" }).first().click();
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
  // The new block is selected in the left pane; the main sidebar lists no single blocks.
  const blocks = page.getByRole("navigation", { name: "Blocks" });
  await expect(blocks.getByRole("link", { name: parent })).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("complementary", { name: "Main" }).getByRole("link", { name: parent }),
  ).toHaveCount(0);

  // The child is now used inside a parent, so it can't take child blocks of its own. Its old
  // page address opens it in the split view.
  await page.goto(`/areas/blocks/${child.id}`);
  await expect(page).toHaveURL(new RegExp(`/areas/blocks\\?block=${child.id}$`));
  await expect(blocks.getByRole("link", { name: child.title })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByText(`Child block in ${parent}`)).toBeVisible();
  await page.getByRole("button", { name: "Add child block" }).click();
  await expect(page.getByText("blocks nest one level")).toBeVisible();
});

test("a block is scheduled to repeat at a start time, and paused", async ({ page, request }) => {
  const block = await learningBlock(request);

  await page.goto(`/areas/blocks?block=${block.id}`);
  await expect(page.getByRole("radio", { name: /^Schedules/ })).toHaveCount(0);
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

  // The schedule stays with its block when the block is opened again from the left pane.
  await page.goto("/areas/blocks");
  await page
    .getByRole("navigation", { name: "Blocks" })
    .getByRole("link", { name: block.title })
    .click();
  await expect(page.getByRole("textbox", { name: "Block name" })).toHaveValue(block.title);
  await expect(schedule.getByText("Every day")).toBeVisible();
  await expect(schedule.getByText("Paused")).toBeVisible();
});

// Slice 2: a block's day. Its slot is filled from the day's tasks, its step is checked off,
// and shifting its start in the detail panel moves the task in it.
test("a block on today takes a task, checks a step off and shifts its time", async ({
  page,
  request,
}) => {
  const stepTitle = unique("Recall");
  const step = await post<{ id: number }>(request, "/api/blocks/steps", {
    title: stepTitle,
    default_minutes: 5,
  });
  const template = await post<Template>(request, "/api/blocks/templates", {
    title: unique("Study"),
  });
  const items = `/api/blocks/templates/${template.id}/items`;
  await post(request, items, { kind: "task_slot", slot_label: "Focus", duration_minutes: 25 });
  await post(request, items, { kind: "block_step", block_step_id: step.id });
  await post(request, "/api/blocks/schedules", {
    block_template_id: template.id,
    start_time: "09:00",
  });
  // Home shows its first-run card until there is a life area.
  await createArea(request, unique("Learning"));
  const task = await post<{ id: number; title: string }>(request, "/api/tasks", {
    title: unique("Read chapter"),
  });

  await page.goto("/home");
  const card = page.getByRole("listitem", { name: template.title });
  await card.getByRole("button", { name: "Pick task for Focus" }).click();
  await page.getByRole("button", { name: task.title }).click();
  await expect(card.getByRole("button", { name: task.title, exact: true })).toBeVisible();

  // The box follows the saved state, so it turns checked once the block reloads.
  await card.getByRole("checkbox", { name: `Mark ${stepTitle} done` }).click();
  await expect(card.getByRole("checkbox", { name: `Mark ${stepTitle} not done` })).toBeChecked();
  await expect(card.getByText("1/2")).toBeVisible();

  await card.getByRole("button", { name: template.title, exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Details" });
  await panel.getByRole("button", { name: "Start time" }).click();
  await page.getByLabel("Starts at").fill("10:00");
  await page.keyboard.press("Escape");

  await expect
    .poll(async () => {
      const response = await request.get(`/api/tasks/${task.id}`);
      return ((await response.json()) as { scheduled_time: string | null }).scheduled_time;
    })
    .toBe("10:00:00");
  await expect(panel.getByRole("button", { name: /^Back to/ })).toBeVisible();
});

test("a block's tasks sit inside its card on Tasks › All and the project's Board", async ({
  page,
  request,
}) => {
  // Past Next 7 days, so the block doesn't crowd the day boards other specs drag on.
  const day = addDays(await serverToday(request), 10);
  const template = await learningBlock(request);
  const schedule = await post<{ id: number }>(request, "/api/blocks/schedules", {
    block_template_id: template.id,
    starts_on: day,
    start_time: "09:00",
  });
  const area = await createArea(request, unique("Learning"));
  const project = await createProject(request, area, unique("Course"));
  const task = await postTask(request, { project_id: project.id, title: unique("Watch lecture") });
  await post(request, `/api/blocks/days/${schedule.id}/${day}/attach`, {
    task_id: task.id,
    position: 0,
  });

  await page.goto("/tasks/all");
  const onAll = page.getByRole("listitem", { name: template.title });
  await expect(onAll.getByRole("button", { name: task.title, exact: true })).toBeVisible();
  await expect(onAll.getByRole("button", { name: "+1 other step" })).toBeVisible();

  await page.goto(`/projects/${project.id}?view=board`);
  const onBoard = page.getByRole("listitem", { name: template.title });
  await expect(onBoard.getByRole("button", { name: task.title, exact: true })).toBeVisible();

  // "+1 other step" opens the whole block's day in the panel.
  await onBoard.getByRole("button", { name: "+1 other step" }).click();
  await expect(
    page.getByRole("complementary", { name: "Details" }).getByText(template.title).first(),
  ).toBeVisible();
});

// Slice 4: the block timer. Play on today's block runs its first step in the runner bar;
// time up waits for Done, which checks the step off, records the time and moves on.
test("the block timer runs a step, waits when time is up, and records the time", async ({
  page,
  request,
}) => {
  const warmUp = unique("Warm-up");
  const recall = unique("Recall");
  const template = await post<Template>(request, "/api/blocks/templates", {
    title: unique("Sprint"),
  });
  const items = `/api/blocks/templates/${template.id}/items`;
  for (const [title, minutes] of [
    [warmUp, 1],
    [recall, 5],
  ] as const) {
    const step = await post<{ id: number }>(request, "/api/blocks/steps", {
      title,
      default_minutes: minutes,
    });
    await post(request, items, { kind: "block_step", block_step_id: step.id });
  }
  // Untimed, so it neither rings nor moves anything on today's boards; deleted at the end.
  const schedule = await post<{ id: number }>(request, "/api/blocks/schedules", {
    block_template_id: template.id,
  });
  // Home shows its first-run card until there is a life area and a task.
  await createArea(request, unique("Focus"));
  await postTask(request, { title: unique("Someday") });
  const today = await serverToday(request);

  try {
    await page.clock.install();
    await page.goto("/home");
    const card = page.getByRole("listitem", { name: template.title });
    await card.getByRole("button", { name: `Start ${template.title}` }).click();

    // The compact focus pill: the step, its clock in the tab title, and Pause.
    const bar = page.getByRole("region", { name: "Block timer" });
    await expect(bar.getByRole("button", { name: warmUp })).toBeVisible();
    await expect(page).toHaveTitle(/ · Focus · Evern$/);
    await bar.getByRole("button", { name: warmUp }).click();
    await expect(bar.getByText(`Next: ${recall} · 5m`)).toBeVisible();
    await expect(card.getByRole("button", { name: `Pause ${template.title}` })).toBeVisible();

    await bar.getByRole("button", { name: "Pause" }).click();
    await expect(bar.getByRole("button", { name: "Resume" })).toBeVisible();
    await bar.getByRole("button", { name: "Resume" }).click();

    await page.clock.fastForward("01:05");
    await expect(bar.getByText("Time's up")).toBeVisible();
    await expect(bar.getByRole("timer")).toHaveText(/^\+0:0\d$/);

    await bar.getByRole("button", { name: "Done", exact: true }).click();
    await expect(bar.getByText(recall)).toBeVisible();
    await expect(bar.getByText("Last step")).toBeVisible();
    await expect
      .poll(async () => {
        const response = await request.get(`/api/blocks/days/${schedule.id}/${today}`);
        const day = (await response.json()) as {
          items: { status: string; actual_seconds: number }[];
        };
        return [day.items[0].status, day.items[0].actual_seconds >= 60];
      })
      .toEqual(["done", true]);
    await expect(card.getByRole("checkbox", { name: `Mark ${warmUp} not done` })).toBeChecked();

    // After fastForward, Playwright's click waits forever for the button to be stable
    // under the fake clock, though it holds still; pressing it from the keyboard skips that.
    await bar.getByRole("button", { name: "Stop the timer" }).press("Enter");
    await expect(bar).toBeHidden();
    await expect(page).not.toHaveTitle(/Focus/);
  } finally {
    await request.delete(`/api/blocks/templates/${template.id}`);
  }
});
