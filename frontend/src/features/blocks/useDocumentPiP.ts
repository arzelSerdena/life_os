import { useCallback, useEffect, useState } from "react";

type DocumentPictureInPicture = {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
};

function pipApi(): DocumentPictureInPicture | null {
  if (typeof window === "undefined" || !("documentPictureInPicture" in window)) return null;
  return (window as unknown as { documentPictureInPicture: DocumentPictureInPicture })
    .documentPictureInPicture;
}

/** Give the pop-out window the app's styles and theme. */
function copyLook(target: Window) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = target.document.createElement("style");
      style.textContent = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join("\n");
      target.document.head.append(style);
    } catch {
      // A stylesheet from another origin can't be read; link to it instead.
      if (!sheet.href) continue;
      const link = target.document.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      target.document.head.append(link);
    }
  }
  syncTheme(target);
}

function syncTheme(target: Window) {
  const root = document.documentElement;
  const theirs = target.document.documentElement;
  if (root.dataset.theme) theirs.dataset.theme = root.dataset.theme;
  else delete theirs.dataset.theme;
  theirs.style.colorScheme = root.style.colorScheme;
  theirs.className = root.className;
}

/**
 * An always-on-top window (Document Picture-in-Picture, Chrome and Edge 116+) to render
 * into with a portal. `supported` is false elsewhere, and the pop-out button stays hidden.
 */
export function useDocumentPiP() {
  const api = pipApi();
  const [pipWindow, setPipWindow] = useState<Window | null>(null);

  const open = useCallback(async () => {
    if (!api) return;
    try {
      const opened = await api.requestWindow({ width: 340, height: 180 });
      copyLook(opened);
      opened.document.title = "Block timer";
      opened.addEventListener("pagehide", () => setPipWindow(null), { once: true });
      setPipWindow(opened);
    } catch {
      // Refused (no click, or already open elsewhere): the bar in the app stays.
    }
  }, [api]);

  const close = useCallback(() => pipWindow?.close(), [pipWindow]);

  // Follow theme changes made while it is open.
  useEffect(() => {
    if (!pipWindow) return;
    const observer = new MutationObserver(() => syncTheme(pipWindow));
    observer.observe(document.documentElement, { attributes: true });
    return () => observer.disconnect();
  }, [pipWindow]);

  return { supported: api !== null, pipWindow, open, close };
}
