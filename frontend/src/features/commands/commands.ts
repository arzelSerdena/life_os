import type { MetricRead, SearchHitRead } from "../../client/types.gen";
import type { ModuleKey } from "../../stores/modulesStore";
import { projectPath } from "../projects/paths";

/** What a command does when it is run. */
export type CommandAction =
  | { kind: "go"; to: string }
  | { kind: "new-task" }
  | { kind: "new-event" }
  | { kind: "toggle-sidebar" }
  | { kind: "shortcuts" }
  | { kind: "start-focus" }
  | { kind: "log-metric"; metric: Pick<MetricRead, "id" | "title" | "format" | "unit"> };

export type Command = {
  id: string;
  label: string;
  /** Extra words it is found by ("Go to Today" by "agenda", say). */
  keywords?: string;
  /** The shortcut it shows on the right. */
  keys?: string[];
  /** The optional module it belongs to; hidden while that module is off. */
  module?: ModuleKey;
  action: CommandAction;
};

/** Every command, in the order the empty palette lists them. */
export const COMMANDS: Command[] = [
  { id: "new-task", label: "New task", keys: ["Ctrl", "N"], action: { kind: "new-task" } },
  { id: "new-event", label: "New event", action: { kind: "new-event" } },
  { id: "home", label: "Go to Home", action: { kind: "go", to: "/home" } },
  { id: "today", label: "Go to Today", action: { kind: "go", to: "/tasks/today" } },
  { id: "inbox", label: "Go to Inbox", action: { kind: "go", to: "/tasks/inbox" } },
  { id: "next-7", label: "Go to Next 7 days", action: { kind: "go", to: "/tasks/next-7-days" } },
  { id: "all-tasks", label: "Go to All tasks", action: { kind: "go", to: "/tasks/all" } },
  { id: "calendar", label: "Go to Calendar", action: { kind: "go", to: "/calendar" } },
  {
    id: "plan",
    label: "Go to Plan",
    keywords: "life areas overview",
    action: { kind: "go", to: "/areas" },
  },
  { id: "projects", label: "Go to Projects", action: { kind: "go", to: "/areas/projects" } },
  {
    id: "routines",
    label: "Go to Routines",
    module: "routines",
    action: { kind: "go", to: "/areas/routines" },
  },
  {
    id: "blocks",
    label: "Go to Blocks",
    module: "blocks",
    keywords: "focus pomodoro time blocks",
    action: { kind: "go", to: "/areas/blocks" },
  },
  {
    id: "archive",
    label: "Go to Finished & archived",
    keywords: "archived completed done",
    action: { kind: "go", to: "/areas/archived" },
  },
  {
    id: "completed",
    label: "Go to Completed tasks",
    action: { kind: "go", to: "/tasks/completed" },
  },
  {
    id: "cancelled",
    label: "Go to Cancelled tasks",
    action: { kind: "go", to: "/tasks/cancelled" },
  },
  {
    id: "settings",
    label: "Go to Settings",
    keywords: "export data",
    action: { kind: "go", to: "/settings" },
  },
  {
    id: "focus",
    label: "Start focus (25m)",
    keywords: "timer pomodoro focus session",
    action: { kind: "start-focus" },
  },
  {
    id: "sidebar",
    label: "Show or hide the sidebar",
    keys: ["Ctrl", "B"],
    action: { kind: "toggle-sidebar" },
  },
  {
    id: "shortcuts",
    label: "Keyboard shortcuts",
    keys: ["?"],
    keywords: "keys help",
    action: { kind: "shortcuts" },
  },
];

/**
 * Quick-log: a "Log Weight…" command for each active manual metric. They are found by
 * typing (the metric's name, or "log"), never listed in the blank palette.
 */
export function metricCommands(metrics: MetricRead[]): Command[] {
  return metrics
    .filter((metric) => metric.source === "manual" && metric.archived_at === null)
    .map((metric) => ({
      id: `log-${metric.id}`,
      label: `Log ${metric.title}…`,
      keywords: "log metric track record entry",
      action: {
        kind: "log-metric",
        metric: { id: metric.id, title: metric.title, format: metric.format, unit: metric.unit },
      },
    }));
}

/** How well `text` matches: 0 starts with the query, 1 a word does, 2 contains it, null not. */
function matchRank(text: string, query: string): number | null {
  const lower = text.toLowerCase();
  if (lower.startsWith(query)) return 0;
  if (lower.includes(` ${query}`)) return 1;
  return lower.includes(query) ? 2 : null;
}

/**
 * The commands for a query: all of them when it is blank, otherwise those whose label (with
 * or without "Go to") or keywords contain it, best matches first.
 */
export function filterCommands(query: string, commands: Command[] = COMMANDS): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const ranked: { command: Command; rank: number }[] = [];
  for (const command of commands) {
    const ranks = [
      matchRank(command.label, q),
      matchRank(command.label.replace(/^Go to /, ""), q),
      command.keywords ? matchRank(command.keywords, q) : null,
    ].filter((rank): rank is number => rank !== null);
    if (ranks.length > 0) ranked.push({ command, rank: Math.min(...ranks) });
  }
  // The sort is stable, so equal matches keep the list's order.
  return ranked.sort((a, b) => a.rank - b.rank).map((item) => item.command);
}

/** A row of the palette: a command, or an item to jump to. */
export type PaletteRow =
  | { key: string; group: PaletteGroup; kind: "command"; command: Command }
  | { key: string; group: PaletteGroup; kind: "hit"; hit: SearchHitRead };

export type PaletteGroup = "Recent" | "Commands" | "Life areas" | "Projects" | "Routines" | "Tasks";

/** A query starting with `>` lists commands only (as in code editors). */
export const COMMAND_PREFIX = ">";

export function isCommandQuery(query: string): boolean {
  return query.trimStart().startsWith(COMMAND_PREFIX);
}

/** What the search API is asked: nothing in command mode. */
export function searchQuery(query: string): string {
  return isCommandQuery(query) ? "" : query.trim();
}

const HIT_GROUPS: Record<SearchHitRead["kind"], PaletteGroup> = {
  life_area: "Life areas",
  project: "Projects",
  routine: "Routines",
  task: "Tasks",
};

/**
 * The palette's rows. Blank, the recently opened items and then every command. With a query,
 * the items found come first (areas, projects, routines, tasks, as the API orders them) and
 * then the matching commands, except that a command matching from its first letter (typing
 * "inb" for Go to Inbox) comes first. A query starting with `>` lists only commands.
 */
export function paletteRows(
  query: string,
  hits: SearchHitRead[],
  enabled: Partial<Record<ModuleKey, boolean>> = {},
  recent: SearchHitRead[] = [],
  /** Commands found only by typing, like quick-log's (metricCommands). */
  typed: Command[] = [],
): PaletteRow[] {
  const blank = query.trim() === "" || query.trim() === COMMAND_PREFIX;
  const available = [...COMMANDS, ...(blank ? [] : typed)].filter(
    (command) => !command.module || enabled[command.module] !== false,
  );
  const shown = (hit: SearchHitRead) => hit.kind !== "routine" || enabled.routines !== false;
  const commandMode = isCommandQuery(query);
  if (commandMode) query = query.trimStart().slice(COMMAND_PREFIX.length);
  const shownHits = commandMode ? [] : hits.filter(shown);
  const commands = filterCommands(query, available).map(
    (command): PaletteRow => ({
      key: `command-${command.id}`,
      group: "Commands",
      kind: "command",
      command,
    }),
  );
  const items = shownHits.map(
    (hit): PaletteRow => ({
      key: `${hit.kind}-${hit.id}`,
      group: HIT_GROUPS[hit.kind],
      kind: "hit",
      hit,
    }),
  );
  const q = query.trim().toLowerCase();
  if (q === "" && !commandMode) {
    const recentRows = recent
      .filter(shown)
      .map((hit): PaletteRow => ({ key: `recent-${hit.id}`, group: "Recent", kind: "hit", hit }));
    return [...recentRows, ...commands];
  }
  const leads =
    q !== "" &&
    commands.some(
      (row) =>
        row.kind === "command" &&
        (matchRank(row.command.label, q) === 0 ||
          matchRank(row.command.label.replace(/^Go to /, ""), q) === 0),
    );
  return leads ? [...commands, ...items] : [...items, ...commands];
}

const STATUS_NAMES: Record<string, string> = { done: "Done", cancelled: "Cancelled" };

const MATCH_LABELS: Record<SearchHitRead["matched_in"], string> = {
  title: "",
  notes: "Notes",
  subtask: "Subtask",
  tag: "Tag",
};

/** Where the query matched, when not in the title: "Notes: …the stretch…", "#travel". */
export function hitMatch(hit: SearchHitRead): string {
  if (hit.matched_in === "title" || !hit.snippet) return "";
  if (hit.matched_in === "tag") return `#${hit.snippet}`;
  return `${MATCH_LABELS[hit.matched_in]}: ${hit.snippet}`;
}

/** The data line beside an item: where the query matched (when not in its title), where
 * it lives and, when finished, its status. */
export function hitMeta(hit: SearchHitRead): string {
  const parts: string[] = [];
  const match = hitMatch(hit);
  if (match) parts.push(match);
  if (hit.kind === "project" || hit.kind === "task") {
    if (hit.life_area_title) parts.push(hit.life_area_title);
    if (hit.project_title) parts.push(hit.project_title);
    if (hit.kind === "task" && !hit.life_area_id) parts.push("Inbox");
  }
  const status = hit.status ? STATUS_NAMES[hit.status] : undefined;
  if (status) parts.push(status);
  return parts.join(" · ");
}

/** Where an item opens: an area, project or routine page, or a task in the detail panel. */
export type HitTarget = { kind: "go"; to: string } | { kind: "panel"; id: string };

export function hitTarget(hit: SearchHitRead): HitTarget {
  switch (hit.kind) {
    case "life_area":
      return { kind: "go", to: `/areas/${hit.id}` };
    case "project":
      return { kind: "go", to: projectPath(hit.id) };
    case "routine":
      return { kind: "go", to: `/areas/routines/${hit.id}` };
    case "task":
      return { kind: "panel", id: hit.id };
  }
}
