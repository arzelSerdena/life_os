import { CalendarDays, House, Inbox, Menu, Plus, Search, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { APP_NAME } from "../brand";
import { useCommands } from "../stores/commandStore";
import { useNewTask } from "../stores/newTaskStore";
import { useShell } from "../stores/shellStore";
import { IconButton } from "./IconButton";

/** Laptop / split screen: a slim strip where the docked sidebar was; Menu opens the drawer. */
export function ShellStrip() {
  const setDrawerOpen = useShell((state) => state.setDrawerOpen);
  const showCommand = useCommands((state) => state.show);
  const openNewTask = useNewTask((state) => state.open);
  return (
    <nav
      aria-label="Shortcuts"
      className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-(--border-default) bg-(--bg-surface) py-3"
    >
      <IconButton label="Open sidebar (Ctrl B)" onPress={() => setDrawerOpen(true)}>
        <Menu />
      </IconButton>
      <IconButton label="Search (Ctrl K)" onPress={() => showCommand("palette")}>
        <Search />
      </IconButton>
      <IconButton label="New task (N)" onPress={() => openNewTask()}>
        <Plus />
      </IconButton>
    </nav>
  );
}

/** Mobile: the compact bar along the top (Menu, the name, Search). */
export function MobileTopBar() {
  const setDrawerOpen = useShell((state) => state.setDrawerOpen);
  const showCommand = useCommands((state) => state.show);
  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-(--border-default) bg-(--bg-surface) px-1.5">
      <TapButton label="Open sidebar" onPress={() => setDrawerOpen(true)}>
        <Menu aria-hidden className="size-5" />
      </TapButton>
      <span className="flex-1 truncate type-body font-semibold text-(--text-primary)">
        {APP_NAME}
      </span>
      <TapButton label="Search" onPress={() => showCommand("palette")}>
        <Search aria-hidden className="size-5" />
      </TapButton>
    </header>
  );
}

const TAB =
  "flex h-14 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring)";

/** Mobile: the bottom nav (Home, Inbox, Today, Calendar) with + for a new task. */
export function MobileBottomNav() {
  const openNewTask = useNewTask((state) => state.open);
  return (
    <nav
      aria-label="Bottom navigation"
      className="flex shrink-0 items-stretch border-t border-(--border-default) bg-(--bg-surface) pb-[env(safe-area-inset-bottom)]"
    >
      <Tab to="/home" label="Home" icon={<House aria-hidden className="size-5" />} />
      <Tab to="/tasks/inbox" label="Inbox" icon={<Inbox aria-hidden className="size-5" />} />
      <button
        type="button"
        aria-label="New task"
        onClick={() => openNewTask()}
        className={`${TAB} text-(--text-secondary)`}
      >
        <span className="grid size-9 place-items-center rounded-full bg-brand-700 text-white">
          <Plus aria-hidden className="size-5" />
        </span>
      </button>
      <Tab to="/tasks/today" label="Today" icon={<Sun aria-hidden className="size-5" />} />
      <Tab to="/calendar" label="Calendar" icon={<CalendarDays aria-hidden className="size-5" />} />
    </nav>
  );
}

function Tab({ to, label, icon }: { to: string; label: string; icon: ReactNode }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `${TAB} ${isActive ? "text-brand-700" : "text-(--text-secondary)"}`
      }
    >
      {icon}
      {label}
    </NavLink>
  );
}

function TapButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onPress}
      className="grid size-11 place-items-center rounded-(--radius-10) text-(--text-secondary) outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
    >
      {children}
    </button>
  );
}
