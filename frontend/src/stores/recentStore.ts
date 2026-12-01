import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { SearchHitRead } from "../client/types.gen";

/** How many recently opened items the empty palette lists. */
export const RECENT_LIMIT = 5;

type RecentState = {
  /** Items opened from the palette, newest first. */
  items: SearchHitRead[];
  remember: (hit: SearchHitRead) => void;
  forget: (id: string) => void;
};

/** What the Ctrl K palette shows under Recent before anything is typed (this browser only). */
export const useRecent = create<RecentState>()(
  persist(
    (set) => ({
      items: [],
      remember: (hit) =>
        set((state) => ({
          items: [
            { ...hit, matched_in: "title" as const, snippet: null },
            ...state.items.filter((item) => item.id !== hit.id),
          ].slice(0, RECENT_LIMIT),
        })),
      forget: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
    }),
    { name: "life-os.recent", storage: createJSONStorage(() => localStorage) },
  ),
);
