import { expect, test } from "vitest";
import { attachmentName, hourLabel, layoutChanges, sizeLabel } from "./settings";

test("hours follow the time format, 12 AM included", () => {
  expect([0, 3].map((hour) => hourLabel(hour, "12h"))).toEqual(["12 AM", "3 AM"]);
  expect([0, 3].map((hour) => hourLabel(hour, "24h"))).toEqual(["00:00", "03:00"]);
});

test("sizes are in KB under a megabyte, MB above", () => {
  expect(sizeLabel(2_516_582)).toBe("2.4 MB");
  expect(sizeLabel(839_680)).toBe("820 KB");
  expect(sizeLabel(10)).toBe("1 KB");
});

test("Reset layout lists what differs from the defaults", () => {
  const defaults = { sidebarWidth: 240, sidebarHidden: false, panelWidth: 400 };

  expect(layoutChanges(defaults, defaults)).toBe("");
  expect(layoutChanges({ ...defaults, sidebarWidth: 280, panelWidth: 480 }, defaults)).toBe(
    "Sidebar 280 px · Panel 480 px",
  );
  expect(layoutChanges({ ...defaults, sidebarWidth: 280, sidebarHidden: true }, defaults)).toBe(
    "Sidebar hidden",
  );
});

test("the export's file name comes from its header", () => {
  expect(attachmentName('attachment; filename="life-os-2026-11-18.zip"', "x.zip")).toBe(
    "life-os-2026-11-18.zip",
  );
  expect(attachmentName(null, "x.zip")).toBe("x.zip");
});
