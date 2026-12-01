import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { getSettingsOptions } from "../client/@tanstack/react-query.gen";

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
 * stays. Saved on the server (`enabled_modules`) and cached here, so the sidebar knows at
 * once; `useModulesSync` brings this device in line with the server.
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

/** Applies the server's saved modules to this device's copy. Keys the server hasn't stored
 * yet (accounts from before modules were saved) keep this device's value. */
export function useModulesSync(): void {
  const saved = useQuery(getSettingsOptions()).data?.enabled_modules;
  useEffect(() => {
    if (!saved) return;
    const { enabled, setEnabled } = useModules.getState();
    for (const module of MODULES) {
      const on = saved[module.key];
      if (typeof on === "boolean" && on !== enabled[module.key]) setEnabled(module.key, on);
    }
  }, [saved]);
}
