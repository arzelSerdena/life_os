import { parseDate, relativeName } from "../pickers/dates";
import { cleanTagName, matchTags, newTagName } from "../tags/tags";
import type { Priority } from "../tasks/board";

/**
 * Smart Typing, as pure functions: the tokens a quick-capture title holds and what they
 * set. A token starts a word and runs to the next space:
 *
 * - `#name` adds a tag (an existing one whatever its case, else a new one made on create);
 * - `@today`, `@tom`, `@fri`, `@+3d`, `@11/20`, `@2026-11-20` schedules the task;
 * - `!high` / `!h` / `!1`, `!medium` / `!med` / `!m` / `!2`, `!low` / `!l` / `!3` sets the
 *   priority;
 * - `+name` files it in an open project (its title with hyphens for spaces, or the start of
 *   one that only one project has).
 *
 * The last date, priority and project win; earlier ones stay text. A token the user keeps
 * as text (`kept`) is never read again, whatever its position.
 */

export type TokenKind = "tag" | "date" | "priority" | "project";

export type SmartTag = { id: string; name: string };
export type SmartProject = { id: string; title: string; life_area_id: string | null };

export type SmartToken = {
  kind: TokenKind;
  /** Where the token sits in the text, its sigil included. */
  start: number;
  end: number;
  raw: string;
  /** What it reads as, for its chip: "#deep-work", "Fri", "High", "Home reno". */
  label: string;
  tagId?: string;
  /** A tag to create first. */
  newTag?: string;
  date?: string;
  priority?: Priority;
  project?: SmartProject;
};

export type SmartContext = {
  today: string;
  tags: readonly SmartTag[];
  projects: readonly SmartProject[];
};

const TOKEN = /(^|\s)([#@!+])(\S+)/g;

const PRIORITY_WORDS: Record<string, Priority> = {
  high: "high",
  h: "high",
  "1": "high",
  medium: "medium",
  med: "medium",
  m: "medium",
  "2": "medium",
  low: "low",
  l: "low",
  "3": "low",
};

const PRIORITY_LABELS: Record<Priority, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  none: "None",
};

/** The key a kept-as-text token is remembered by. */
export function keepKey(token: Pick<SmartToken, "kind" | "raw">): string {
  return `${token.kind}:${token.raw.toLowerCase()}`;
}

/** A project's title as one word: lower case, spaces as hyphens ("Home reno" → "home-reno"). */
export function projectSlug(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, "-");
}

/** The project `+word` names: its whole slug, else the start of exactly one project's. */
export function matchProject<T extends SmartProject>(
  projects: readonly T[],
  word: string,
): T | undefined {
  const query = word.toLowerCase();
  if (!query) return undefined;
  const exact = projects.find((p) => projectSlug(p.title) === query);
  if (exact) return exact;
  if (query.length < 2) return undefined;
  const starts = projects.filter((p) => projectSlug(p.title).startsWith(query));
  return starts.length === 1 ? starts[0] : undefined;
}

function readToken(
  sigil: string,
  body: string,
  context: SmartContext,
): Omit<SmartToken, "start" | "end" | "raw"> | null {
  if (sigil === "#") {
    if (/[#,]/.test(body)) return null;
    const name = cleanTagName(body);
    if (!name) return null;
    const existing = context.tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
    return existing
      ? { kind: "tag", label: `#${existing.name}`, tagId: existing.id }
      : { kind: "tag", label: `#${name}`, newTag: name };
  }
  if (sigil === "@") {
    const date = parseDate(body, context.today);
    return date ? { kind: "date", label: relativeName(date, context.today), date } : null;
  }
  if (sigil === "!") {
    const priority = PRIORITY_WORDS[body.toLowerCase()];
    return priority ? { kind: "priority", label: PRIORITY_LABELS[priority], priority } : null;
  }
  const project = matchProject(context.projects, body);
  return project ? { kind: "project", label: project.title, project } : null;
}

/** The tokens in `text`, in order. */
export function findTokens(
  text: string,
  context: SmartContext,
  kept: ReadonlySet<string> = new Set(),
): SmartToken[] {
  const found: SmartToken[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const start = (match.index ?? 0) + match[1].length;
    const raw = `${match[2]}${match[3]}`;
    const read = readToken(match[2], match[3], context);
    if (!read) continue;
    const token: SmartToken = { ...read, start, end: start + raw.length, raw };
    if (kept.has(keepKey(token))) continue;
    found.push(token);
  }
  // One date, priority and project: the last of each.
  return found.filter(
    (token, index) =>
      token.kind === "tag" || !found.slice(index + 1).some((later) => later.kind === token.kind),
  );
}

/** The title with the tokens taken out and the spaces they leave closed up. */
export function stripTokens(text: string, tokens: readonly SmartToken[]): string {
  let result = "";
  let from = 0;
  for (const token of tokens) {
    result += `${text.slice(from, token.start)} `;
    from = token.end;
  }
  return (result + text.slice(from)).replace(/\s+/g, " ").trim();
}

/** What the tokens set. Tags are in order, with no repeats. */
export function tokenValues(tokens: readonly SmartToken[]): {
  tagIds: string[];
  newTags: string[];
  date?: string;
  priority?: Priority;
  project?: SmartProject;
} {
  const tagIds = [...new Set(tokens.flatMap((t) => (t.tagId ? [t.tagId] : [])))];
  const newTags: string[] = [];
  for (const token of tokens) {
    if (token.newTag && !newTags.some((n) => n.toLowerCase() === token.newTag?.toLowerCase())) {
      newTags.push(token.newTag);
    }
  }
  return {
    tagIds,
    newTags,
    date: tokens.find((t) => t.kind === "date")?.date,
    priority: tokens.find((t) => t.kind === "priority")?.priority,
    project: tokens.find((t) => t.kind === "project")?.project,
  };
}

/** The token whose end the caret sits at, if any (for Backspace's keep-as-text). */
export function tokenEndingAt(tokens: readonly SmartToken[], caret: number): SmartToken | null {
  return tokens.find((token) => token.end === caret) ?? null;
}

// ---------- suggestions while typing a `#` or `+` word

export type Suggestion = {
  key: string;
  label: string;
  /** What replaces the word, a space after it. */
  insert: string;
  isNew?: boolean;
};

export type ActiveWord = { kind: "tag" | "project"; start: number; query: string };

/** The `#` or `+` word the caret is at the end of, while it is being typed. */
export function activeWord(text: string, caret: number): ActiveWord | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)([#+])([^\s#,+]*)$/.exec(before);
  if (!match || (caret < text.length && !/\s/.test(text[caret]))) return null;
  return {
    kind: match[2] === "#" ? "tag" : "project",
    start: before.length - match[2].length - match[3].length,
    query: match[3],
  };
}

const MAX_SUGGESTIONS = 5;

export function suggestions(word: ActiveWord, context: SmartContext): Suggestion[] {
  if (word.kind === "tag") {
    const shown = matchTags(context.tags, word.query)
      .slice(0, MAX_SUGGESTIONS)
      .map((tag) => ({ key: `tag-${tag.id}`, label: `#${tag.name}`, insert: `#${tag.name}` }));
    const name = newTagName(context.tags, word.query);
    return name
      ? [...shown, { key: "new-tag", label: `Create #${name}`, insert: `#${name}`, isNew: true }]
      : shown;
  }
  const query = word.query.toLowerCase();
  return context.projects
    .filter((p) => projectSlug(p.title).includes(query) || p.title.toLowerCase().includes(query))
    .sort(
      (a, b) =>
        Number(!projectSlug(a.title).startsWith(query)) -
          Number(!projectSlug(b.title).startsWith(query)) || a.title.localeCompare(b.title),
    )
    .slice(0, MAX_SUGGESTIONS)
    .map((p) => ({ key: `project-${p.id}`, label: p.title, insert: `+${projectSlug(p.title)}` }));
}

/** The text with the active word replaced by the suggestion, and where the caret goes. */
export function applySuggestion(
  text: string,
  word: ActiveWord,
  caret: number,
  suggestion: Suggestion,
): { text: string; caret: number } {
  const after = text.slice(caret).replace(/^\s*/, "");
  const inserted = `${suggestion.insert} `;
  return {
    text: text.slice(0, word.start) + inserted + after,
    caret: word.start + inserted.length,
  };
}
