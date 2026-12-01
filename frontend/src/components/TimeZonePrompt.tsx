import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import { useState } from "react";
import { browserTimeZone } from "../apiClient";
import { APP_NAME } from "../brand";
import { getSettingsOptions } from "../client/@tanstack/react-query.gen";
import { useUpdateSettings } from "../features/settings/controls";

const DISMISSED_KEY = "evern.timeZonePrompt.dismissed";

/** The pair a "Keep" answered, so the same question isn't asked again on this device. */
function pairKey(saved: string, browser: string): string {
  return `${saved}→${browser}`;
}

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function writeDismissed(value: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, value);
  } catch {
    // Private windows can refuse storage; the prompt then shows again next time.
  }
}

/** "Asia/Manila" → "Manila"; "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export function zoneLabel(zone: string): string {
  return (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");
}

/**
 * When this device's time zone differs from the one in Settings (a trip, a new laptop, or
 * an account from before time zones), a slim bar above the page offers to switch. It sits
 * in the layout, so it never covers anything; Keep hides it for that pair of zones on this
 * device.
 */
export function TimeZonePrompt() {
  const settings = useQuery(getSettingsOptions());
  const update = useUpdateSettings();
  const [dismissed, setDismissed] = useState(readDismissed);
  const browser = browserTimeZone();
  const saved = settings.data?.timezone;
  if (!saved || !browser || saved === browser) return null;
  const pair = pairKey(saved, browser);
  if (dismissed === pair) return null;

  const keep = () => {
    writeDismissed(pair);
    setDismissed(pair);
  };
  return (
    <section
      aria-label="Time zone"
      className="flex shrink-0 items-center justify-center gap-3 border-b border-(--border-default) bg-(--bg-surface) px-(--page-gutter) py-1.5"
    >
      <Globe aria-hidden className="size-4 shrink-0 text-(--text-secondary)" />
      <p className="min-w-0 type-meta text-(--text-secondary)">
        This device is on <span className="text-(--text-primary)">{zoneLabel(browser)}</span> time;{" "}
        {APP_NAME} uses <span className="text-(--text-primary)">{zoneLabel(saved)}</span>.
      </p>
      <Button
        variant="ghost"
        className="h-7 shrink-0 px-2 text-xs font-medium text-(--text-secondary)"
        onPress={keep}
      >
        Keep
      </Button>
      <Button
        className="h-7 shrink-0 bg-brand-700 px-2.5 text-xs font-medium text-white"
        isPending={update.isPending}
        onPress={() => update.save({ timezone: browser })}
      >
        Use {zoneLabel(browser)}
      </Button>
    </section>
  );
}
