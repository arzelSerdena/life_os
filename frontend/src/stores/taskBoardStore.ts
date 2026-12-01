import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ProjectGroup } from "../features/projects/boardRules";
import type { TimelineZoom } from "../features/projects/timeline";
import type { BoardGroup } from "../features/tasks/board";
import type { FilterView, StoredFilters } from "../features/tasks/filters";
import type { InboxTab } from "../features/tasks/inbox";

/** The views with a Priority | Area switch. */
export type GroupedView = "all" | "today";

export type InboxPanel = "areas" | "calendar" | "priority";

/** How a Tasks view shows its tasks. */
export type TaskLayout = "list" | "board" | "table";

type TaskBoardState = {
  groups: Record<GroupedView, BoardGroup>;
  /** A project page's Board columns: Priority or Section (one choice for every project). */
  projectGroup: ProjectGroup;
  /** Collapsed subgroups, as "view/column/subgroup" keys. */
  collapsed: string[];
  /** The Inbox's right container: file by area, by date or by priority. */
  inboxPanel: InboxPanel;
  /** The Inbox's tab: Unfiled, or Needs details. */
  inboxTab: InboxTab;
  /** Each view's filter-and-sort choices; missing ones take the view's defaults. */
  filters: Partial<Record<FilterView, StoredFilters>>;
  /** Each view's List, Board or Table choice; missing ones follow the window (List on a phone). */
  layouts: Partial<Record<string, TaskLayout>>;
  /** A project page's Timeline zoom (one choice for every project). */
  timelineZoom: TimelineZoom;
  /** Whether a parent project's progress counts its sub-projects' tasks too. */
  includeSubprojects: boolean;
  setTimelineZoom: (zoom: TimelineZoom) => void;
  setIncludeSubprojects: (include: boolean) => void;
  setLayout: (view: string, layout: TaskLayout) => void;
  setFilters: (view: FilterView, change: (current: StoredFilters) => StoredFilters) => void;
  setInboxPanel: (panel: InboxPanel) => void;
  setInboxTab: (tab: InboxTab) => void;
  setGroup: (view: GroupedView, group: BoardGroup) => void;
  setProjectGroup: (group: ProjectGroup) => void;
  toggleCollapsed: (key: string) => void;
};

/** Each Tasks view's grouping, filters, sort and collapsed subgroups, remembered in the browser. */
export const useTaskBoard = create<TaskBoardState>()(
  persist(
    (set) => ({
      groups: { all: "priority", today: "priority" },
      projectGroup: "priority",
      collapsed: [],
      inboxPanel: "areas",
      inboxTab: "unfiled",
      filters: {},
      layouts: {},
      timelineZoom: "month",
      includeSubprojects: true,
      setTimelineZoom: (timelineZoom) => set({ timelineZoom }),
      setIncludeSubprojects: (includeSubprojects) => set({ includeSubprojects }),
      setLayout: (view, layout) =>
        set((state) => ({ layouts: { ...state.layouts, [view]: layout } })),
      setFilters: (view, change) =>
        set((state) => ({
          filters: { ...state.filters, [view]: change(state.filters[view] ?? {}) },
        })),
      setInboxPanel: (inboxPanel) => set({ inboxPanel }),
      setInboxTab: (inboxTab) => set({ inboxTab }),
      setGroup: (view, group) => set((state) => ({ groups: { ...state.groups, [view]: group } })),
      setProjectGroup: (projectGroup) => set({ projectGroup }),
      toggleCollapsed: (key) =>
        set((state) => ({
          collapsed: state.collapsed.includes(key)
            ? state.collapsed.filter((item) => item !== key)
            : [...state.collapsed, key],
        })),
    }),
    { name: "life-os-task-board", storage: createJSONStorage(() => localStorage) },
  ),
);

/** A view's layout: the one picked, else List on a phone and Board on wider windows. */
export function useTaskLayout(view: string, tier: "wide" | "laptop" | "mobile"): TaskLayout {
  const chosen = useTaskBoard((state) => state.layouts[view]);
  return chosen ?? (tier === "mobile" ? "list" : "board");
}
