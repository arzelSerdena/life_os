import type { TimerRun } from "./blockTimer";

/**
 * Keeps the block timer the same in every open tab. Each change is broadcast with the
 * time it was made; a tab applies a message only when it is newer than the last change
 * it knows of (ties go to the higher tab id), so two tabs changing at once settle on the
 * same state. Runs are measured from the wall clock, so a copied run keeps counting
 * correctly. One tab (the holder of a Web Lock) is the leader: only it chimes and moves
 * on by itself, so a time-up never fires twice.
 */
export type TimerSnapshot = {
  run: TimerRun | null;
  autoAdvance: boolean;
  muted: boolean;
  updatedAt: number;
  origin: string;
};

export type SyncClock = { updatedAt: number; origin: string };

/** Whether an incoming snapshot is newer than what this tab last saw. */
export function isNewer(incoming: SyncClock, known: SyncClock): boolean {
  if (incoming.updatedAt !== known.updatedAt) return incoming.updatedAt > known.updatedAt;
  return incoming.origin > known.origin;
}

export const CHANNEL_NAME = "life-os.block-timer";
export const LEADER_LOCK = "life-os.block-timer.leader";

export const tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// Without Web Locks every tab leads, as before multi-tab sync.
let leader = typeof navigator === "undefined" || !("locks" in navigator);

/** Whether this tab chimes and auto-advances. */
export function isTimerLeader(): boolean {
  return leader;
}

/** Ask for leadership; the lock is held until the tab closes, then another tab gets it. */
export function claimLeadership(): void {
  if (typeof navigator === "undefined" || !("locks" in navigator)) return;
  void navigator.locks.request(LEADER_LOCK, () => {
    leader = true;
    return new Promise<void>(() => {});
  });
}
