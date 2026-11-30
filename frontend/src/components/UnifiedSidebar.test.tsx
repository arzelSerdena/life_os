import { act, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useModules } from "../stores/modulesStore";
import { renderApp } from "../test-utils";

beforeEach(() => {
  useModules.setState({ enabled: { routines: true, blocks: true, metrics: true } });
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
});

test("the sidebar lists the core views, and the modules that are on", async () => {
  renderApp("/calendar");

  const primary = await screen.findByRole("navigation", { name: "Primary" });
  for (const name of ["Home", "Inbox", "Today", "Calendar", "Tasks"]) {
    expect(primary).toContainElement(screen.getByRole("link", { name }));
  }
  expect(screen.getByRole("link", { name: "Routines" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Blocks" })).toBeInTheDocument();

  act(() => useModules.getState().setEnabled("routines", false));
  expect(screen.queryByRole("link", { name: "Routines" })).not.toBeInTheDocument();
  act(() => useModules.getState().setEnabled("blocks", false));
  expect(screen.queryByRole("region", { name: "Modules" })).not.toBeInTheDocument();
});
