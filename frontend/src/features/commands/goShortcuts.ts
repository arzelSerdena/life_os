import { useEffect } from "react";
import { useNavigate } from "react-router";
import { canUsePageKey } from "../../keyboard";

/** G then a letter goes to a screen, as in Gmail and Linear. */
export const GO_KEYS: { key: string; path: string; label: string }[] = [
  { key: "h", path: "/home", label: "Home" },
  { key: "t", path: "/tasks/today", label: "Today" },
  { key: "i", path: "/tasks/inbox", label: "Inbox" },
  { key: "u", path: "/tasks/next-7-days", label: "Next 7 days" },
  { key: "c", path: "/calendar", label: "Calendar" },
  { key: "p", path: "/areas/projects", label: "Projects" },
  { key: "s", path: "/settings", label: "Settings" },
];

/** How long after G the second key still counts. */
export const GO_WINDOW_MS = 1500;

export function goPath(key: string): string | null {
  return GO_KEYS.find((go) => go.key === key.toLowerCase())?.path ?? null;
}

/**
 * G, then H / T / I / U / C / P / S. Listens in the capture phase, so the second key never
 * also reaches the page (the Calendar's T, a list's P). Waits while typing or a pop-up is open.
 */
export function useGoShortcuts(): void {
  const navigate = useNavigate();
  useEffect(() => {
    let armedAt = 0;
    const onKey = (event: KeyboardEvent) => {
      if (event.shiftKey || !canUsePageKey(event)) {
        armedAt = 0;
        return;
      }
      const key = event.key.toLowerCase();
      if (armedAt && Date.now() - armedAt < GO_WINDOW_MS) {
        armedAt = 0;
        const path = goPath(key);
        if (!path) return;
        event.preventDefault();
        event.stopPropagation();
        navigate(path);
        return;
      }
      armedAt = key === "g" ? Date.now() : 0;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [navigate]);
}
