import type { BlockDayItemRead, BlockDayRead } from "../../client/types.gen";

/**
 * A block timer running through one block's day, step by step. Time is measured from the
 * wall clock (`runningSince`), never by counting ticks, so a throttled background tab or a
 * reload never makes it drift. Every function here is pure and takes `now` in ms.
 */
export type TimerRun = {
  /** A block's step, or an ad-hoc focus session (no block, time not saved). Runs saved
   * before focus sessions existed have no kind: they are block runs. */
  kind?: "block" | "focus";
  /** The task a focus session is for, checked off by Done. */
  taskId?: string | null;
  scheduleId: string;
  day: string;
  blockTitle: string;
  /** The item being timed, by its position in the block's day. */
  position: number;
  stepTitle: string;
  durationLabel: string | null;
  /** The step's length; null counts up with no alarm. */
  plannedMs: number | null;
  /** Added with +5m. */
  extraMs: number;
  /** Time banked while paused; the running stretch is added on top. */
  elapsedMs: number;
  runningSince: number | null;
  /** Time already sent to the server as actual_seconds. */
  savedMs: number;
  /** The time-up alarm has gone off for this step. */
  alarmed: boolean;
};

export const EXTEND_MS = 5 * 60_000;

/** Steps and tasks still to do; empty slots, events and ghosts aren't timed. */
export function isRunnable(item: BlockDayItemRead): boolean {
  return (
    !item.rolled_out && item.status === "todo" && (item.kind === "block_step" || item.task !== null)
  );
}

/** The first runnable item after `position` (or from the start). */
export function nextRunnable(block: BlockDayRead, after = -1): BlockDayItemRead | null {
  return block.items.find((item) => item.position > after && isRunnable(item)) ?? null;
}

export function canRun(block: BlockDayRead, today: string): boolean {
  return block.day === today && !block.is_cancelled && nextRunnable(block) !== null;
}

/** A fresh run on `item`, already running. */
export function startRun(block: BlockDayRead, item: BlockDayItemRead, now: number): TimerRun {
  return {
    scheduleId: block.schedule_id,
    day: block.day,
    blockTitle: block.title,
    position: item.position,
    stepTitle: item.title,
    durationLabel: item.duration_label,
    plannedMs: item.minutes ? item.minutes * 60_000 : null,
    extraMs: 0,
    elapsedMs: 0,
    runningSince: now,
    savedMs: 0,
    alarmed: false,
  };
}

export const FOCUS_MINUTES = 25;

/** An ad-hoc focus session, already running: FOCUS_MINUTES on a task, or on nothing. */
export function startFocus(
  task: { id: string; title: string } | null,
  day: string,
  now: number,
  minutes: number = FOCUS_MINUTES,
): TimerRun {
  return {
    kind: "focus",
    taskId: task?.id ?? null,
    scheduleId: "",
    day,
    blockTitle: "Focus",
    position: 0,
    stepTitle: task?.title ?? "Focus",
    durationLabel: `${minutes}m`,
    plannedMs: minutes * 60_000,
    extraMs: 0,
    elapsedMs: 0,
    runningSince: now,
    savedMs: 0,
    alarmed: false,
  };
}

export function isFocus(run: TimerRun): boolean {
  return run.kind === "focus";
}

export function isRunning(run: TimerRun): boolean {
  return run.runningSince !== null;
}

export function elapsed(run: TimerRun, now: number): number {
  const running = run.runningSince !== null ? Math.max(0, now - run.runningSince) : 0;
  return run.elapsedMs + running;
}

/** Time left; negative once over. Null for a step that counts up. */
export function remaining(run: TimerRun, now: number): number | null {
  if (run.plannedMs === null) return null;
  return run.plannedMs + run.extraMs - elapsed(run, now);
}

export function isTimeUp(run: TimerRun, now: number): boolean {
  const left = remaining(run, now);
  return left !== null && left <= 0;
}

export function pause(run: TimerRun, now: number): TimerRun {
  if (run.runningSince === null) return run;
  return { ...run, elapsedMs: elapsed(run, now), runningSince: null };
}

export function resume(run: TimerRun, now: number): TimerRun {
  if (run.runningSince !== null) return run;
  return { ...run, runningSince: now };
}

/** +5m (or `by`): more time on this step, and the alarm can go off again at the new end. */
export function extend(run: TimerRun, now: number, by: number = EXTEND_MS): TimerRun {
  // Already over: the extra minutes count from now, not from the planned end.
  const over = Math.max(0, -(remaining(run, now) ?? 0));
  return { ...run, extraMs: run.extraMs + over + by, alarmed: false };
}

/** Whole seconds spent and not yet sent. */
export function unsavedSeconds(run: TimerRun, now: number): number {
  return Math.floor((elapsed(run, now) - run.savedMs) / 1000);
}

export function markSaved(run: TimerRun, seconds: number): TimerRun {
  return { ...run, savedMs: run.savedMs + seconds * 1000 };
}

/** 24:12, 1:02:03, or +0:42 once over. */
export function formatClock(ms: number): string {
  const over = ms < 0;
  // Counting down shows the second still running (0:01 until it ends); over counts up.
  const total = over ? Math.floor(-ms / 1000) : Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  const clock =
    hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
  return over ? `+${clock}` : clock;
}
