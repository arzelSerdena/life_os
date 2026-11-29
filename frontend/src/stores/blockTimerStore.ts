import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { TimerRun } from "../features/blocks/blockTimer";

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
