// Fails when the JavaScript and CSS the first page load fetches (what dist/index.html names)
// grow past the budget. Run after `pnpm build`: `pnpm size`.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// Gzipped kB. 390 kB in December 2026, after the notes editor, Clerk and the Timeline moved
// to their own chunks; the headroom is for normal growth, not for another library.
const BUDGET_KB = 450;

const dist = path.resolve(import.meta.dirname, "../dist");
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
let total = 0;
for (const file of files) total += zlib.gzipSync(fs.readFileSync(path.join(dist, file))).length;
const kb = Math.round(total / 1024);
console.log(`First load: ${files.length} files, ${kb} kB gzipped (budget ${BUDGET_KB} kB).`);
if (kb > BUDGET_KB) {
  console.error(
    "Over budget: load the new code lazily (React.lazy or import()) or raise the budget on purpose.",
  );
  process.exit(1);
}
