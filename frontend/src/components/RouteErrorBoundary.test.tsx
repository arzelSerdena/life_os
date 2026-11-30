import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { RouteErrorBoundary } from "./RouteErrorBoundary";

let shouldThrow = true;

function Fragile() {
  if (shouldThrow) throw new Error("boom");
  return <p>Page content</p>;
}

function Harness() {
  const [, rerender] = useState(0);
  return (
    <MemoryRouter>
      <button type="button" onClick={() => rerender((n) => n + 1)}>
        Rerender
      </button>
      <RouteErrorBoundary>
        <Fragile />
      </RouteErrorBoundary>
    </MemoryRouter>
  );
}

test("a page that crashes shows a calm card, and Try again renders it again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const user = userEvent.setup();
  render(<Harness />);

  expect(screen.getByRole("alert")).toHaveTextContent("This page ran into a problem");
  shouldThrow = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Page content")).toBeInTheDocument();
});
