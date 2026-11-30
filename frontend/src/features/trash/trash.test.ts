import { describe, expect, it } from "vitest";
import type { TrashEntryRead } from "../../client/types.gen";
import { trashMeta } from "./TrashPage";

const entry = (fields: Partial<TrashEntryRead> = {}): TrashEntryRead => ({
  kind: "project",
  id: "1",
  title: "Portfolio",
  deleted_at: "2026-11-30T10:00:00Z",
  expires_in_days: 30,
  with_items: 0,
  parent: null,
  ...fields,
});

describe("trashMeta", () => {
  it("names the kind and when it expires", () => {
    expect(trashMeta(entry())).toBe("Project · Expires in 30 days");
    expect(trashMeta(entry({ kind: "task", expires_in_days: 1 }))).toBe("Task · Expires in 1 day");
  });

  it("counts what went with it and says when its parent is in the Trash too", () => {
    const meta = trashMeta(
      entry({
        kind: "task",
        with_items: 2,
        parent: { kind: "project", id: "7", title: "Resume", in_trash: true },
      }),
    );
    expect(meta).toBe("Task · with 2 items · Resume is in the Trash too · Expires in 30 days");
  });

  it("says when it goes today", () => {
    expect(trashMeta(entry({ expires_in_days: 0 }))).toBe("Project · Deleted for good today");
  });
});
