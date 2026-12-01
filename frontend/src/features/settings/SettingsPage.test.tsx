import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { SettingsRead } from "../../client/types.gen";
import { PANEL_DEFAULT_WIDTH, useDetailPanel } from "../../stores/detailPanelStore";
import { useModules } from "../../stores/modulesStore";
import { useReminders } from "../../stores/remindersStore";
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
    onboarded_at: "2026-12-01T00:00:00Z",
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
      if (path === "/api/account" && request.method === "DELETE") {
        return new Response(null, { status: 204 });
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
  ).toEqual([
    "General",
    "Reminders",
    "Modules",
    "Tags",
    "Data",
    "Calendar sync",
    "Account",
    "About",
  ]);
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

test("Delete my account asks for the word, then deletes everything", async () => {
  const user = userEvent.setup();
  renderApp("/settings");

  await user.click(
    within(await row("Delete my account")).getByRole("button", { name: "Delete account…" }),
  );
  const dialog = await screen.findByRole("alertdialog", { name: "Delete your account?" });
  const confirm = within(dialog).getByRole("button", { name: "Delete account" });
  expect(confirm).toBeDisabled();

  await user.type(
    within(dialog).getByRole("textbox", { name: "Type DELETE to confirm" }),
    "delete",
  );
  expect(confirm).toBeDisabled();
  await user.clear(within(dialog).getByRole("textbox"));
  await user.type(within(dialog).getByRole("textbox"), "DELETE");
  await user.click(confirm);

  await waitFor(() =>
    expect(requests).toContainEqual({ method: "DELETE", path: "/api/account", body: null }),
  );
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
});

test("the sidebar's profile menu shows the plan and opens Settings", async () => {
  const user = userEvent.setup();
  renderApp("/areas");

  await user.click(await screen.findByRole("button", { name: "Account: Local user" }));
  const menu = await screen.findByRole("dialog", { name: "Account" });
  expect(within(menu).getByText("Free")).toBeInTheDocument();
  expect(within(menu).queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();

  await user.click(within(menu).getByRole("button", { name: "Settings" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
});

test("a device in another time zone is offered a switch to it", async () => {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    timeZone: "Asia/Manila",
  } as Intl.ResolvedDateTimeFormatOptions);
  localStorage.clear();
  const user = userEvent.setup();
  renderApp("/settings");

  const prompt = await screen.findByRole("region", { name: "Time zone" });
  expect(prompt).toHaveTextContent("This device is on Manila time; Evern uses UTC.");
  await user.click(within(prompt).getByRole("button", { name: "Use Manila" }));

  await waitFor(() =>
    expect(requests).toContainEqual({
      method: "PATCH",
      path: "/api/settings",
      body: { timezone: "Asia/Manila" },
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Time zone" })).not.toBeInTheDocument(),
  );
  vi.restoreAllMocks();
});

test("Keep hides the time-zone prompt for that pair of zones", async () => {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    timeZone: "Europe/Paris",
  } as Intl.ResolvedDateTimeFormatOptions);
  localStorage.clear();
  const user = userEvent.setup();
  renderApp("/settings");

  const prompt = await screen.findByRole("region", { name: "Time zone" });
  await user.click(within(prompt).getByRole("button", { name: "Keep" }));

  expect(screen.queryByRole("region", { name: "Time zone" })).not.toBeInTheDocument();
  expect(requests.filter((request) => request.method === "PATCH")).toEqual([]);
  vi.restoreAllMocks();
});

test("turning on Reminders is what asks for notifications, once", async () => {
  const requestPermission = vi.fn(async () => "granted" as NotificationPermission);
  vi.stubGlobal(
    "Notification",
    Object.assign(vi.fn(), { permission: "default", requestPermission }),
  );
  useReminders.setState({ enabled: false, leadMinutes: 10 });
  const user = userEvent.setup();
  renderApp("/settings");

  const reminders = await row("Remind me about timed tasks and events");
  expect(requestPermission).not.toHaveBeenCalled();
  expect(within(await row("When")).getByRole("button", { name: "Remind me" })).toBeDisabled();

  await user.click(within(reminders).getByRole("switch", { name: "Reminders" }));
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(useReminders.getState().enabled).toBe(true);
  expect(within(await row("When")).getByRole("button", { name: "Remind me" })).toBeEnabled();
  vi.unstubAllGlobals();
});

test("a module switch turns the module off", async () => {
  useModules.setState({ enabled: { routines: true, blocks: true, metrics: true } });
  const user = userEvent.setup();
  renderApp("/settings");

  await user.click(within(await row("Routines")).getByRole("switch", { name: "Routines" }));
  expect(useModules.getState().enabled.routines).toBe(false);
  useModules.setState({ enabled: { routines: true, blocks: true, metrics: true } });
});
