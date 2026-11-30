import { expect, test } from "@playwright/test";
import { createArea, postTask, serverToday, unique } from "./api.ts";

// The 3-tier shell at real window sizes: wide (docked sidebar), laptop (drawer from a slim
// strip) and phone (top bar, bottom nav, full-screen detail sheet). No page scrolls sideways.

async function noSidewaysScroll(page: import("@playwright/test").Page) {
  const overflow = (await page.evaluate(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  )) as number;
  expect(overflow).toBeLessThanOrEqual(0);
}

test("1440 px: the sidebar is docked beside the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/home");
  const sidebar = page.getByRole("complementary", { name: "Main" });
  await expect(sidebar).toBeVisible();
  await expect(page.getByRole("separator", { name: "Resize sidebar" })).toBeAttached();
  await expect(page.getByRole("navigation", { name: "Bottom navigation" })).toHaveCount(0);
  await noSidewaysScroll(page);
});

test("1024 px: the sidebar opens as a drawer and closes on navigation", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/home");
  await expect(page.getByRole("complementary", { name: "Main" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open sidebar (Ctrl B)" }).click();
  const drawer = page.getByRole("complementary", { name: "Main" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(drawer).toHaveCount(0);
  await noSidewaysScroll(page);
});

test("390 px: bottom nav, + capture, and a full-screen detail sheet", async ({ page, request }) => {
  const today = await serverToday(request);
  const area = await createArea(request, unique("Health"));
  const task = await postTask(request, {
    life_area_id: area.id,
    title: unique("Stretch"),
    scheduled_date: today,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/home");

  const bottom = page.getByRole("navigation", { name: "Bottom navigation" });
  await expect(bottom).toBeVisible();
  const todayTab = bottom.getByRole("link", { name: "Today" });
  const box = await todayTab.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await noSidewaysScroll(page);

  await todayTab.click();
  await expect(page).toHaveURL(/\/tasks\/today$/);
  await page.getByRole("button", { name: task.title, exact: true }).click();
  const sheet = page.getByRole("complementary", { name: "Details" });
  await expect(sheet).toBeVisible();
  const sheetBox = await sheet.boundingBox();
  expect(sheetBox?.width).toBe(390);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await bottom.getByRole("button", { name: "New task" }).click();
  await expect(page.getByRole("dialog", { name: "New task" })).toBeVisible();
});
