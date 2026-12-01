import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { SettingsRead } from "../../client/types.gen";
import { PANEL_DEFAULT_WIDTH, useDetailPanel } from "../../stores/detailPanelStore";
import { SIDEBAR_DEFAULT_WIDTH, useSidebarStore } from "../../stores/sidebarStore";
import { renderApp } from "../../test-utils";

let settings: SettingsRead;
let requests: { method: string; path: string; body: unknown }[];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  useSidebarStore.setState({ collapsed: false, width: SIDEBAR_DEFAULT_WIDTH });
  useDetailPanel.setState({ width: PANEL_DEFAULT_WIDTH });
  requests = [];
  settings = {
    open_on_start: "home",
    time_format: "12h",
    day_ends_at: 0,
    theme: "system",
    timezone: "UTC",
    week_starts_on: 0,
    enabled_modules: {},
    onboarding_seeded: false,
    updated_at: "2026-11-18T00:00:00Z",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (request.method !== "GET") {
        const text = await request.text();
        requests.push({ method: request.method, path, body: text ? JSON.parse(text) : null });
      }
      if (path === "/api/settings" && request.method === "PATCH") {
        settings = { ...settings, ...(requests.at(-1)?.body as Partial<SettingsRead>) };
        return json(settings);
      }
      switch (path) {
        case "/api/settings":
          return json(settings);
        case "/api/about":
          return json({ version: "0.1.0", database: "evern_dev on 127.0.0.1:5432" });
        default:
          return json([]);
      }
    }),
  );
});

function row(name: string) {
  return screen.findByRole("group", { name });
}

test("the sidebar opens Settings: one column of sections", async () => {
  const user = userEvent.setup();
  renderApp("/areas");

  await user.click(await screen.findByRole("link", { name: "Settings" }));

  expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
  expect(
    screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
  ).toEqual(["General", "Modules", "Data", "About"]);
  expect(screen.queryByRole("complementary", { name: "Settings" })).not.toBeInTheDocument();
});

test("changes save at once", async () => {
  const user = userEvent.setup();
  renderApp("/settings");

  await user.click(await screen.findByRole("radio", { name: "Calendar" }));
  await user.click(screen.getByRole("radio", { name: "24-hour" }));
  await user.click(screen.getByRole("radio", { name: "Dark" }));

  await waitFor(() =>
    expect(requests.map((request) => request.body)).toEqual([
      { open_on_start: "calendar" },
      { time_format: "24h" },
      { theme: "dark" },
    ]),
  );
  expect(document.documentElement.dataset.theme).toBe("dark");
});

test("Data offers Export, and About shows the version and the database", async () => {
  renderApp("/settings");

  expect(
    within(await row("Export all data")).getByRole("button", { name: "Export" }),
  ).toBeInTheDocument();
  expect(await within(await row("Version")).findByText("0.1.0")).toBeInTheDocument();
  expect(
    within(await row("Database")).getByText("evern_dev on 127.0.0.1:5432"),
  ).toBeInTheDocument();
});

test("Reset layout puts the sizes back, and Undo restores them", async () => {
  useSidebarStore.setState({ width: 280 });
  useDetailPanel.setState({ width: 480 });
  const user = userEvent.setup();
  renderApp("/settings");

  expect(
    await within(await row("Reset layout")).findByText("Sidebar 280 px · Panel 480 px"),
  ).toBeInTheDocument();
  await user.click(within(await row("Reset layout")).getByRole("button", { name: "Reset" }));

  expect(useSidebarStore.getState().width).toBe(SIDEBAR_DEFAULT_WIDTH);
  expect(useDetailPanel.getState().width).toBe(PANEL_DEFAULT_WIDTH);
  expect(within(await row("Reset layout")).getByRole("button", { name: "Reset" })).toBeDisabled();
  expect(screen.getByText("Layout reset")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(useSidebarStore.getState().width).toBe(280);
  expect(useDetailPanel.getState().width).toBe(480);
});

test("opening the app goes where Open on start says", async () => {
  settings.open_on_start = "tasks";
  renderApp("/");

  await waitFor(() =>
    expect(screen.getByRole("link", { name: "All tasks" })).toHaveAttribute("aria-current", "page"),
  );
});
