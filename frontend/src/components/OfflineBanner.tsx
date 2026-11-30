import { WifiOff } from "lucide-react";
import { useEffect, useState } from "react";

/** Whether the browser is online, following its online and offline events. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

/** A small pill at the top while the connection is down; it never blocks the page. */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed top-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-(--border-default) bg-(--bg-surface) px-3 py-1 type-meta text-(--text-secondary) shadow-(--effect-overlay)"
    >
      <WifiOff aria-hidden className="size-3.5" />
      Offline · Reconnecting…
    </div>
  );
}
