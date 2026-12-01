import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { CalendarFeedRead } from "../../client/types.gen";
import { renderApp } from "../../test-utils";
import { feedUrl, icsImportMessage } from "./settings";

let requests: { method: string; path: string; body: unknown }[];
let feed: CalendarFeedRead;

const OFF: CalendarFeedRead = {
  enabled: false,
  path: null,
  include_events: true,
  include_timed_tasks: true,
  include_all_day_tasks: false,
  include_blocks: false,
};
const PATH = "/api/calendar/feed/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ.ics";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  requests = [];
  feed = OFF;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method !== "GET") {
        const text = await request.text();
        requests.push({
          method: request.method,
          path: url.pathname,
          body: text ? JSON.parse(text) : null,
        });
      }
      switch (`${request.method} ${url.pathname}`) {
        case "GET /api/settings":
          return json({
            open_on_start: "home",
            time_format: "12h",
            day_ends_at: 0,
            theme: "system",
            timezone: "UTC",
            week_starts_on: 0,
            enabled_modules: {},
            onboarding_seeded: false,
            onboarded_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-11-18T00:00:00Z",
          });
        case "GET /api/calendar/feed":
          return json(feed);
        case "POST /api/calendar/feed/regenerate":
          feed = { ...feed, enabled: true, path: PATH };
          return json(feed);
        case "PATCH /api/calendar/feed":
          return json({ ...feed, include_blocks: true });
        case "POST /api/import/ics":
          return json({ imported: 2, duplicates: 1, warnings: 0, messages: [] });
        default:
          return json([]);
      }
    }),
  );
});

function row(name: string) {
  return screen.findByRole("group", { name });
}

test("turning the feed on shows its link and what it holds", async () => {
  const user = userEvent.setup();
  renderApp("/settings");

  expect(await row("Import a calendar file")).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Feed link" })).not.toBeInTheDocument();
  await user.click(within(await row("Calendar feed")).getByRole("switch"));

  const link = await row("Feed link");
  expect(within(link).getByText(`http://localhost:3000${PATH}`)).toBeInTheDocument();
  expect(requests).toEqual([{ method: "POST", path: "/api/calendar/feed/regenerate", body: null }]);
  expect(within(await row("Show events")).getByRole("switch")).toBeChecked();
  const blocks = within(await row("Show blocks")).getByRole("switch");
  expect(blocks).not.toBeChecked();

  await user.click(blocks);
  await waitFor(() =>
    expect(requests.at(-1)).toEqual({
      method: "PATCH",
      path: "/api/calendar/feed",
      body: { include_blocks: true },
    }),
  );
});

test("regenerating the link asks first", async () => {
  feed = { ...OFF, enabled: true, path: PATH };
  const user = userEvent.setup();
  renderApp("/settings");

  await user.click(within(await row("Feed link")).getByRole("button", { name: "Regenerate…" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Regenerate the feed link?" });
  await user.click(within(dialog).getByRole("button", { name: "Regenerate" }));

  await waitFor(() =>
    expect(requests).toEqual([
      { method: "POST", path: "/api/calendar/feed/regenerate", body: null },
    ]),
  );
  expect(await screen.findByText("New feed link made")).toBeInTheDocument();
});

test("importing an .ics file sends its text and reports what came in", async () => {
  const user = userEvent.setup();
  renderApp("/settings");
  const content = "BEGIN:VCALENDAR\nEND:VCALENDAR\n";

  await user.upload(
    await screen.findByLabelText("Import .ics…"),
    new File([content], "work.ics", { type: "text/calendar" }),
  );

  await waitFor(() =>
    expect(requests).toEqual([
      { method: "POST", path: "/api/import/ics", body: { content, life_area_id: null } },
    ]),
  );
  expect(await screen.findByText("Imported 2 events · 1 already here")).toBeInTheDocument();
});

test("the helpers build the link and the import message", () => {
  expect(feedUrl("/api/calendar/feed/x.ics", "https://app.example")).toBe(
    "https://app.example/api/calendar/feed/x.ics",
  );
  expect(icsImportMessage({ imported: 0, duplicates: 3, warnings: 1, messages: [] })).toBe(
    "No new events · 3 already here · 1 couldn’t be read",
  );
  expect(icsImportMessage({ imported: 1, duplicates: 0, warnings: 0, messages: [] })).toBe(
    "Imported 1 event",
  );
});
