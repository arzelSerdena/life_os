import { Pause, Play } from "lucide-react";
import type { BlockDayRead } from "../../client/types.gen";
import { useBlockTimer } from "../../stores/blockTimerStore";
import { Chip } from "../pickers/chips";
import { canRun, isRunning } from "./blockTimer";
import { useBlockTimerActions } from "./useBlockTimerActions";
import { useToday } from "./useToday";

/** The detail panel's chip: Play, or Pause and Resume on the running block. */
export function BlockTimerChip({ block }: { block: BlockDayRead }) {
  const today = useToday();
  const actions = useBlockTimerActions();
  const run = useBlockTimer((state) => state.run);
  const isThis = run?.scheduleId === block.schedule_id && run.day === block.day;
  if (!isThis && !canRun(block, today)) return null;
  const running = isThis && run !== null && isRunning(run);
  return (
    <Chip
      icon={running ? Pause : Play}
      onPress={() => (isThis ? actions.toggle() : actions.start(block))}
    >
      {running ? "Pause" : isThis ? "Resume" : "Play"}
    </Chip>
  );
}

/**
 * Starts the block timer on today's block (its first step still to do); on the block
 * that is running, pauses and resumes it. Hidden on other days and when nothing is left.
 */
export function BlockPlayButton({
  block,
  className = "",
}: {
  block: BlockDayRead;
  className?: string;
}) {
  const today = useToday();
  const actions = useBlockTimerActions();
  const run = useBlockTimer((state) => state.run);
  const isThis = run?.scheduleId === block.schedule_id && run.day === block.day;
  if (!isThis && !canRun(block, today)) return null;
  const running = isThis && run !== null && isRunning(run);
  const label = running
    ? `Pause ${block.title}`
    : isThis
      ? `Resume ${block.title}`
      : `Start ${block.title}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={running ? "Pause" : isThis ? "Resume" : "Start the timer"}
      onClick={() => (isThis ? actions.toggle() : actions.start(block))}
      className={`relative z-10 grid size-6 shrink-0 place-items-center rounded-full text-brand-700 outline-none hover:bg-(--bg-pressed) focus-visible:ring-2 focus-visible:ring-(--focus-ring) ${className}`}
    >
      {running ? (
        <Pause aria-hidden className="size-3.5" fill="currentColor" />
      ) : (
        <Play aria-hidden className="size-3.5" fill="currentColor" />
      )}
    </button>
  );
}
