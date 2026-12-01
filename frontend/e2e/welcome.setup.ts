import { expect, test as setup } from "@playwright/test";

// Runs before every spec: a fresh database is a new account, so the welcome dialog would
// cover the first page. Finish it once through the real UI, starting empty so the specs'
// shared database holds only what they make.
setup("a new account finishes the welcome dialog", async ({ page }) => {
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Welcome to Evern")).toBeVisible();
  const starter = dialog.getByRole("switch", { name: "An example workspace" });
  // The switch's input sits under its track; people click the track.
  await dialog
    .locator("label", { has: page.getByRole("switch", { name: "An example workspace" }) })
    .locator('[data-slot="switch-control"]')
    .click();
  await expect(starter).not.toBeChecked();
  await dialog.getByRole("button", { name: "Get started" }).click();
  await expect(dialog).toBeHidden();

  const settings = await (await page.request.get("/api/settings")).json();
  expect(settings.onboarded_at).not.toBeNull();
  expect(settings.onboarding_seeded).toBe(false);
});
