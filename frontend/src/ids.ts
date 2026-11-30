/** Ids are UUIDv7 strings, which sort by creation time as plain strings, as the old
 * integer ids did by subtracting. */
export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A UUID, or (in test fixtures only) a short number. */
export const ID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\\d+";
const WHOLE_ID = new RegExp(`^(?:${ID_PATTERN})$`);

export function isId(value: string | null | undefined): value is string {
  return !!value && WHOLE_ID.test(value);
}
