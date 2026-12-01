import type { IcsImportResult, SettingsRead } from "../../client/types.gen";
import { formatTime, type TimeFormat } from "../tasks/format";

export const SECTIONS = [
  { id: "general", label: "General" },
  { id: "reminders", label: "Reminders" },
  { id: "modules", label: "Modules" },
  { id: "tags", label: "Tags" },
  { id: "data", label: "Data" },
  { id: "calendar", label: "Calendar sync" },
  { id: "account", label: "Account" },
  { id: "about", label: "About" },
] as const;
export type SectionId = (typeof SECTIONS)[number]["id"];

export const OPEN_ON_START: { key: SettingsRead["open_on_start"]; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "tasks", label: "Tasks" },
  { key: "calendar", label: "Calendar" },
];

export const TIME_FORMATS: { key: TimeFormat; label: string }[] = [
  { key: "12h", label: "12-hour" },
  { key: "24h", label: "24-hour" },
];

export const THEMES: { key: SettingsRead["theme"]; label: string }[] = [
  { key: "system", label: "System" },
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
];

export const DAY_ENDS_AT = [0, 1, 2, 3, 4] as const;

/** Where Open on start goes. */
export const START_PATHS: Record<SettingsRead["open_on_start"], string> = {
  home: "/home",
  tasks: "/tasks",
  calendar: "/calendar",
};

/** An hour of the day in the user's format: "3 AM" or "03:00". */
export function hourLabel(hour: number, format: TimeFormat): string {
  return formatTime(`${hour}:00`, format);
}

/** A file size: "2.4 MB", "820 KB". */
export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export type LayoutState = { sidebarWidth: number; sidebarHidden: boolean; panelWidth: number };

/** What differs from the default layout, as the Reset layout data line ("Sidebar 280 px ·
 * Panel 480 px"); empty when nothing does. */
export function layoutChanges(layout: LayoutState, defaults: LayoutState): string {
  const parts: string[] = [];
  if (layout.sidebarHidden) parts.push("Sidebar hidden");
  else if (layout.sidebarWidth !== defaults.sidebarWidth)
    parts.push(`Sidebar ${layout.sidebarWidth} px`);
  if (layout.panelWidth !== defaults.panelWidth) parts.push(`Panel ${layout.panelWidth} px`);
  return parts.join(" · ");
}

/** The file name from a Content-Disposition header, or a fallback. */
export function attachmentName(header: string | null, fallback: string): string {
  const match = header?.match(/filename="?([^";]+)"?/);
  return match ? match[1] : fallback;
}

/** How many rows a JSON backup holds, across its tables. */
export function backupRowCount(backup: Record<string, unknown>): number {
  const tables = backup.tables;
  if (!tables || typeof tables !== "object") return 0;
  return Object.values(tables).reduce<number>(
    (total, rows) => total + (Array.isArray(rows) ? rows.length : 0),
    0,
  );
}

/** The feed's full link, for pasting into a calendar app's "subscribe by URL". */
export function feedUrl(path: string, origin: string): string {
  return new URL(path, origin).toString();
}

/** The toast after an .ics import: what came in, what was already here, what was skipped. */
export function icsImportMessage(result: IcsImportResult): string {
  const parts = [
    result.imported === 0
      ? "No new events"
      : `Imported ${result.imported} ${result.imported === 1 ? "event" : "events"}`,
  ];
  if (result.duplicates > 0) parts.push(`${result.duplicates} already here`);
  if (result.warnings > 0) parts.push(`${result.warnings} couldn’t be read`);
  return parts.join(" · ");
}

/** "Updated just now", "Updated 5 min ago", "Updated 3 h ago", "Updated Nov 14". */
export function updatedLabel(at: string | null, now: Date): string {
  if (!at) return "Not fetched yet";
  const then = new Date(at);
  const minutes = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Updated ${hours} h ago`;
  return `Updated ${then.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}
