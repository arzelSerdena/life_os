import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { getDaysOptions } from "../../client/@tanstack/react-query.gen";
import { today as localToday } from "../../period";
import { useBlockTimer } from "../../stores/blockTimerStore";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { useReminders } from "../../stores/remindersStore";
import { notify, playChime } from "../blocks/blockAlarms";
import { formatTime, useTimeFormat } from "../tasks/format";
import { dueReminders, remindersFor } from "./reminders";

const CHECK_EVERY_MS = 15_000;
/** Today's list is fetched again this often, so items added in another tab are seen. */
const REFRESH_EVERY_MS = 5 * 60_000;

/**
 * Reminds about today's timed tasks and events while the app is open: a chime, a system
 * notification when allowed, and the in-app reminder toast. Mounted once, in AppLayout. It
 * never asks for notification permission; Settings › Reminders does, when turned on.
 */
export function useBrowserReminders(): void {
  const enabled = useReminders((state) => state.enabled);
  const day = localToday();
  const format = useTimeFormat();
  const query = useQuery({
    ...getDaysOptions({ query: { start: day, count: 1 } }),
    enabled,
    refetchInterval: REFRESH_EVERY_MS,
  });
  const days = query.data?.days;
  const reminders = useMemo(
    () => days?.filter((d) => d.day === day).flatMap(remindersFor) ?? [],
    [days, day],
  );

  useEffect(() => {
    if (!enabled || reminders.length === 0) return;
    const check = () => {
      const { leadMinutes, fired, snoozed, fire } = useReminders.getState();
      for (const reminder of dueReminders(reminders, Date.now(), leadMinutes, fired, snoozed)) {
        fire(reminder, day);
        if (!useBlockTimer.getState().muted) playChime();
        notify(reminder.title, `At ${formatTime(reminder.time, format)}`, {
          tag: `life-os-reminder:${reminder.key}`,
          onClick: () => useDetailPanel.getState().open(reminder.target),
        });
      }
    };
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [enabled, reminders, day, format]);
}
