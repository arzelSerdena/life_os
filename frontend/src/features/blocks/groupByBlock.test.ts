import { describe, expect, it } from "vitest";
import type { BlockRef } from "../../client/types.gen";
import { blockKey, entryTasks, groupByBlock, othersLabel } from "./groupByBlock";

const ref = (schedule_id: string, occurrence_date = "2026-11-18", item_count = 3): BlockRef => ({
  schedule_id,
  occurrence_date,
  block_title: `Block ${schedule_id}`,
  start_time: "09:00:00",
  end_time: "09:35:00",
  item_count,
});

type T = { id: string; block_ref?: BlockRef | null };

describe("groupByBlock", () => {
  it("leaves tasks in no block as they are", () => {
    const tasks: T[] = [{ id: "1" }, { id: "2", block_ref: null }];
    expect(groupByBlock(tasks)).toEqual([
      { kind: "task", task: tasks[0] },
      { kind: "task", task: tasks[1] },
    ]);
  });

  it("gathers a block's tasks where its first task was", () => {
    const tasks: T[] = [
      { id: "1" },
      { id: "2", block_ref: ref("7") },
      { id: "3" },
      { id: "4", block_ref: ref("7") },
    ];
    const entries = groupByBlock(tasks);

    expect(entries.map((entry) => entry.kind)).toEqual(["task", "block", "task"]);
    expect(entryTasks(entries).map((task) => task.id)).toEqual(["1", "2", "4", "3"]);
  });

  it("keeps the same block on different days apart", () => {
    const entries = groupByBlock<T>([
      { id: "1", block_ref: ref("7", "2026-11-18") },
      { id: "2", block_ref: ref("7", "2026-11-19") },
    ]);
    expect(entries.map((entry) => entry.kind === "block" && entry.key)).toEqual([
      blockKey({ schedule_id: "7", occurrence_date: "2026-11-18" }),
      blockKey({ schedule_id: "7", occurrence_date: "2026-11-19" }),
    ]);
  });

  it("counts the rest of the block as others", () => {
    const [group] = groupByBlock<T>([
      { id: "1", block_ref: ref("7", "2026-11-18", 4) },
      { id: "2", block_ref: ref("7", "2026-11-18", 4) },
    ]);
    expect(group.kind === "block" && group.others).toBe(2);
  });
});

describe("othersLabel", () => {
  it("says step or steps", () => {
    expect(othersLabel(1)).toBe("+1 other step");
    expect(othersLabel(3)).toBe("+3 other steps");
  });
});
