import { PanelLeftOpen } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { Outlet, useLocation, useSearchParams } from "react-router";
import { BlockRunnerHost } from "../features/blocks/BlockRunnerBar";
import { CommandPaletteHost } from "../features/commands/CommandPalette";
import { useCommandShortcuts } from "../features/commands/commandShortcuts";
import { useGoShortcuts } from "../features/commands/goShortcuts";
import { ShortcutsHost } from "../features/commands/ShortcutsDialog";
import { UndoToast } from "../features/deleting/UndoToast";
import { NewEventHost } from "../features/events/NewEventModal";
import { ItemMenuHost } from "../features/item-menu/ItemMenuHost";
import { WelcomeHost } from "../features/onboarding/WelcomeHost";
import { ReminderHost } from "../features/reminders/ReminderToast";
import { NewTaskHost } from "../features/tasks/NewTaskModal";
import { useNewTaskShortcut } from "../features/tasks/newTaskShortcut";
import { useLayoutTier } from "../layout";
import { parseItemParam, useDetailPanel } from "../stores/detailPanelStore";
import { useModulesSync } from "../stores/modulesStore";
import { useShell } from "../stores/shellStore";
import { IconButton } from "./IconButton";
import { OfflineBanner } from "./OfflineBanner";
import { RouteErrorBoundary } from "./RouteErrorBoundary";
import { MobileBottomNav, MobileTopBar, ShellStrip } from "./ShellBars";
import { useSidebarShortcut, useSidebarVisibility } from "./Sidebar";
import { TimeZonePrompt } from "./TimeZonePrompt";
import { UnifiedSidebar } from "./UnifiedSidebar";

// The panel brings the notes editor, so it loads the first time something is opened.
const DetailPanel = lazy(() =>
  import("../features/detail-panel/DetailPanel").then((module) => ({
    default: module.DetailPanel,
  })),
);

/** The unified single-sidebar app shell (Option A). */
export function AppLayout() {
  useSidebarShortcut();
  useNewTaskShortcut();
  useCommandShortcuts();
  useGoShortcuts();
  useModulesSync();
  const hasPanel = useDetailPanel((state) => state.target !== null);
  const sidebar = useSidebarVisibility();
  const tier = useLayoutTier();
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const openPanel = useDetailPanel((state) => state.open);

  // A copied item link (?item=task-12) opens that item in the panel, then leaves the address.
  const linkedItem = params.get("item");
  useEffect(() => {
    const linked = parseItemParam(linkedItem);
    if (!linked) return;
    openPanel(linked);
    setParams(
      (current) => {
        current.delete("item");
        return current;
      },
      { replace: true },
    );
  }, [linkedItem, openPanel, setParams]);
  const setDrawerOpen = useShell((state) => state.setDrawerOpen);

  // The drawer closes when a page opens, when the detail panel opens, and on wide windows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on each change of these
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname, hasPanel, tier, setDrawerOpen]);

  const page = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <TimeZonePrompt />
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <RouteErrorBoundary>
          <Outlet />
        </RouteErrorBoundary>
      </div>
    </div>
  );

  return (
    <div
      data-tier={tier}
      className={`relative flex h-dvh bg-(--bg-canvas) ${tier === "mobile" ? "flex-col" : ""}`}
    >
      <UnifiedSidebar drawer={tier !== "wide"} />
      {tier === "laptop" && <ShellStrip />}
      {tier === "mobile" && <MobileTopBar />}
      {tier === "wide" && sidebar.isHidden && (
        <div className="fixed top-3 left-3 z-30">
          <IconButton label="Show sidebar (Ctrl B)" onPress={sidebar.show}>
            <PanelLeftOpen />
          </IconButton>
        </div>
      )}
      {page}
      {tier === "mobile" && <MobileBottomNav />}
      <Suspense fallback={null}>{hasPanel && <DetailPanel />}</Suspense>
      <BlockRunnerHost />
      <UndoToast />
      <WelcomeHost />
      <ReminderHost />
      <NewTaskHost />
      <NewEventHost />
      <CommandPaletteHost />
      <ShortcutsHost />
      <ItemMenuHost />
      <OfflineBanner />
    </div>
  );
}
