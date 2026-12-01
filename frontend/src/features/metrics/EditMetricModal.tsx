import { Alert, Button, Input, Label, Modal, TextField, Tooltip } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pause, Play, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  createMetricTargetMutation,
  deleteMetricTargetMutation,
  pauseMetricTargetMutation,
  replaceMetricTargetMutation,
  resumeMetricTargetMutation,
  updateMetricMutation,
} from "../../client/@tanstack/react-query.gen";
import type { MetricRead, MetricUpdate } from "../../client/types.gen";
import { submitOnModEnter } from "../../components/forms";
import { IconButton } from "../../components/IconButton";
import { errorMessage } from "../../errors";
import { useDiscardGuard } from "../confirming/useDiscardGuard";
import { shortDate } from "../life-areas/overview/format";
import { unitFactor } from "./format";
import {
  CombineFields,
  displayBody,
  FIELD_LABEL,
  formProblem,
  LogTodayField,
  MeasureFields,
  type MetricFormState,
  SourceFields,
  sourceBody,
  TargetFields,
  Toggle,
  targetBody,
  targetChanges,
  useMetricForm,
} from "./MetricForm";
import { currentTarget } from "./targets";

export { currentTarget };

/** The target's fields as typed, to tell whether they were edited. */
function targetFields(form: MetricFormState): string {
  const { kind, value, isRange, max, startValue, period, startDate, endDate } = form;
  return JSON.stringify([kind, value, isRange, max, startValue, period, startDate, endDate]);
}

/**
 * Edit an existing metric: name, source, format and unit (converting stored values when
 * the units allow), aggregation, direction, Log today and the target, which can also be
 * paused and resumed here.
 */
export function EditMetricModal({ metric, onClose }: { metric: MetricRead; onClose: () => void }) {
  const queryClient = useQueryClient();
  const existing = currentTarget(metric);
  const form = useMetricForm(metric, existing);
  const { form: f, set } = form;
  const [convert, setConvert] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const snapshot = JSON.stringify([f, convert]);
  const initialSnapshot = useRef(snapshot);
  const initialTarget = useRef(targetFields(f));
  const guard = useDiscardGuard(snapshot !== initialSnapshot.current, onClose);

  const updateMetric = useMutation(updateMetricMutation());
  const createTarget = useMutation(createMetricTargetMutation());
  const replaceTarget = useMutation(replaceMetricTargetMutation());
  const deleteTarget = useMutation(deleteMetricTargetMutation());
  const pauseTarget = useMutation(pauseMetricTargetMutation());
  const resumeTarget = useMutation(resumeMetricTargetMutation());
  const busy =
    updateMetric.isPending ||
    createTarget.isPending ||
    replaceTarget.isPending ||
    deleteTarget.isPending ||
    pauseTarget.isPending ||
    resumeTarget.isPending;

  const isManual = f.source === "manual";
  const keepingSameTargetKind = existing !== undefined && existing.kind === f.kind;
  const deadlineChanged = !keepingSameTargetKind || f.endDate !== (existing?.end_date ?? "");
  const missing = formProblem(form, { deadlineChanged });
  const newUnit = isManual ? form.shown.unit : null;
  const canConvert =
    metric.source === "manual" && isManual && unitFactor(metric.unit, newUnit) !== null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (missing || busy) return;
    setError(null);
    const body: MetricUpdate = {
      title: f.title.trim(),
      aggregation: f.aggregation,
      direction: f.direction,
      ...(f.source !== metric.source || !isManual ? sourceBody(f) : {}),
      ...(isManual && displayBody(form)),
      ...(isManual && { show_in_log_today: f.showInLog }),
      ...(canConvert && convert && { convert_values: true }),
    };
    try {
      await updateMetric.mutateAsync({ path: { metric_id: metric.id }, body });
      const target = targetBody(form);
      if (existing && f.kind === "none") {
        await deleteTarget.mutateAsync({ path: { target_id: existing.id } });
      } else if (target && (!existing || !keepingSameTargetKind)) {
        if (existing) await deleteTarget.mutateAsync({ path: { target_id: existing.id } });
        await createTarget.mutateAsync({ path: { metric_id: metric.id }, body: target });
      } else if (existing && target) {
        // Converting already moved the target: an untouched one keeps its converted values.
        const untouched = targetFields(f) === initialTarget.current;
        const changes = canConvert && convert && untouched ? null : targetChanges(form, existing);
        if (changes) {
          await replaceTarget.mutateAsync({ path: { target_id: existing.id }, body: changes });
        }
      }
      await queryClient.invalidateQueries();
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  const togglePause = async () => {
    if (!existing) return;
    setError(null);
    try {
      if (existing.paused_on) {
        await resumeTarget.mutateAsync({ path: { target_id: existing.id } });
      } else {
        await pauseTarget.mutateAsync({ path: { target_id: existing.id } });
      }
      await queryClient.invalidateQueries();
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  return (
    <>
      <Modal.Backdrop {...guard.backdropProps}>
        <Modal.Container scroll="inside">
          <Modal.Dialog className="w-[520px] max-w-[calc(100vw-32px)] gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay)">
            <Modal.Header className="flex h-[52px] flex-row items-center justify-between border-b border-(--border-default) py-0 pr-3 pl-5">
              <Modal.Heading className="type-panel-title text-(--text-primary)">
                Edit metric
              </Modal.Heading>
              <IconButton label="Close" size="md" onPress={onClose}>
                <X />
              </IconButton>
            </Modal.Header>
            <form
              onKeyDown={submitOnModEnter}
              noValidate
              onSubmit={submit}
              className="flex min-h-0 flex-col"
            >
              <Modal.Body className="m-0 flex flex-col gap-4 px-5 py-4">
                <TextField
                  autoFocus
                  value={f.title}
                  onChange={(title) => set({ title })}
                  className="gap-1.5"
                >
                  <Label className={FIELD_LABEL}>Name</Label>
                  <Input className="h-8 type-body" />
                </TextField>

                <SourceFields form={form} />
                {f.source !== metric.source && metric.source === "manual" && (
                  <p className="type-meta text-(--text-tertiary)">
                    Typed entries are kept, and come back if you switch to manual entries again.
                  </p>
                )}
                {isManual && <MeasureFields form={form} />}
                {canConvert && (
                  <Toggle
                    label={`Convert entries and targets from ${metric.unit} to ${newUnit}`}
                    isSelected={convert}
                    onChange={setConvert}
                  />
                )}
                <CombineFields form={form} />
                <LogTodayField form={form} />

                <TargetFields form={form} showStart={!keepingSameTargetKind} />
                {existing && keepingSameTargetKind && (
                  <div className="-mt-2 flex items-center gap-2 type-meta text-(--text-tertiary)">
                    {existing.paused_on && (
                      <span>Paused since {shortDate(existing.paused_on)}</span>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      isDisabled={busy}
                      onPress={togglePause}
                      className="h-7 gap-1 px-2 text-(--text-secondary)"
                    >
                      {existing.paused_on ? (
                        <Play aria-hidden className="size-3.5" />
                      ) : (
                        <Pause aria-hidden className="size-3.5" />
                      )}
                      {existing.paused_on ? "Resume target" : "Pause target"}
                    </Button>
                  </div>
                )}
                {error && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{error}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}
              </Modal.Body>
              <Modal.Footer className="m-0 flex justify-end gap-2 border-t border-(--border-default) px-5 py-3">
                <Button
                  variant="secondary"
                  onPress={onClose}
                  className="border border-(--button-secondary-border) bg-(--bg-surface) text-(--button-secondary-text)"
                >
                  Cancel
                </Button>
                <Tooltip delay={0} isDisabled={!missing}>
                  <Tooltip.Trigger role="presentation" tabIndex={-1}>
                    <Button
                      type="submit"
                      isPending={busy}
                      isDisabled={missing !== null}
                      aria-describedby={missing ? "edit-metric-missing" : undefined}
                    >
                      Save changes
                    </Button>
                  </Tooltip.Trigger>
                  <Tooltip.Content>{missing}</Tooltip.Content>
                </Tooltip>
                {missing && (
                  <span id="edit-metric-missing" className="sr-only">
                    {missing}
                  </span>
                )}
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      {guard.dialog}
    </>
  );
}
