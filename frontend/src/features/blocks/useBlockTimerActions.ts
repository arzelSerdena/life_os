import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { getBlockDayQueryKey } from "../../client/@tanstack/react-query.gen";
import { updateBlockDayItem } from "../../client/sdk.gen";
import type { BlockDayItemUpdate, BlockDayRead } from "../../client/types.gen";
import { useBlockTimer } from "../../stores/blockTimerStore";
import { useChangeToast } from "../../stores/changeToastStore";
import { askForNotifications, unlockAudio } from "./blockAlarms";
import {
  extend,
  isRunning,
  markSaved,
  nextRunnable,
  pause,
  resume,
  startRun,
  type TimerRun,
  unsavedSeconds,
} from "./blockTimer";

const MAX_SECONDS = 86_400;

export function runQueryPath(run: Pick<TimerRun, "scheduleId" | "day">) {
  return { path: { schedule_id: run.scheduleId, day: run.day } };
}

/**
 * What the Play buttons and the runner bar do. Time spent is sent to the block's day
 * whenever the timer pauses, moves on or stops; the countdown itself never waits for it.
 * The run's block day is read from the query the runner bar keeps loaded.
 */
export function useBlockTimerActions() {
  const queryClient = useQueryClient();
  const showToast = useChangeToast((state) => state.show);
  const failToast = useChangeToast((state) => state.fail);

  return useMemo(() => {
    const liveBlock = (run: TimerRun) =>
      queryClient.getQueryData<BlockDayRead>(getBlockDayQueryKey(runQueryPath(run)));

    /** Send the unsaved time (and `done`) for the run's item; returns the run as saved. */
    const save = (run: TimerRun, now: number, done = false): TimerRun => {
      const seconds = unsavedSeconds(run, now);
      const item = liveBlock(run)?.items[run.position];
      // A step, task or event can take time; an empty slot or a ghost can't.
      const takesTime =
        item !== undefined &&
        !item.rolled_out &&
        (item.kind === "block_step" || item.task !== null || item.event !== null);
      const body: BlockDayItemUpdate = {};
      if (seconds > 0 && takesTime) body.add_seconds = Math.min(seconds, MAX_SECONDS);
      if (done && item?.status === "todo") body.status = "done";
      if (body.add_seconds === undefined && body.status === undefined) return run;
      void updateBlockDayItem({
        path: { schedule_id: run.scheduleId, day: run.day, position: run.position },
        body,
        throwOnError: true,
      })
        .then(({ data }) => {
          if (body.status && item?.task) {
            showToast(`Completed “${item.task.title}”`, data.batch_id ?? null);
          }
        })
        .catch(() => failToast("Couldn't save the time spent. Try again.", null))
        .finally(() => void queryClient.invalidateQueries());
      return markSaved(run, seconds);
    };

    const store = () => useBlockTimer.getState();

    return {
      /** Start the block's first step still to do; a timer already running stops first. */
      start(block: BlockDayRead) {
        const item = nextRunnable(block);
        if (!item) return;
        const running = store().run;
        if (running) save(running, Date.now());
        unlockAudio();
        askForNotifications();
        // The card's copy of the block serves the runner bar until its own query loads.
        const path = { path: { schedule_id: block.schedule_id, day: block.day } };
        if (!queryClient.getQueryData(getBlockDayQueryKey(path))) {
          queryClient.setQueryData(getBlockDayQueryKey(path), block);
        }
        store().setRun(startRun(block, item, Date.now()));
      },

      toggle() {
        const run = store().run;
        if (!run) return;
        const now = Date.now();
        if (isRunning(run)) store().setRun(pause(save(run, now), now));
        else {
          unlockAudio();
          store().setRun(resume(run, now));
        }
      },

      /** More time on this step: 5 minutes, or `minutes`. */
      extend(minutes?: number) {
        store().updateRun((run) =>
          extend(run, Date.now(), minutes === undefined ? undefined : minutes * 60_000),
        );
      },

      /** On to the next step still to do, checking this one off first if `done`. After the
       * last one the timer stops. */
      advance(done = false) {
        const run = store().run;
        if (!run) return;
        const now = Date.now();
        const block = liveBlock(run);
        save(run, now, done);
        const next = block ? nextRunnable(block, run.position) : null;
        if (block && next) {
          store().setRun(startRun(block, next, now));
          return;
        }
        store().setRun(null);
        showToast(`Finished ${run.blockTitle}`, null);
      },

      stop() {
        const run = store().run;
        if (!run) return;
        save(run, Date.now());
        store().setRun(null);
      },
    };
  }, [queryClient, showToast, failToast]);
}

export type BlockTimerActions = ReturnType<typeof useBlockTimerActions>;
