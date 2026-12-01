import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { TimerRun } from "../features/blocks/blockTimer";
import {
  CHANNEL_NAME,
  claimLeadership,
  isNewer,
  type SyncClock,
  type TimerSnapshot,
  tabId,
} from "../features/blocks/timerSync";

type BlockTimerState = {
  /** The block timer running now, if any. Kept across reloads. */
  run: TimerRun | null;
  /** When a step's time is up, check it off and start the next one without waiting. */
  autoAdvance: boolean;
  muted: boolean;
  /** Start alarms already given, as "scheduleId:day", so a reload doesn't repeat them. */
  firedAlarms: string[];
  setRun: (run: TimerRun | null) => void;
  updateRun: (change: (run: TimerRun) => TimerRun) => void;
  setAutoAdvance: (autoAdvance: boolean) => void;
  setMuted: (muted: boolean) => void;
  markAlarmFired: (key: string, day: string) => void;
};

export const useBlockTimer = create<BlockTimerState>()(
  persist(
    (set) => ({
      run: null,
      autoAdvance: false,
      muted: false,
      firedAlarms: [],
      setRun: (run) => set({ run }),
      updateRun: (change) => set((state) => (state.run ? { run: change(state.run) } : {})),
      setAutoAdvance: (autoAdvance) => set({ autoAdvance }),
      setMuted: (muted) => set({ muted }),
      // Only today's are kept.
      markAlarmFired: (key, day) =>
        set((state) => ({
          firedAlarms: [...state.firedAlarms.filter((k) => k.endsWith(`:${day}`)), key],
        })),
    }),
    { name: "life-os.block-timer", storage: createJSONStorage(() => localStorage) },
  ),
);

let known: SyncClock = { updatedAt: 0, origin: "" };
let applying = false;

/**
 * Share the timer with the other open tabs (features/blocks/timerSync.ts): broadcast each
 * change to the run, auto-advance or mute, and apply theirs when newer. Returns the
 * clean-up. Does nothing where BroadcastChannel is missing.
 */
export function startTimerSync(): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  claimLeadership();
  const channel = new BroadcastChannel(CHANNEL_NAME);
  const unsubscribe = useBlockTimer.subscribe((state, previous) => {
    if (applying) return;
    const changed =
      state.run !== previous.run ||
      state.autoAdvance !== previous.autoAdvance ||
      state.muted !== previous.muted;
    if (!changed) return;
    known = { updatedAt: Date.now(), origin: tabId };
    const snapshot: TimerSnapshot = {
      run: state.run,
      autoAdvance: state.autoAdvance,
      muted: state.muted,
      ...known,
    };
    channel.postMessage(snapshot);
  });
  channel.onmessage = (event: MessageEvent<TimerSnapshot>) => {
    const snapshot = event.data;
    if (!snapshot || snapshot.origin === tabId || !isNewer(snapshot, known)) return;
    known = { updatedAt: snapshot.updatedAt, origin: snapshot.origin };
    applying = true;
    try {
      useBlockTimer.setState({
        run: snapshot.run,
        autoAdvance: snapshot.autoAdvance,
        muted: snapshot.muted,
      });
    } finally {
      applying = false;
    }
  };
  return () => {
    unsubscribe();
    channel.close();
  };
}
