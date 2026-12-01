/** Files on tasks, as pure helpers: limits, names and sizes. */

/** The API's limit on one file (`app/storage.py` MAX_FILE_BYTES). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** "820 B", "14 KB", "2.4 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb)} MB`;
}

/** Why a file can't be uploaded, said before anything is sent, or null. */
export function uploadProblem(file: { name: string; size: number }): string | null {
  if (file.size > MAX_FILE_BYTES) {
    return `“${file.name}” is ${formatBytes(file.size)}. Files can be at most 10 MB.`;
  }
  return null;
}

/** The type the upload declares: the browser's guess without parameters, else binary. */
export function contentType(file: { type: string }): string {
  const type = file.type.split(";")[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(type)
    ? type
    : "application/octet-stream";
}

/**
 * The name a file is saved under. A pasted screenshot arrives as "image.png", so it is
 * named after when it was pasted: "Pasted image 2026-12-01 17.05.png".
 */
export function uploadName(file: { name: string; type: string }, pasted: boolean, now: Date) {
  if (!pasted || !/^image\.\w+$/i.test(file.name || "image.png")) return file.name || "file";
  const extension = file.name.split(".").pop() || file.type.split("/")[1] || "png";
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
    now.getHours(),
  )}.${pad(now.getMinutes())}`;
  return `Pasted image ${stamp}.${extension}`;
}

/** Whether a drag carries files (not text or a card being moved). */
export function draggingFiles(types: readonly string[] | DOMStringList): boolean {
  return Array.from(types as ArrayLike<string>).includes("Files");
}
