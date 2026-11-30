import { create } from "zustand";

type ShellState = {
  /** The sidebar drawer is open (laptop and mobile, where the sidebar doesn't dock). */
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
};

/** Shell state that isn't remembered between visits. */
export const useShell = create<ShellState>()((set) => ({
  drawerOpen: false,
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
}));
