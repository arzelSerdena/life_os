import type { TagRead } from "../../client/types.gen";

/** Cards show this many tags, then `+N`. */
export const MAX_CARD_TAGS = 2;
export const MAX_TAG_LENGTH = 40;
/** The API's limit on one item's tags. */
export const MAX_ITEM_TAGS = 20;

/** The tags a card shows, and how many more it doesn't. */
export function cardTags<T>(tags: readonly T[], max = MAX_CARD_TAGS): { shown: T[]; more: number } {
  return { shown: tags.slice(0, max), more: Math.max(0, tags.length - max) };
}

/**
 * What a typed name becomes: no leading `#`, and spaces, commas and `#` inside turned into
 * hyphens ("#deep work" → "deep-work"), cut at 40 characters. Empty when nothing is left.
 */
export function cleanTagName(input: string): string {
  return input
    .trim()
    .replace(/^#+/, "")
    .replace(/[\s,#]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_TAG_LENGTH);
}

/** Tags by name, ignoring case, as the API sorts them. */
export function byName<T extends { name: string }>(tags: readonly T[]): T[] {
  return [...tags].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

/** Tags whose name contains the query (case-insensitive), those starting with it first. */
export function matchTags<T extends { name: string }>(tags: readonly T[], query: string): T[] {
  const q = cleanTagName(query).toLowerCase();
  const sorted = byName(tags);
  if (!q) return sorted;
  const starts = sorted.filter((tag) => tag.name.toLowerCase().startsWith(q));
  const contains = sorted.filter(
    (tag) => !tag.name.toLowerCase().startsWith(q) && tag.name.toLowerCase().includes(q),
  );
  return [...starts, ...contains];
}

/** The name a new tag would get from the query, or null when it's empty or already a tag. */
export function newTagName(tags: readonly { name: string }[], query: string): string | null {
  const name = cleanTagName(query);
  if (!name) return null;
  const taken = tags.some((tag) => tag.name.toLowerCase() === name.toLowerCase());
  return taken ? null : name;
}

/** The item's tag ids with `id` added or taken off. */
export function toggleTag(tags: readonly TagRead[], id: string): string[] {
  const ids = tags.map((tag) => tag.id);
  return ids.includes(id) ? ids.filter((tagId) => tagId !== id) : [...ids, id];
}
