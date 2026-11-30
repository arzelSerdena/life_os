import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { TaskRead } from "../../client/types.gen";
import { createQueryClient } from "../../queryClient";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { useTaskBoard } from "../../stores/taskBoardStore";
import { lifeArea, taskRead } from "../../test-utils";
import type { Column } from "./board";
import { FilterPills } from "./FilterPills";
import { resolveFilters } from "./filters";
import { TaskList } from "./TaskList";
import { SETTLE_MS } from "./TaskRow";

const health = lifeArea({ id: "1", title: "Health", color: "teal" });
let calls: string[];

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      calls.push(`${request.method} ${url.pathname}`);
      return new Response(JSON.stringify({ task: {}, batch_id: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

afterEach(() => act(() => useDetailPanel.getState().close()));

function renderList(tasks: TaskRead[]) {
  const columns: Column[] = [
    {
      key: "area-1",
      title: "Health",
      marker: { kind: "area", color: "teal" } as Column["marker"],
      count: tasks.length,
      subgroups: [{ key: "all", label: "", marker: { kind: "none" } as Column["marker"], tasks }],
    },
  ];
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <TaskList
          columns={columns}
          today="2026-12-01"
          lifeAreas={[health]}
          projects={[]}
          areaColor={() => "teal"}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

test("J and K move between rows, Enter opens the task, Space completes it after a settle", async () => {
  const stretch = taskRead({ title: "Stretch", life_area_id: "1" });
  const run = taskRead({ title: "Run 5k", life_area_id: "1" });
  renderList([stretch, run]);
  const user = userEvent.setup();
  const rows = screen.getAllByRole("listitem");

  rows[0].focus();
  await user.keyboard("j");
  expect(rows[1]).toHaveFocus();
  await user.keyboard("k");
  expect(rows[0]).toHaveFocus();

  await user.keyboard("{Enter}");
  expect(useDetailPanel.getState().target).toEqual({ kind: "task", id: stretch.id });

  rows[0].focus();
  await user.keyboard(" ");
  // Ticked and struck through at once; the request goes after the settle.
  expect(within(rows[0]).getByRole("checkbox")).toBeChecked();
  expect(calls).not.toContain(`POST /api/tasks/${stretch.id}/complete`);
  await waitFor(() => expect(calls).toContain(`POST /api/tasks/${stretch.id}/complete`), {
    timeout: SETTLE_MS + 500,
  });
});

test("D opens the row's date picker and P its priority menu", async () => {
  renderList([taskRead({ title: "Stretch", life_area_id: "1" })]);
  const user = userEvent.setup();
  screen.getByRole("listitem").focus();

  await user.keyboard("d");
  expect(await screen.findByRole("button", { name: /^Today · / })).toBeInTheDocument();
  await user.keyboard("{Escape}");

  screen.getByRole("listitem").focus();
  await user.keyboard("p");
  expect(await screen.findByRole("menuitemradio", { name: "High" })).toBeInTheDocument();
});

function Pills() {
  const stored = useTaskBoard((state) => state.filters.all);
  return (
    <FilterPills
      view="all"
      filters={resolveFilters("all", "priority", stored)}
      lifeAreas={[health]}
    />
  );
}

test("active filters show as pills that clear one at a time or all at once", async () => {
  useTaskBoard.setState({
    filters: { all: { hiddenPriorities: ["low"], hiddenAreas: ["none"] } },
  });
  const user = userEvent.setup();
  render(<Pills />);

  const pills = screen.getByRole("region", { name: "Active filters" });
  expect(pills).toHaveTextContent("Priority: Low");
  expect(pills).toHaveTextContent("Area: No area");
  await user.click(screen.getByRole("button", { name: "Show Priority: Low again" }));
  expect(useTaskBoard.getState().filters.all?.hiddenPriorities).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Clear all" }));
  expect(screen.queryByRole("region", { name: "Active filters" })).not.toBeInTheDocument();
});
