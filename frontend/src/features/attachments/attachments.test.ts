import { describe, expect, it } from "vitest";
import { endTimeFor, plannedText, totalEstimate } from "../tasks/estimates";
import { contentType, formatBytes, MAX_FILE_BYTES, uploadName, uploadProblem } from "./attachments";

describe("attachments", () => {
  it("writes sizes short", () => {
    expect(formatBytes(820)).toBe("820 B");
    expect(formatBytes(14 * 1024)).toBe("14 KB");
    expect(formatBytes(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(formatBytes(12 * 1024 * 1024)).toBe("12 MB");
  });

  it("refuses a file over 10 MB before sending it", () => {
    expect(uploadProblem({ name: "a.pdf", size: MAX_FILE_BYTES })).toBeNull();
    expect(uploadProblem({ name: "talk.mov", size: MAX_FILE_BYTES + 1 })).toBe(
      "“talk.mov” is 10 MB. Files can be at most 10 MB.",
    );
  });

  it("declares a clean type, or binary", () => {
    expect(contentType({ type: "image/PNG" })).toBe("image/png");
    expect(contentType({ type: "text/plain;charset=utf-8" })).toBe("text/plain");
    expect(contentType({ type: "" })).toBe("application/octet-stream");
  });

  it("names a pasted screenshot after when it was pasted", () => {
    const now = new Date(2026, 11, 1, 17, 5);

    expect(uploadName({ name: "image.png", type: "image/png" }, true, now)).toBe(
      "Pasted image 2026-12-01 17.05.png",
    );
    expect(uploadName({ name: "image.png", type: "image/png" }, false, now)).toBe("image.png");
    expect(uploadName({ name: "plan.pdf", type: "application/pdf" }, true, now)).toBe("plan.pdf");
  });
});

describe("estimates", () => {
  it("sums the open tasks' estimates", () => {
    const tasks = [
      { status: "todo" as const, estimate_minutes: 30 },
      { status: "todo" as const, estimate_minutes: 45 },
      { status: "done" as const, estimate_minutes: 60 },
      { status: "todo" as const, estimate_minutes: null },
    ];

    expect(totalEstimate(tasks)).toBe(75);
    expect(plannedText(75)).toBe("1h 15m planned");
    expect(plannedText(0)).toBe("");
  });

  it("ends a dropped task after its estimate, the same day", () => {
    expect(endTimeFor("09:30:00", 45)).toBe("10:15:00");
    expect(endTimeFor("09:30", 90)).toBe("11:00:00");
    expect(endTimeFor("23:30:00", 60)).toBeNull();
    expect(endTimeFor("09:00:00", null)).toBeNull();
  });
});
