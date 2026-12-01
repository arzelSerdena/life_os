import { expect, test } from "@playwright/test";

// Settings at /settings, against a real API. The tests share one database and run one at
// a time, so the settings are put back at the end.

test.afterEach(async ({ request }) => {
  await request.patch("/api/settings", { data: { open_on_start: "home", time_format: "12h" } });
});

test("Open on start and Time format save at once", async ({ page }) => {
  await page.goto("/home");
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();

  await page.getByRole("radio", { name: "Tasks" }).click();
  await page.getByRole("radio", { name: "24-hour" }).click();
  await expect(page.getByRole("radio", { name: "24-hour" })).toBeChecked();

  await page.goto("/");
  await expect(page).toHaveURL(/\/tasks/);
});

test("Export downloads a zip of the data", async ({ page }) => {
  await page.goto("/settings");

  const download = page.waitForEvent("download");
  await page.getByRole("group", { name: "Export all data" }).getByRole("button").click();

  expect((await download).suggestedFilename()).toMatch(/^life-os-\d{4}-\d{2}-\d{2}\.zip$/);
  await expect(
    page.getByRole("status").filter({ hasText: /Exported life-os-.*\.zip · / }),
  ).toBeVisible();
});

test("Back up downloads a JSON backup that restores as nothing new", async ({ page }, testInfo) => {
  await page.goto("/settings");

  const download = page.waitForEvent("download");
  await page
    .getByRole("group", { name: "Back up everything" })
    .getByRole("button", { name: "Back up" })
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^evern-backup-\d{4}-\d{2}-\d{2}\.json$/);

  const saved = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(saved);
  await page.getByLabel("Restore…").setInputFiles(saved);
  const dialog = page.getByRole("alertdialog", { name: /^Restore “evern-backup-/ });
  await dialog.getByRole("button", { name: "Restore", exact: true }).click();

  await expect(
    page.getByRole("status").filter({ hasText: "Nothing to restore: it’s all here already" }),
  ).toBeVisible();
});

test("Import CSV previews the rows and adds them as tasks", async ({ page, request }) => {
  const stamp = Date.now().toString(36);
  const csv = `Name,Due,Priority\nCSV first ${stamp},2026-12-20,high\nCSV second ${stamp},,\n`;
  await page.goto("/settings");

  await page.getByLabel("Import CSV…").setInputFiles({
    name: "tasks.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  const dialog = page.getByRole("alertdialog", { name: "Import tasks from “tasks.csv”" });
  await expect(dialog.getByText("Read as a spreadsheet · 2 tasks")).toBeVisible();
  await expect(dialog.getByText(`CSV first ${stamp}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Import 2 tasks" }).click();

  await expect(
    page.getByRole("status").filter({ hasText: /Imported 2 tasks · tagged #import-/ }),
  ).toBeVisible();
  const tasks: { title: string; priority: string; due_date: string | null }[] = await (
    await request.get("/api/tasks")
  ).json();
  const first = tasks.find((task) => task.title === `CSV first ${stamp}`);
  expect(first).toMatchObject({ priority: "high", due_date: "2026-12-20" });
  expect(tasks.some((task) => task.title === `CSV second ${stamp}`)).toBe(true);
});

test("an imported .ics event shows in the calendar feed, whose link can be regenerated", async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//e2e//EN",
    "BEGIN:VEVENT",
    `UID:e2e-${stamp}`,
    `SUMMARY:Imported ${stamp}`,
    "DTSTART;VALUE=DATE:20261220",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  await page.goto("/settings");

  await page.getByLabel("Import .ics…").setInputFiles({
    name: "work.ics",
    mimeType: "text/calendar",
    buffer: Buffer.from(ics),
  });
  await expect(page.getByRole("status").filter({ hasText: "Imported 1 event" })).toBeVisible();

  await page
    .getByRole("group", { name: "Calendar feed" })
    .locator('[data-slot="switch-control"]')
    .click();
  const link = page.getByRole("group", { name: "Feed link" });
  await expect(link).toContainText("/api/calendar/feed/");
  const url = (await link.getByText(/\/api\/calendar\/feed\//).textContent()) ?? "";
  expect(await (await request.get(url)).text()).toContain(`Imported ${stamp}`);

  await link.getByRole("button", { name: "Regenerate…" }).click();
  await page
    .getByRole("alertdialog", { name: "Regenerate the feed link?" })
    .getByRole("button", { name: "Regenerate", exact: true })
    .click();
  await expect(link).not.toContainText(url);
  expect((await request.get(url)).status()).toBe(404);

  await page
    .getByRole("group", { name: "Calendar feed" })
    .locator('[data-slot="switch-control"]')
    .click();
  await expect(page.getByRole("group", { name: "Feed link" })).toHaveCount(0);
});
