import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { SettingsRead } from "../../client/types.gen";
import { useModules } from "../../stores/modulesStore";
import { renderApp } from "../../test-utils";

let settings: SettingsRead;
let posted: unknown[];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  useModules.setState({ enabled: { routines: true, blocks: true, metrics: true } });
  posted = [];
  settings = {
    open_on_start: "home",
    time_format: "12h",
    day_ends_at: 0,
    theme: "system",
    timezone: "UTC",
    week_starts_on: 0,
    enabled_modules: {},
    onboarding_seeded: false,
    onboarded_at: null,
    updated_at: "2026-12-02T00:00:00Z",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/settings/onboarding" && request.method === "POST") {
        const body = JSON.parse(await request.text());
        posted.push(body);
        settings = {
          ...settings,
          enabled_modules: body.enabled_modules,
          onboarding_seeded: body.starter_workspace,
          onboarded_at: "2026-12-02T01:00:00Z",
        };
        return json(settings);
      }
      if (path === "/api/settings") return json(settings);
      if (path === "/api/about") return json({ version: "0.1.0", database: "test" });
      return json([]);
    }),
  );
});

test("a new account answers the welcome dialog once", async () => {
  const user = userEvent.setup();
  renderApp("/settings");

  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("Welcome to Evern");
  await user.click(screen.getByRole("switch", { name: "Metrics & goals" }));
  await user.click(screen.getByRole("button", { name: "Get started" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(posted).toEqual([
    {
      timezone: expect.any(String),
      enabled_modules: { routines: true, blocks: true, metrics: false },
      starter_workspace: true,
    },
  ]);
  expect(useModules.getState().enabled.metrics).toBe(false);
});

test("starting empty skips the example workspace", async () => {
  const user = userEvent.setup();
  renderApp("/settings");

  await user.click(await screen.findByRole("switch", { name: "An example workspace" }));
  await user.click(screen.getByRole("button", { name: "Get started" }));

  await waitFor(() => expect(posted).toHaveLength(1));
  expect(posted[0]).toMatchObject({ starter_workspace: false });
});

test("an onboarded account never sees it", async () => {
  settings.onboarded_at = "2026-12-01T00:00:00Z";
  renderApp("/settings");

  expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
