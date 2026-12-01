import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { LeadMinutes, Reminder } from "../features/reminders/reminders";

type RemindersState = {
  /** Off until turned on in Settings, which is also where notifications are asked for. */
  enabled: boolean;
  leadMinutes: LeadMinutes;
  /** Keys already shown; only today's are kept. */
  fired: string[];
  /** Snoozed keys and when they are due again (epoch ms). */
  snoozed: Record<string, number>;
  /** The reminders on screen, newest last. Not kept across reloads. */
  shown: Reminder[];
  setEnabled: (enabled: boolean) => void;
  setLeadMinutes: (leadMinutes: LeadMinutes) => void;
  fire: (reminder: Reminder, day: string) => void;
  snooze: (key: string, until: number) => void;
  dismiss: (key: string) => void;
};

/** Browser reminders for timed tasks and events, kept per device (as notification
 * permission is). */
export const useReminders = create<RemindersState>()(
  persist(
    (set) => ({
      enabled: false,
      leadMinutes: 10,
      fired: [],
      snoozed: {},
      shown: [],
      setEnabled: (enabled) => set(enabled ? { enabled } : { enabled, shown: [], snoozed: {} }),
      setLeadMinutes: (leadMinutes) => set({ leadMinutes }),
      fire: (reminder, day) =>
        set((state) => {
          const { [reminder.key]: _, ...snoozed } = state.snoozed;
          return {
            fired: [...state.fired.filter((key) => key.endsWith(`:${day}`)), reminder.key],
            snoozed,
            shown: [...state.shown.filter((shown) => shown.key !== reminder.key), reminder].slice(
              -3,
            ),
          };
        }),
      snooze: (key, until) =>
        set((state) => ({
          snoozed: { ...state.snoozed, [key]: until },
          shown: state.shown.filter((shown) => shown.key !== key),
        })),
      dismiss: (key) =>
        set((state) => ({ shown: state.shown.filter((shown) => shown.key !== key) })),
    }),
    {
      name: "life-os.reminders",
      storage: createJSONStorage(() => localStorage),
      partialize: ({ enabled, leadMinutes, fired, snoozed }) => ({
        enabled,
        leadMinutes,
        fired,
        snoozed,
      }),
    },
  ),
);
