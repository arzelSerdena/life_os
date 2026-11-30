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
