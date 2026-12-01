import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRightToLine } from "lucide-react";
import { useEffect, useState } from "react";
import { moveUnfinishedFromBlockDayMutation } from "../../client/@tanstack/react-query.gen";
import type { BlockDayRead } from "../../client/types.gen";
import { today } from "../../period";
import { useChangeToast } from "../../stores/changeToastStore";
import { hasEnded, unfinishedTasks } from "./blockDay";

const clockMinute = () => new Date().toTimeString().slice(0, 5);

/** "HH:MM" now, refreshed each minute so a block's end shows the button without a reload. */
function useClockMinute(): string {
  const [now, setNow] = useState(clockMinute);
  useEffect(() => {
    const timer = setInterval(() => setNow(clockMinute()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * On a block that has ended with tasks still open: "Move 2 to Today" takes them out of
 * the block onto Today as all-day tasks, leaving dimmed ghosts (not undoable, as rollover).
 */
export function MoveUnfinishedButton({ block }: { block: BlockDayRead }) {
  const queryClient = useQueryClient();
  const showToast = useChangeToast((state) => state.show);
  const failToast = useChangeToast((state) => state.fail);
  const now = useClockMinute();
  const move = useMutation({
    ...moveUnfinishedFromBlockDayMutation(),
    onSuccess: (result) => {
      showToast(`Moved ${result.moved} ${result.moved === 1 ? "task" : "tasks"} to Today`, null);
      void queryClient.invalidateQueries();
    },
    onError: () => failToast("Couldn't move the tasks. Try again.", null),
  });
  const open = unfinishedTasks(block).length;
  if (open === 0 || !hasEnded(block, today(), now)) return null;
  const label = `Move ${open} unfinished to Today`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={move.isPending}
      onClick={() => move.mutate({ path: { schedule_id: block.schedule_id, day: block.day } })}
      className="relative z-10 flex h-6 shrink-0 items-center gap-1 rounded-(--radius-4) px-1.5 type-meta font-medium text-brand-700 outline-none hover:bg-(--bg-pressed) focus-visible:ring-2 focus-visible:ring-(--focus-ring) disabled:opacity-60"
    >
      <ArrowRightToLine aria-hidden className="size-3.5" />
      Move {open} to Today
    </button>
  );
}
