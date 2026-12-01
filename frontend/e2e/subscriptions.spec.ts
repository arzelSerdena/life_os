import { expect, type Page, test } from "@playwright/test";
import { addDays, createArea, createRoutine, serverToday, unique } from "./api.ts";

// Subscribed calendars. The e2e API never reaches the internet, so Settings is tested with
// addresses that fail (an error badge), and the read-only rendering with events added to
// the API's answers on their way to the page.

type External = {
  id: string;
  calendar_id: string;
  calendar_name: string;
  color: string;
  title: string;
  location: string | null;
  notes: string | null;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  is_external: true;
};

const external = (title: string, day: string, overrides: Partial<External> = {}): External => ({
  id: `00000000-0000-7000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`,
  calendar_id: "00000000-0000-7000-8000-000000000001",
  calendar_name: "Team calendar",
  color: "teal",
  title,
  location: "Cafe",
  notes: "Bring the slides",
  start_date: day,
  end_date: day,
  start_time: null,
  end_time: null,
  is_external: true,
  ...overrides,
});

/** Adds `events` to every day of `/api/days` that they cover. */
async function withExternalDays(page: Page, events: External[]) {
  await page.route(/\/api\/days(\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const day of body.days) {
      day.external_events = events.filter(
        (event) => event.start_date <= day.day && day.day <= event.end_date,
      );
    }
    await route.fulfill({ response, json: body });
  });
}

/** Records every request that would change something. */
function changes(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/api/"))
      seen.push(`${request.method()} ${request.url()}`);
  });
  return seen;
}

test("a subscribed calendar's events show read-only on the Calendar and can't be dragged", async ({
  page,
  request,
}) => {
  const today = await serverToday(request);
  const title = unique("Team offsite");
  await withExternalDays(page, [external(title, today)]);
  const writes = changes(page);
  await page.goto("/calendar");

  const shown = page.locator(".calendar-entry", { hasText: title }).first();
  await expect(shown).toBeVisible();
  await expect(shown.locator('[data-external="true"]')).toBeVisible();
  await expect(shown.getByRole("img", { name: "From Team calendar" })).toBeVisible();

  // Dragging it to the next day changes nothing.
  const next = page.locator(`.calendar-day[data-date="${addDays(today, 1)}"]`);
  const from = await shown.boundingBox();
  const to = await next.boundingBox();
  if (from && to) {
    await page.mouse.move(from.x + 10, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 30, { steps: 15 });
    await page.mouse.up();
  }
  expect(writes).toEqual([]);

  // A click shows its details, with no way to open or edit it.
  await shown.getByRole("button", { name: title }).click();
  const card = page.getByRole("dialog", { name: "Item details" });
  await expect(card).toContainText("From Team calendar · read-only");
  await expect(card).toContainText("Cafe");
  await expect(card.getByRole("button", { name: "Open side panel" })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("Home lists today's subscribed events in the schedule", async ({ page, request }) => {
  // Past the first-run setup: an area and a routine. (Not a task: Tasks › All in the
  // shared database virtualizes from 100 rows, which another spec relies on staying under.)
  await createArea(request, unique("Work"));
  await createRoutine(request, { title: unique("Morning") });
  const title = unique("Standup from work");
  await page.route(/\/api\/home(\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.external_events = [
      external(title, body.today, { start_time: "23:58:00", end_time: "23:59:00" }),
    ];
    await route.fulfill({ response, json: body });
  });
  await page.goto("/home");

  const row = page.locator('li[data-external="true"]', { hasText: title });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Team calendar");
});

test("Settings subscribes to a calendar, shows why it couldn't be fetched, and removes it", async ({
  page,
}) => {
  const name = unique("Nowhere");
  await page.goto("/settings");
  const form = page.getByRole("form", { name: "Subscribe to a calendar" });

  // Plain http is refused before anything is saved.
  await form.getByRole("textbox", { name: "Calendar name" }).fill(name);
  await form.getByRole("textbox", { name: "Calendar address" }).fill("http://example.com/a.ics");
  await form.getByRole("button", { name: "Subscribe" }).click();
  await expect(form.getByRole("alert")).toContainText("Only https://");

  // A private address subscribes, with the reason it can't be fetched.
  await form.getByRole("textbox", { name: "Calendar address" }).fill("https://127.0.0.1/a.ics");
  await form.getByRole("button", { name: "Subscribe" }).click();
  const row = page.getByRole("listitem", { name });
  await expect(row).toContainText("private network");
  await expect(row.getByRole("img", { name: "Couldn't refresh" })).toBeVisible();

  // It shows in the Calendar's sidebar, where it can be hidden.
  await page.goto("/calendar");
  await expect(page.getByRole("checkbox", { name: `Show ${name}` })).toBeChecked();
  await page.getByRole("checkbox", { name: `Show ${name}` }).click();
  await expect(page.getByRole("checkbox", { name: `Show ${name}` })).not.toBeChecked();

  await page.goto("/settings");
  await page.getByRole("listitem", { name }).getByRole("button", { name: "Remove…" }).click();
  await page
    .getByRole("alertdialog", { name: `Unsubscribe from “${name}”?` })
    .getByRole("button", { name: "Unsubscribe", exact: true })
    .click();
  await expect(page.getByRole("listitem", { name })).toHaveCount(0);
});
