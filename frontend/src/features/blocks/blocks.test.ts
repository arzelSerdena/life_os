import { describe, expect, it } from "vitest";
import type { BlockScheduleRead, BlockTemplateRead } from "../../client/types.gen";
import {
  childBlockedReason,
  childCandidates,
  endTimeOf,
  formatMinutes,
  formatTimeRange,
  lengthLabel,
  scheduleDays,
} from "./blocks";

const TODAY = "2026-11-18"; // a Wednesday

function template(id: string, fields: Partial<BlockTemplateRead> = {}): BlockTemplateRead {
  return {
    id,
    title: `Block ${id}`,
    sort_order: Number(id),
    archived_at: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    items: [],
    total_minutes: 0,
    is_parent: false,
    used_in: [],
    schedules: [],
    ...fields,
  };
}

function schedule(fields: Partial<BlockScheduleRead> = {}): BlockScheduleRead {
  return {
    id: "1",
    block_template_id: "1",
    block_template_title: "Learning block",
    starts_on: TODAY,
    ends_on: null,
    rrule: null,
    start_time: null,
    end_time: null,
    alarm_enabled: false,
    is_paused: false,
    paused_since: null,
    next_on: TODAY,
    archived_at: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...fields,
  };
}

describe("lengths", () => {
  it("shows minutes, hours, or both", () => {
    expect(formatMinutes(25)).toBe("25m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(95)).toBe("1h 35m");
    expect(formatMinutes(null)).toBe("");
  });

  it("names the named duration when one decided the length", () => {
    expect(lengthLabel({ minutes: 25, duration_label: "Learning focus mode" })).toBe(
      "Learning focus mode · 25m",
    );
    expect(lengthLabel({ minutes: 5, duration_label: null })).toBe("5m");
    expect(lengthLabel({ minutes: null, duration_label: null })).toBe("");
  });

  it("ends a block on the same day only", () => {
    expect(endTimeOf("09:00:00", 35)).toBe("09:35:00");
    expect(endTimeOf("23:00:00", 90)).toBeNull();
    expect(endTimeOf(null, 35)).toBeNull();
  });
});

describe("one level of child blocks", () => {
  it("offers every active block that has no children of its own, itself excluded", () => {
    const parent = template("1");
    const leaf = template("2");
    const otherParent = template("3", { is_parent: true });
    const archived = template("4", { archived_at: "2026-11-02T00:00:00Z" });

    expect(childCandidates(parent, [parent, leaf, otherParent, archived])).toEqual([leaf]);
    expect(childBlockedReason(parent)).toBeNull();
  });

  it("offers nothing to a block used as a child, and says why", () => {
    const child = template("1", { used_in: [{ id: "9", title: "Morning deep work" }] });

    expect(childCandidates(child, [child, template("2")])).toEqual([]);
    expect(childBlockedReason(child)).toBe(
      "This block is a child block in “Morning deep work”, and blocks nest one level.",
    );
  });
});

describe("schedules", () => {
  it("names a one-off day relative to today", () => {
    expect(scheduleDays(schedule(), TODAY)).toBe("Today");
    expect(scheduleDays(schedule({ starts_on: "2026-11-19" }), TODAY)).toBe("Tomorrow");
  });

  it("describes a repeating schedule with its start and end", () => {
    expect(
      scheduleDays(
        schedule({ rrule: "FREQ=WEEKLY;BYDAY=FR", starts_on: "2026-11-01", ends_on: "2026-12-31" }),
        TODAY,
      ),
    ).toBe("Every Fri · until Thu, Dec 31");
    expect(scheduleDays(schedule({ rrule: "FREQ=DAILY", starts_on: "2026-11-23" }), TODAY)).toBe(
      "Every day · from Mon, Nov 23",
    );
  });

  it("shows the time range in the chosen format", () => {
    expect(formatTimeRange("09:00:00", "09:35:00", "12h")).toBe("9 – 9:35 AM");
    expect(formatTimeRange("09:00:00", "09:35:00", "24h")).toBe("09:00 – 09:35");
    expect(formatTimeRange("19:00:00", "21:00:00", "12h")).toBe("7 – 9 PM");
    expect(formatTimeRange(null, null, "12h")).toBe("");
  });
});
