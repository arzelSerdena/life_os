import { expect, test } from "@playwright/test";
import { postTask, unique } from "./api.ts";

// Browser reminders: turned on in Settings (the only place that asks for notifications),
// then a timed task starting soon shows the reminder toast with Snooze 10m and Open. Headless
// Chromium reports notifications as blocked, so this covers the in-app toast on its own.

test("a timed task starting soon shows a reminder that opens it", async ({ page, request }) => {
  const soon = new Date(Date.now() + 5 * 60_000);
  test.skip(soon.getUTCDate() !== new Date().getUTCDate(), "too close to midnight");
  const day = soon.toISOString().slice(0, 10);
  const time = `${soon.toISOString().slice(11, 16)}:00`;
  const title = unique("Call the dentist");
  await postTask(request, { title, scheduled_date: day, scheduled_time: time });

  await page.goto("/settings");
  const row = page.getByRole("group", { name: "Remind me about timed tasks and events" });
  // The switch's input sits under its track; people click the track.
  await row.locator('[data-slot="switch-control"]').click();
  await expect(row.getByRole("switch", { name: "Reminders" })).toBeChecked();

  // Other specs share the database, so another timed task may be due now too: find ours.
  const reminder = page
    .getByRole("region", { name: "Upcoming reminders" })
    .getByRole("alert")
    .filter({ hasText: title });
  await expect(reminder).toContainText(title);
  await expect(reminder).toContainText(/Starts in [45] min/);

  await reminder.getByRole("button", { name: "Open" }).click();
  await expect(reminder).toHaveCount(0);
  await expect(
    page.getByRole("complementary", { name: "Details" }).getByText(title).first(),
  ).toBeVisible();
});
