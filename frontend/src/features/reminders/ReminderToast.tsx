import { Bell, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PANEL_OPENER, useDetailPanel } from "../../stores/detailPanelStore";
import { useReminders } from "../../stores/remindersStore";
import { formatTime, useTimeFormat } from "../tasks/format";
import { type Reminder, SNOOZE_MS, startsIn } from "./reminders";
import { useBrowserReminders } from "./useBrowserReminders";

const LINK =
  "rounded-[4px] px-1.5 py-1 text-xs font-semibold text-(--text-primary) outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring)";
const CLOSE =
  "grid size-6 shrink-0 place-items-center rounded-(--radius-6) text-(--text-tertiary) outline-none hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)";

/** Runs the reminders and shows the ones due, top right, each with Snooze 10m and Open. */
export function ReminderHost() {
  useBrowserReminders();
  const shown = useReminders((state) => state.shown);
  if (shown.length === 0) return null;
  return (
    <section
      aria-label="Upcoming reminders"
      className="fixed top-4 right-4 z-50 flex w-[320px] max-w-[calc(100vw-32px)] flex-col gap-2"
    >
      {shown.map((reminder) => (
        <ReminderCard key={reminder.key} reminder={reminder} />
      ))}
    </section>
  );
}

function ReminderCard({ reminder }: { reminder: Reminder }) {
  const format = useTimeFormat();
  const snooze = useReminders((state) => state.snooze);
  const dismiss = useReminders((state) => state.dismiss);
  const openPanel = useDetailPanel((state) => state.open);
  // "Starts in 4 min" counts down while the card is up.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface) py-2.5 pr-2 pl-3 shadow-(--effect-overlay)"
    >
      <Bell aria-hidden className="mt-0.5 size-4 shrink-0 text-(--accent-solid)" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate type-body font-medium text-(--text-primary)">
          {reminder.title}
        </span>
        <span className="type-meta text-(--text-tertiary) tabular-nums">
          {formatTime(reminder.time, format)} · {startsIn(reminder.startsAt, now)}
        </span>
        <div className="-ml-1.5 flex items-center gap-1 pt-1">
          <button
            type="button"
            className={LINK}
            onClick={() => snooze(reminder.key, Date.now() + SNOOZE_MS)}
          >
            Snooze 10m
          </button>
          <button
            type="button"
            {...PANEL_OPENER}
            className={LINK}
            onClick={() => {
              dismiss(reminder.key);
              openPanel(reminder.target);
            }}
          >
            Open
          </button>
        </div>
      </div>
      <button
        type="button"
        aria-label="Dismiss reminder"
        className={CLOSE}
        onClick={() => dismiss(reminder.key)}
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}
