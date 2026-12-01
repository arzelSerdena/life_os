import type { TaskRead } from "../../client/types.gen";
import { formatEstimate } from "./table";

/** The estimate chip's choices, in minutes. */
export const ESTIMATE_PRESETS = [15, 30, 45, 60, 90, 120, 180] as const;

/** What the open tasks are estimated to take in all, in minutes (0 with no estimates). */
export function totalEstimate(tasks: readonly Pick<TaskRead, "status" | "estimate_minutes">[]) {
  return tasks.reduce(
    (sum, task) => sum + (task.status === "todo" ? (task.estimate_minutes ?? 0) : 0),
    0,
  );
}

/** "2h 15m planned", for a header; empty with nothing estimated. */
export function plannedText(minutes: number): string {
  return minutes > 0 ? `${formatEstimate(minutes)} planned` : "";
}

/**
 * When a task dropped at `start` ("09:30" or "09:30:00") ends, given its estimate: "10:15:00".
 * Null without an estimate, or when it would run past midnight (a task's times share its day).
 */
export function endTimeFor(start: string, minutes: number | null | undefined): string | null {
  if (!minutes) return null;
  const [hours, mins] = start.split(":").map(Number);
  const end = hours * 60 + mins + minutes;
  if (end >= 24 * 60) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}:00`;
}
