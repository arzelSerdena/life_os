import { Modal } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pause, Play, SkipForward, X } from "lucide-react";
import { useState } from "react";
import {
  getTaskTemplateOptions,
  pauseTaskTemplateMutation,
  resumeTaskTemplateMutation,
  skipNextOccurrenceMutation,
} from "../../client/@tanstack/react-query.gen";
import { IconButton } from "../../components/IconButton";
import { today as localToday } from "../../period";
import { useChangeToast } from "../../stores/changeToastStore";
import type { PanelAction } from "../detail-panel/PanelParts";
import { shortDate } from "../life-areas/overview/format";
import { DatePanel } from "../pickers/DatePicker";
import { addDays, nextMonday, relativeName } from "../pickers/dates";
import type { ItemActions } from "./entityActions";

/** Pause until's quick choices: the day the series starts again. */
export function pauseChoices(now: string): { id: string; label: string; date: string }[] {
  const month = new Date(`${now}T00:00:00Z`);
  month.setUTCMonth(month.getUTCMonth() + 1);
  return [
    { id: "tomorrow", label: "Tomorrow", date: addDays(now, 1) },
    { id: "next-monday", label: "Next Monday", date: nextMonday(now) },
    { id: "two-weeks", label: "In 2 weeks", date: addDays(now, 14) },
    { id: "month", label: "In a month", date: month.toISOString().slice(0, 10) },
  ];
}

/**
 * A recurring task's own actions, on its occurrences' menus and its own: Skip next (cancels
 * the next occurrence, with Undo), and Pause until ▸ (it resumes by itself on that day) or
 * Resume while paused. `templateId` is null for a one-off task, which gets none.
 */
export function useRecurringActions(templateId: string | null | undefined): ItemActions {
  const showToast = useChangeToast((state) => state.show);
  const template = useQuery({
    ...getTaskTemplateOptions({ path: { template_id: templateId ?? "" } }),
    enabled: !!templateId,
  }).data;
  const skip = useMutation({
    ...skipNextOccurrenceMutation(),
    onSuccess: (change) =>
      showToast(
        `Skipped “${change.task.title}” · ${relativeName(
          change.task.occurrence_date ?? localToday(),
          localToday(),
        )}`,
        change.batch_id,
      ),
  });
  const pause = useMutation({
    ...pauseTaskTemplateMutation(),
    onSuccess: (paused) =>
      showToast(
        paused.paused_until
          ? `Paused “${paused.title}” until ${shortDate(paused.paused_until)}`
          : `Paused “${paused.title}”`,
        null,
      ),
  });
  const resume = useMutation({
    ...resumeTaskTemplateMutation(),
    onSuccess: (resumed) => showToast(`Resumed “${resumed.title}”`, null),
  });
  const [isPicking, setIsPicking] = useState(false);
  if (!templateId || !template?.rrule || template.archived_at) {
    return { actions: [], dialogs: null, error: null };
  }

  const path = { template_id: templateId };
  const now = localToday();
  const pauseUntil = (until: string) => pause.mutate({ path, body: { until } });
  const isPaused = template.paused_at !== null;
  const actions: PanelAction[] = [
    {
      id: "skip-next",
      label: "Skip next",
      icon: SkipForward,
      onAction: () => skip.mutate({ path }),
      isDisabled: isPaused,
      hint: isPaused ? "Resume it first" : undefined,
    },
    isPaused
      ? {
          id: "resume",
          label: template.paused_until
            ? `Resume (paused until ${shortDate(template.paused_until)})`
            : "Resume",
          icon: Play,
          onAction: () => resume.mutate({ path }),
        }
      : {
          id: "pause-until",
          label: "Pause until",
          icon: Pause,
          onAction: () => {},
          submenu: [
            ...pauseChoices(now).map((choice) => ({
              id: `pause-${choice.id}`,
              label: choice.label,
              onAction: () => pauseUntil(choice.date),
            })),
            { id: "pause-pick", label: "Pick a date…", onAction: () => setIsPicking(true) },
          ],
        },
  ];

  const dialogs = isPicking && (
    <PauseUntilDialog
      title={template.title}
      today={now}
      onCancel={() => setIsPicking(false)}
      onPick={(until) => {
        setIsPicking(false);
        pauseUntil(until);
      }}
    />
  );
  return { actions, dialogs, error: skip.error ?? pause.error ?? resume.error };
}

/** Pause until a chosen day (after today): the date picker in a small dialog. */
function PauseUntilDialog({
  title,
  today,
  onCancel,
  onPick,
}: {
  title: string;
  today: string;
  onCancel: () => void;
  onPick: (until: string) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => !open && onCancel()}
      className="z-50 bg-[rgb(17_24_39/0.32)]"
    >
      <Modal.Container>
        <Modal.Dialog className="w-[300px] max-w-[calc(100vw-32px)] gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay)">
          <Modal.Header className="flex h-[52px] flex-row items-center justify-between border-b border-(--border-default) py-0 pr-3 pl-5">
            <Modal.Heading className="truncate type-panel-title text-(--text-primary)">
              Pause until
            </Modal.Heading>
            <IconButton label="Close" size="md" onPress={onCancel}>
              <X />
            </IconButton>
          </Modal.Header>
          <Modal.Body className="m-0 flex flex-col gap-2 px-3 py-3">
            <p className="truncate px-1 type-meta text-(--text-tertiary)">
              “{title}” starts again on this day.
            </p>
            <DatePanel
              value={null}
              today={today}
              onPick={(day) => {
                if (!day || day <= today) setProblem("Pick a day after today.");
                else onPick(day);
              }}
            />
            {problem && <p className="px-1 type-meta text-(--text-danger)">{problem}</p>}
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
