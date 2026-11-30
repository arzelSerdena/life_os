import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** The optional modules. Core features (tasks, events, areas, projects) can't be turned off. */
export type ModuleKey = "routines" | "blocks" | "metrics";

export const MODULES: { key: ModuleKey; label: string; description: string }[] = [
  {
    key: "routines",
    label: "Routines",
    description: "Daily and weekly habit checklists with streaks.",
  },
  { key: "blocks", label: "Blocks", description: "Timed focus sessions with the focus timer." },
  { key: "metrics", label: "Metrics & goals", description: "Numbers you track, with targets." },
];

type ModulesState = {
  enabled: Record<ModuleKey, boolean>;
  setEnabled: (key: ModuleKey, on: boolean) => void;
};

/**
 * Which optional modules are on. Off hides them from the sidebar, Home and Ctrl K; their data
 * stays. Kept in the browser until Settings stores it on the server.
 */
export const useModules = create<ModulesState>()(
  persist(
    (set) => ({
      // Everything stays on for people who already use them.
      enabled: { routines: true, blocks: true, metrics: true },
      setEnabled: (key, on) => set((state) => ({ enabled: { ...state.enabled, [key]: on } })),
    }),
    {
      name: "life-os-modules",
      storage: createJSONStorage(() => localStorage),
      partialize: ({ enabled }) => ({ enabled }),
      merge: (saved, current) => ({
        ...current,
        enabled: { ...current.enabled, ...((saved as Partial<ModulesState>)?.enabled ?? {}) },
      }),
    },
  ),
);

/** Whether one module is on. */
export function useModuleEnabled(key: ModuleKey): boolean {
  return useModules((state) => state.enabled[key]);
}
