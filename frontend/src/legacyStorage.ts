// Runs before any store loads (main.tsx imports it first). Ids became UUIDs in the move to
// PostgreSQL, so a block timer saved with an old integer id points at nothing: drop it.
// Other saved lists of old ids (folded areas, hidden filters) simply match nothing.
const MARK = "evern.ids";
try {
  if (localStorage.getItem(MARK) !== "uuid") {
    localStorage.removeItem("life-os.block-timer");
    localStorage.setItem(MARK, "uuid");
  }
} catch {
  // Storage can be unavailable (private windows); nothing to clean then.
}
