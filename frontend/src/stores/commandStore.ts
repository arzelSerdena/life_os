import { create } from "zustand";
import type { LoggableMetric } from "../features/metrics/LogMetricModal";

/** Which keyboard pop-up is open: the Ctrl K palette or the `?` shortcuts list. */
export type CommandOverlay = "palette" | "shortcuts";

type CommandState = {
  open: CommandOverlay | null;
  /** The metric quick-log (Ctrl K, "Log …") is logging, if any. */
  logging: LoggableMetric | null;
  show: (overlay: CommandOverlay) => void;
  close: () => void;
  logMetric: (metric: LoggableMetric | null) => void;
};

export const useCommands = create<CommandState>()((set) => ({
  open: null,
  logging: null,
  show: (open) => set({ open }),
  close: () => set({ open: null }),
  logMetric: (logging) => set({ logging }),
}));
