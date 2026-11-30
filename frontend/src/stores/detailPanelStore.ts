import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** What the detail panel shows. Events open on one occurrence, named by its original date;
 * a block opens on one day of its schedule (`id` is the schedule). Routines and their steps
 * never open it: they are edited on the routine page. */
export type PanelTarget =
  | { kind: "area"; id: number }
  | { kind: "project"; id: number }
  | { kind: "task"; id: number }
  | { kind: "template"; id: number }
  | { kind: "event"; id: number; day: string | null }
  | { kind: "routine"; id: number }
  | { kind: "metric"; id: number }
  | { kind: "block"; id: number; day: string };

export const PANEL_MIN_WIDTH = 360;
export const PANEL_MAX_WIDTH = 600;
export const PANEL_DEFAULT_WIDTH = 420;

type DetailPanelState = {
  target: PanelTarget | null;
  width: number;
  open: (target: PanelTarget) => void;
  close: () => void;
  setWidth: (width: number) => void;
};

export function clampPanelWidth(width: number): number {
  return Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, width)));
}

/** The detail panel's open item and its width. Only the width is remembered. */
export const useDetailPanel = create<DetailPanelState>()(
  persist(
    (set) => ({
      target: null,
      width: PANEL_DEFAULT_WIDTH,
      open: (target) => set({ target }),
      close: () => set({ target: null }),
      setWidth: (width) => set({ width: clampPanelWidth(width) }),
    }),
    {
      name: "life-os.detail-panel",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ width: state.width }),
    },
  ),
);

/** Spread onto anything that opens the panel, so clicking it doesn't count as clicking away. */
export const PANEL_OPENER = { "data-panel-opener": "" } as const;

const ITEM_KINDS = ["area", "project", "task", "template", "event", "routine", "metric", "block"];

/** The `?item=` value that reopens a panel: "task-12", "event-5-2026-12-01". */
export function itemParam(target: PanelTarget): string {
  const day = "day" in target && target.day ? `-${target.day}` : "";
  return `${target.kind}-${target.id}${day}`;
}

/** The panel target in an `?item=` value, or null when it isn't one. */
export function parseItemParam(value: string | null): PanelTarget | null {
  const match = value?.match(/^([a-z]+)-(\d+)(?:-(\d{4}-\d{2}-\d{2}))?$/);
  if (!match || !ITEM_KINDS.includes(match[1])) return null;
  const [, kind, rawId, day] = match;
  const id = Number(rawId);
  if (kind === "event") return { kind, id, day: day ?? null };
  if (kind === "block") return day ? { kind, id, day } : null;
  return { kind, id } as PanelTarget;
}
