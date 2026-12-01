import { Alert, Button, Input, Label, Modal, TextField, Tooltip } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Folder, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  createMetricMutation,
  createMetricTargetMutation,
} from "../../../client/@tanstack/react-query.gen";
import type { LifeAreaRead, MetricCreate } from "../../../client/types.gen";
import { submitOnModEnter } from "../../../components/forms";
import { IconButton } from "../../../components/IconButton";
import { errorMessage } from "../../../errors";
import { useDiscardGuard } from "../../confirming/useDiscardGuard";
import { parseValue } from "../../metrics/format";
import {
  CombineFields,
  displayBody,
  FIELD,
  FIELD_LABEL,
  formProblem,
  LogTodayField,
  MeasureFields,
  SourceFields,
  sourceBody,
  TargetFields,
  targetBody,
  useMetricForm,
  ValueInput,
} from "../../metrics/MetricForm";
import { areaDataAttribute } from "../palette";

// Kept for the screens that import them from here.
export { Choice, FIELD, FIELD_LABEL, presetFor, unitFor } from "../../metrics/MetricForm";

/**
 * Create a metric owned by this area or project: typed entries measured by a preset, or
 * values derived from a routine, a block, tasks done or events, with an optional current
 * value and target (design/STYLE_GUIDE.md, "New metric pop-up").
 */
export function NewMetricModal({
  lifeArea,
  project,
  stepId: fedBy,
  onClose,
}: {
  /** None only for a standalone project's metric. */
  lifeArea: LifeAreaRead | null;
  /** Opened on a project page: the project owns the metric. */
  project?: { id: string; title: string };
  /** Opened from a routine step's "Feeds metric": counts that step's days. */
  stepId?: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useMetricForm(
    undefined,
    undefined,
    fedBy ? { source: "routine_step", stepId: fedBy } : undefined,
  );
  const { form: f, set, shown, format } = form;
  const [current, setCurrent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const snapshot = JSON.stringify([f, current]);
  const initialSnapshot = useRef(snapshot);
  const guard = useDiscardGuard(snapshot !== initialSnapshot.current, onClose);
  const createMetric = useMutation(createMetricMutation());
  const createTarget = useMutation(createMetricTargetMutation());
  const busy = createMetric.isPending || createTarget.isPending;

  const isManual = f.source === "manual";
  const currentValue = parseValue(current, format);
  const missing =
    isManual && current.trim() && currentValue === null
      ? "Enter the current value as a number"
      : formProblem(form, { deadlineChanged: true });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (missing || busy) return;
    setError(null);
    // A project's metric takes the project's life area.
    const owner = project ? { project_id: project.id } : { life_area_id: lifeArea?.id };
    const body: MetricCreate = {
      title: f.title.trim(),
      aggregation: f.aggregation,
      direction: f.direction,
      ...sourceBody(f),
      ...(isManual && displayBody(form)),
      ...(isManual && currentValue !== null && { current_value: currentValue }),
      ...(isManual && { show_in_log_today: f.showInLog }),
      ...owner,
    };
    try {
      const metric = await createMetric.mutateAsync({ body });
      const target = targetBody(form);
      if (target) await createTarget.mutateAsync({ path: { metric_id: metric.id }, body: target });
      await queryClient.invalidateQueries();
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  return (
    <>
      <Modal.Backdrop {...guard.backdropProps}>
        {/* Long content scrolls in the body, so the footer stays on screen. */}
        <Modal.Container scroll="inside">
          <Modal.Dialog className="w-[520px] max-w-[calc(100vw-32px)] gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay)">
            <Modal.Header className="flex h-[52px] flex-row items-center justify-between border-b border-(--border-default) py-0 pr-3 pl-5">
              <Modal.Heading className="type-panel-title text-(--text-primary)">
                New metric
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

                <div className="flex gap-3">
                  <div className="flex w-[200px] flex-col gap-1.5">
                    <span className={FIELD_LABEL}>Owner</span>
                    <span className={`${FIELD} flex items-center`}>
                      <span
                        data-area={areaDataAttribute(lifeArea?.color ?? null)}
                        className="flex h-5 items-center gap-1 rounded-full bg-(--area-tint-active) px-2 type-tag font-medium text-(--area-text)"
                      >
                        {project ? (
                          <Folder
                            aria-hidden
                            className="size-3 text-(--area-solid)"
                            strokeWidth={2}
                          />
                        ) : (
                          <span aria-hidden className="size-1.5 rounded-full bg-(--area-solid)" />
                        )}
                        {project?.title ?? lifeArea?.title}
                      </span>
                    </span>
                  </div>
                  <div className="flex-1">
                    <SourceFields form={form} />
                  </div>
                </div>

                {isManual && <MeasureFields form={form} />}
                <CombineFields form={form} />
                {isManual && (
                  <div className="flex items-end justify-between gap-3">
                    <div className="flex w-[200px] flex-col gap-1.5">
                      <span aria-hidden className={FIELD_LABEL}>
                        Current value
                      </span>
                      <ValueInput
                        label="Current value"
                        metric={shown}
                        value={current}
                        onChange={setCurrent}
                      />
                    </div>
                    <LogTodayField form={form} />
                  </div>
                )}

                <TargetFields form={form} />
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
                  {/* The wrapper only catches hover on the disabled button; screen readers
                    get the reason from aria-describedby. */}
                  <Tooltip.Trigger role="presentation" tabIndex={-1}>
                    <Button
                      type="submit"
                      isPending={busy}
                      isDisabled={missing !== null}
                      aria-describedby={missing ? "new-metric-missing" : undefined}
                    >
                      Create metric
                    </Button>
                  </Tooltip.Trigger>
                  <Tooltip.Content>{missing}</Tooltip.Content>
                </Tooltip>
                {missing && (
                  <span id="new-metric-missing" className="sr-only">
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
