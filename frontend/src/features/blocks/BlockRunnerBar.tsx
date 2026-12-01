import { useQuery } from "@tanstack/react-query";
import {
  Blocks,
  Check,
  FastForward,
  type LucideIcon,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { APP_NAME } from "../../brand";
import { getBlockDayOptions } from "../../client/@tanstack/react-query.gen";
import type { BlockDayItemRead, BlockDayRead } from "../../client/types.gen";
import { startTimerSync, useBlockTimer } from "../../stores/blockTimerStore";
import { useDetailPanel } from "../../stores/detailPanelStore";
import { notify, playChime } from "./blockAlarms";
import { lengthLabel } from "./blocks";
import {
  elapsed,
  formatClock,
  isFocus,
  isRunnable,
  isRunning,
  isTimeUp,
  nextRunnable,
  remaining,
  type TimerRun,
} from "./blockTimer";
import { isTimerLeader } from "./timerSync";
import { useBlockStartAlarms } from "./useBlockStartAlarms";
import { type BlockTimerActions, runQueryPath, useBlockTimerActions } from "./useBlockTimerActions";
import { useDocumentPiP } from "./useDocumentPiP";

/** Mounted once by AppLayout: the start alarms, and the runner bar while a timer runs. */
export function BlockRunnerHost() {
  useBlockStartAlarms();
  useEffect(() => startTimerSync(), []);
  const run = useBlockTimer((state) => state.run);
  return run ? <BlockRunnerBar run={run} /> : null;
}

/** Re-renders a few times a second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [active]);
  return active ? now : Date.now();
}

/**
 * The running block timer, docked at the bottom right (left of the detail panel when it
 * is open), and in an always-on-top window when popped out. When a step's time is up it
 * chimes and notifies, then waits for Done, Skip or +5m, unless auto-advance is on.
 */
function BlockRunnerBar({ run }: { run: TimerRun }) {
  const actions = useBlockTimerActions();
  const autoAdvance = useBlockTimer((state) => state.autoAdvance);
  const muted = useBlockTimer((state) => state.muted);
  const updateRun = useBlockTimer((state) => state.updateRun);
  const setRun = useBlockTimer((state) => state.setRun);
  const focus = isFocus(run);
  const query = useQuery({ ...getBlockDayOptions(runQueryPath(run)), enabled: !focus });
  const block = query.data;
  const now = useNow(isRunning(run));
  const pip = useDocumentPiP();
  const hasPanel = useDetailPanel((state) => state.target !== null);
  const panelWidth = useDetailPanel((state) => state.width);
  const [expanded, setExpanded] = useState(false);
  useFocusTitle(run, now);

  // Time up: chime and notify once, then wait (or move on with auto-advance).
  useEffect(() => {
    // Only the leading tab chimes and moves on, so other open tabs don't repeat it.
    if (!isRunning(run) || run.alarmed || !isTimeUp(run, now) || !isTimerLeader()) return;
    updateRun((current) => ({ ...current, alarmed: true }));
    if (!muted) playChime();
    const next = block ? nextRunnable(block, run.position) : null;
    notify(
      `Time's up: ${run.stepTitle}`,
      focus
        ? "Focus session over"
        : next
          ? `Next: ${next.title}`
          : `That was the last step of ${run.blockTitle}`,
    );
    if (autoAdvance && block && !focus) actions.advance(true);
  }, [now, run, muted, autoAdvance, block, actions, updateRun, focus]);

  // Follow the block: a step checked off elsewhere moves on, a cancelled or deleted day stops.
  useEffect(() => {
    if (focus || !isTimerLeader()) return;
    if (query.error) {
      setRun(null);
      return;
    }
    if (!block || query.isFetching) return;
    if (block.is_cancelled) {
      actions.stop();
      return;
    }
    const item = block.items[run.position];
    if (!item || !isRunnable(item)) actions.advance();
  }, [block, query.isFetching, query.error, run.position, actions, setRun, focus]);

  // The pop-out closes with the timer.
  useEffect(() => {
    const opened = pip.pipWindow;
    return () => opened?.close();
  }, [pip.pipWindow]);

  const controls = (popped: boolean) => (
    <RunnerControls
      run={run}
      now={now}
      block={block}
      actions={actions}
      popped={popped}
      onPopOut={pip.supported && !pip.pipWindow ? () => void pip.open() : undefined}
    />
  );

  return (
    <>
      <section
        aria-label="Block timer"
        style={{ right: hasPanel ? panelWidth + 24 : 24 }}
        className={`fixed bottom-6 z-40 overflow-hidden border border-(--border-default) bg-(--bg-surface) shadow-(--effect-overlay) ${
          expanded ? "w-[400px] rounded-(--radius-12)" : "rounded-full"
        }`}
      >
        {expanded ? (
          <>
            {controls(false)}
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="w-full border-t border-(--border-default) py-1 type-meta text-(--text-tertiary) outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
            >
              Show less
            </button>
          </>
        ) : (
          <FocusPill
            run={run}
            now={now}
            actions={actions}
            onExpand={() => setExpanded(true)}
            onPopOut={pip.supported && !pip.pipWindow ? () => void pip.open() : undefined}
          />
        )}
      </section>
      {pip.pipWindow &&
        createPortal(
          <div className="flex h-screen flex-col justify-center overflow-hidden bg-(--bg-surface)">
            {controls(true)}
          </div>,
          pip.pipWindow.document.body,
        )}
    </>
  );
}

/** "14:32 · Focus · Evern" in the tab while a timer runs; the page's title comes back after. */
function useFocusTitle(run: TimerRun, now: number) {
  const left = remaining(run, now);
  const clock = formatClock(left ?? elapsed(run, now));
  const label = isRunning(run) ? "Focus" : "Paused";
  useEffect(() => {
    const before = document.title;
    return () => {
      document.title = before;
    };
  }, []);
  useEffect(() => {
    document.title = `${clock} · ${label} · ${APP_NAME}`;
  }, [clock, label]);
}

/** The compact running timer: the step and its clock, Pause or Resume, +5m, +15m, the
 * pop-out and Stop. Clicking the step shows the full controls. */
function FocusPill({
  run,
  now,
  actions,
  onExpand,
  onPopOut,
}: {
  run: TimerRun;
  now: number;
  actions: BlockTimerActions;
  onExpand: () => void;
  onPopOut?: () => void;
}) {
  const running = isRunning(run);
  const left = remaining(run, now);
  const over = left !== null && left <= 0;
  return (
    <div className="flex h-11 items-center gap-1 pr-1.5 pl-1.5">
      <button
        type="button"
        aria-label={running ? "Pause" : "Resume"}
        title={running ? "Pause" : "Resume"}
        onClick={() => actions.toggle()}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-700 text-white outline-none transition-transform hover:bg-brand-800 focus-visible:ring-2 focus-visible:ring-(--focus-ring) active:scale-[0.98]"
      >
        {running ? (
          <Pause aria-hidden className="size-4" fill="currentColor" />
        ) : (
          <Play aria-hidden className="size-4" fill="currentColor" />
        )}
      </button>
      <button
        type="button"
        aria-expanded={false}
        onClick={onExpand}
        title="Show all timer controls"
        className="max-w-[180px] truncate rounded-full px-2 py-1 text-sm font-medium text-(--text-primary) outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
      >
        {run.stepTitle}
      </button>
      <span
        role="timer"
        aria-label={over ? "Over time" : left === null ? "Time spent" : "Time left"}
        className={`px-1 text-sm font-semibold tabular-nums ${over ? "text-brand-700" : "text-(--text-primary)"} ${running ? "" : "opacity-60"}`}
      >
        {formatClock(left ?? elapsed(run, now))}
      </span>
      <PillText label="+5m" title="Add 5 minutes" onClick={() => actions.extend(5)} />
      <PillText label="+15m" title="Add 15 minutes" onClick={() => actions.extend(15)} />
      {onPopOut && (
        <IconButton icon={PictureInPicture2} label="Pop out, always on top" onClick={onPopOut} />
      )}
      <IconButton icon={X} label="Stop the timer" onClick={() => actions.stop()} />
    </div>
  );
}

function PillText({
  label,
  title,
  onClick,
}: {
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      onClick={onClick}
      className="h-7 rounded-full px-2 text-xs font-medium text-(--text-secondary) tabular-nums outline-none hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring) active:scale-[0.98]"
    >
      {label}
    </button>
  );
}

function RunnerControls({
  run,
  now,
  block,
  actions,
  popped,
  onPopOut,
}: {
  run: TimerRun;
  now: number;
  block: BlockDayRead | undefined;
  actions: BlockTimerActions;
  popped: boolean;
  onPopOut?: () => void;
}) {
  const autoAdvance = useBlockTimer((state) => state.autoAdvance);
  const muted = useBlockTimer((state) => state.muted);
  const setAutoAdvance = useBlockTimer((state) => state.setAutoAdvance);
  const setMuted = useBlockTimer((state) => state.setMuted);
  const running = isRunning(run);
  const left = remaining(run, now);
  const spent = elapsed(run, now);
  const over = left !== null && left <= 0;
  const planned = run.plannedMs === null ? null : run.plannedMs + run.extraMs;
  const progress = planned ? Math.min(1, spent / planned) : 0;
  const focus = isFocus(run);
  const next: BlockDayItemRead | null = block && !focus ? nextRunnable(block, run.position) : null;
  const nextLength = next ? lengthLabel(next) : "";

  return (
    <div className="relative">
      <div className="absolute inset-x-0 top-0 h-0.5 bg-(--bg-hover)" aria-hidden>
        <div
          className="h-full bg-brand-700 transition-[width] duration-200"
          style={{ width: `${progress * 100}%` }}
        />
      </div>
      <div className="flex items-start gap-3 px-3 pt-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 type-meta text-(--text-tertiary)">
            <Blocks aria-hidden className="size-3.5 shrink-0 text-brand-700" />
            <span className="truncate">{run.blockTitle}</span>
            {block && block.total > 0 && (
              <span className="shrink-0 tabular-nums">
                · {block.done}/{block.total}
              </span>
            )}
          </div>
          <p className="truncate text-sm font-semibold text-(--text-primary)">
            {run.stepTitle}
            {run.durationLabel && (
              <span className="font-normal text-(--text-tertiary)"> · {run.durationLabel}</span>
            )}
          </p>
          <p className="truncate type-meta text-(--text-tertiary)">
            {over
              ? "Time's up"
              : focus
                ? run.taskId
                  ? "Done checks the task off"
                  : "Focus session"
                : next
                  ? `Next: ${next.title}${nextLength ? ` · ${nextLength}` : ""}`
                  : "Last step"}
          </p>
        </div>
        <span
          role="timer"
          aria-label={over ? "Over time" : left === null ? "Time spent" : "Time left"}
          className={`shrink-0 text-2xl leading-8 font-semibold tabular-nums ${over ? "text-brand-700" : "text-(--text-primary)"} ${running ? "" : "opacity-60"}`}
        >
          {formatClock(left ?? spent)}
        </span>
      </div>
      <div className="flex items-center gap-1 px-2 pt-2 pb-2">
        <button
          type="button"
          aria-label={running ? "Pause" : "Resume"}
          title={running ? "Pause" : "Resume"}
          onClick={() => actions.toggle()}
          className="grid size-8 place-items-center rounded-full bg-brand-700 text-white outline-none hover:bg-brand-800 focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
        >
          {running ? (
            <Pause aria-hidden className="size-4" fill="currentColor" />
          ) : (
            <Play aria-hidden className="size-4" fill="currentColor" />
          )}
        </button>
        <TextButton icon={Check} label="Done" onClick={() => actions.advance(true)} />
        <TextButton icon={Plus} label="5m" title="Add 5 minutes" onClick={() => actions.extend()} />
        {!focus && <IconButton icon={SkipForward} label="Skip" onClick={() => actions.advance()} />}
        <div className="flex-1" />
        {!focus && (
          <IconButton
            icon={FastForward}
            label="Auto-advance"
            pressed={autoAdvance}
            onClick={() => setAutoAdvance(!autoAdvance)}
          />
        )}
        <IconButton
          icon={muted ? VolumeX : Volume2}
          label={muted ? "Unmute" : "Mute"}
          onClick={() => setMuted(!muted)}
        />
        {!popped && onPopOut && (
          <IconButton icon={PictureInPicture2} label="Pop out, always on top" onClick={onPopOut} />
        )}
        <IconButton icon={X} label="Stop the timer" onClick={() => actions.stop()} />
      </div>
    </div>
  );
}

const ICON_BUTTON =
  "grid size-8 place-items-center rounded-(--radius-6) text-(--text-secondary) outline-none hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring) aria-pressed:bg-(--bg-pressed) aria-pressed:text-brand-700";

function IconButton({
  icon: Icon,
  label,
  pressed,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={ICON_BUTTON}
    >
      <Icon aria-hidden className="size-4" />
    </button>
  );
}

function TextButton({
  icon: Icon,
  label,
  title,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1 rounded-(--radius-6) border border-(--border-default) px-2 text-xs font-medium text-(--text-secondary) outline-none hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
    >
      <Icon aria-hidden className="size-3.5" />
      {label}
    </button>
  );
}
