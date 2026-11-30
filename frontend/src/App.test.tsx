import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import { SIDEBAR_DEFAULT_WIDTH, useSidebarStore } from "./stores/sidebarStore";
import { emptyHome, renderApp } from "./test-utils";

beforeEach(() => {
  useSidebarStore.setState({ collapsed: false, width: SIDEBAR_DEFAULT_WIDTH });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      // Every list is empty; Finished & archived and Home each read one object.
      const path = new URL(request.url).pathname;
      const empty =
        path === "/api/archive"
          ? { areas: [], projects: [], routines: [] }
          : path === "/api/home"
            ? emptyHome({ setup: { life_area: null, routine: null, task: null } })
            : [];
      return new Response(JSON.stringify(empty), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

test.each(["/", "/not-a-page"])("%s opens Home", async (path) => {
  renderApp(path);

  expect(await screen.findByRole("heading", { name: "Set up Evern" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
});

test("the unified sidebar marks the current page", async () => {
  renderApp();

  expect(await screen.findByRole("link", { name: "Areas & Projects" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("Ctrl + B hides the sidebar, and the Show sidebar button brings it back", async () => {
  const user = userEvent.setup();
  renderApp("/areas");
  expect(await screen.findByRole("complementary", { name: "Main" })).toBeInTheDocument();

  await user.keyboard("{Control>}b{/Control}");
  expect(screen.queryByRole("complementary", { name: "Main" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Show sidebar (Ctrl B)" }));
  expect(screen.getByRole("complementary", { name: "Main" })).toBeInTheDocument();
  expect(useSidebarStore.getState().collapsed).toBe(false);
});

test("the sidebar's border resizes it from the keyboard, within its limits", async () => {
  const user = userEvent.setup();
  renderApp("/areas");

  const handle = await screen.findByRole("separator", { name: "Resize sidebar" });
  handle.focus();
  await user.keyboard("{ArrowRight}");
  expect(useSidebarStore.getState().width).toBe(256);
  for (let i = 0; i < 10; i += 1) await user.keyboard("{ArrowRight}");
  expect(useSidebarStore.getState().width).toBe(320);
  await user.dblClick(handle);
  expect(useSidebarStore.getState().width).toBe(240);
});

test("the hide button hides the sidebar", async () => {
  const user = userEvent.setup();
  renderApp("/areas");

  await user.click(await screen.findByRole("button", { name: "Hide sidebar" }));

  expect(screen.queryByRole("complementary", { name: "Main" })).not.toBeInTheDocument();
});

/** Pretends the window is `width` px wide for the shell's media queries. */
function stubWidth(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: Number(query.match(/max-width: (\d+)px/)?.[1] ?? 0) >= width,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

test("on a laptop-width window the sidebar is a drawer opened from the strip", async () => {
  stubWidth(1024);
  const user = userEvent.setup();
  renderApp("/areas");

  await screen.findByRole("navigation", { name: "Shortcuts" });
  expect(screen.queryByRole("complementary", { name: "Main" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Open sidebar (Ctrl B)" }));
  const drawer = screen.getByRole("complementary", { name: "Main" });
  expect(drawer).toHaveClass("fixed");
  expect(screen.queryByRole("separator", { name: "Resize sidebar" })).not.toBeInTheDocument();

  // Opening a page closes the drawer.
  await user.click(within(drawer).getByRole("link", { name: "Archive" }));
  await screen.findByRole("heading", { name: "Finished & archived" });
  expect(screen.queryByRole("complementary", { name: "Main" })).not.toBeInTheDocument();
});

test("on a phone-width window there is a top bar and a bottom nav", async () => {
  stubWidth(390);
  const user = userEvent.setup();
  renderApp("/home");

  const bottom = await screen.findByRole("navigation", { name: "Bottom navigation" });
  for (const name of ["Home", "Inbox", "Today", "Calendar"]) {
    expect(within(bottom).getByRole("link", { name })).toBeInTheDocument();
  }
  expect(within(bottom).getByRole("button", { name: "New task" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Open sidebar" }));
  expect(screen.getByRole("complementary", { name: "Main" })).toBeInTheDocument();
});
