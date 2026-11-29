import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { listBlockDaysOptions } from "../../client/@tanstack/react-query.gen";
import type { BlockDayRead } from "../../client/types.gen";
import { today as localToday } from "../../period";
import { useBlockTimer } from "../../stores/blockTimerStore";
import { useChangeToast } from "../../stores/changeToastStore";
import { notify, playChime } from "./blockAlarms";

const CHECK_EVERY_MS = 15_000;
/** A start missed by more than this (the app was closed) gives no alarm. */
const LATE_BY_MS = 2 * 60_000;

/** The blocks whose alarm is due at `now`: started within the last two minutes. */
export function dueAlarms(
  blocks: readonly BlockDayRead[],
  now: Date,
  fired: readonly string[],
): BlockDayRead[] {
  return blocks.filter((block) => {
    if (!block.alarm_enabled || block.is_cancelled || !block.start_time) return false;
    if (fired.includes(alarmKey(block))) return false;
    const startsAt = new Date(`${block.day}T${block.start_time}`).getTime();
    const late = now.getTime() - startsAt;
    return late >= 0 && late < LATE_BY_MS;
  });
}

export function alarmKey(block: Pick<BlockDayRead, "schedule_id" | "day">): string {
  return `${block.schedule_id}:${block.day}`;
}

/** Chimes and notifies when a block with its alarm on reaches its start time today. */
export function useBlockStartAlarms() {
  const day = localToday();
  const blocks = useQuery(listBlockDaysOptions({ query: { start: day, count: 1 } })).data;
  const showToast = useChangeToast((state) => state.show);

  useEffect(() => {
    if (!blocks?.some((block) => block.alarm_enabled)) return;
    const check = () => {
      const { firedAlarms, muted, markAlarmFired, run } = useBlockTimer.getState();
      for (const block of dueAlarms(blocks, new Date(), firedAlarms)) {
        markAlarmFired(alarmKey(block), block.day);
        // Already running this block: nothing to remind.
        if (run?.scheduleId === block.schedule_id && run.day === block.day) continue;
        if (!muted) playChime();
        notify(`${block.title} starts now`);
        showToast(`${block.title} starts now`, null);
      }
    };
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [blocks, showToast]);
}
