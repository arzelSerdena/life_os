import { PanelLeftOpen } from "lucide-react";
import { lazy, Suspense } from "react";
import { Outlet } from "react-router";
import { BlockRunnerHost } from "../features/blocks/BlockRunnerBar";
import { CommandPaletteHost } from "../features/commands/CommandPalette";
import { useCommandShortcuts } from "../features/commands/commandShortcuts";
import { ShortcutsHost } from "../features/commands/ShortcutsDialog";
import { UndoToast } from "../features/deleting/UndoToast";
import { NewEventHost } from "../features/events/NewEventModal";
import { ItemMenuHost } from "../features/item-menu/ItemMenuHost";
import { NewTaskHost } from "../features/tasks/NewTaskModal";
import { useNewTaskShortcut } from "../features/tasks/newTaskShortcut";
import { useDetailPanel } from "../stores/detailPanelStore";
import { IconButton } from "./IconButton";
import { OfflineBanner } from "./OfflineBanner";
import { RouteErrorBoundary } from "./RouteErrorBoundary";
import { useSidebarShortcut, useSidebarVisibility } from "./Sidebar";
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
  const hasPanel = useDetailPanel((state) => state.target !== null);
  const sidebar = useSidebarVisibility();

  return (
    <div className="relative flex h-screen min-h-[720px] min-w-[1280px] bg-(--bg-canvas)">
      <UnifiedSidebar />
      {sidebar.isHidden && (
        <div className="fixed top-3 left-3 z-30">
          <IconButton label="Show sidebar (Ctrl B)" onPress={sidebar.show}>
            <PanelLeftOpen />
          </IconButton>
        </div>
      )}
      <div className="flex min-w-0 flex-1 overflow-hidden">
        <RouteErrorBoundary>
          <Outlet />
        </RouteErrorBoundary>
      </div>
      <Suspense fallback={null}>{hasPanel && <DetailPanel />}</Suspense>
      <BlockRunnerHost />
      <UndoToast />
      <NewTaskHost />
      <NewEventHost />
      <CommandPaletteHost />
      <ShortcutsHost />
      <ItemMenuHost />
      <OfflineBanner />
    </div>
  );
}
