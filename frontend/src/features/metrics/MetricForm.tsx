import { Button, Dropdown, Header, Input, Label, Switch, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarClock,
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  type LucideIcon,
  PenLine,
  Repeat,
  Timer,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import {
  listBlockTemplatesOptions,
  listRoutinesOptions,
} from "../../client/@tanstack/react-query.gen";
import type {
  MetricCreate,
  MetricRead,
  TargetCreate,
  TargetRead,
  TargetReplace,
} from "../../client/types.gen";
import { periodRange, today } from "../../period";
import { DatePickerField } from "../pickers/DatePicker";
import {
  currencySymbol,
  type Formatted,
  formatForInput,
  formatValue,
  inputAffixes,
  inputPlaceholder,
  parseValue,
} from "./format";
import { CURRENCIES, currencyName, otherCurrencies, PRESETS, type Preset } from "./presets";

/**
 * The fields New metric and Edit metric share: where values come from, how they're
 * measured and combined, and the target (docs/DOMAIN.md section 7).
 */

export type Source = MetricRead["source"];
export type Aggregation = MetricRead["aggregation"];
export type Period = NonNullable<TargetRead["period"]>;
export type TargetChoice = "none" | "per_period" | "reach_by";

export const SOURCES: { id: Source; label: string; icon: LucideIcon }[] = [
  { id: "manual", label: "Manual entries", icon: PenLine },
  { id: "routine_step", label: "Routine step", icon: Circle },
  { id: "routine", label: "Whole routine", icon: Repeat },
  { id: "block_time", label: "Time in blocks", icon: Timer },
  { id: "task_count", label: "Tasks done", icon: CircleCheck },
  { id: "event_time", label: "Time in events", icon: CalendarClock },
];

/** What each period shows, by source: the aggregations it allows and their names. */
export function aggregationOptions(source: Source): [Aggregation, string][] {
  switch (source) {
    case "manual":
      return [
        ["sum", "Total"],
        ["average", "Average"],
        ["latest", "Latest"],
        ["count", "Count"],
      ];
    case "routine_step":
    case "routine":
      return [
        ["sum", "Days done"],
        ["average", "Completion rate"],
      ];
    case "task_count":
      return [
        ["sum", "Total"],
        ["average", "Per day"],
        ["count", "Days with any"],
      ];
    default:
      return [
        ["sum", "Total"],
        ["average", "Per day"],
        ["count", "Days with time"],
      ];
  }
}

export const PERIODS: Period[] = ["day", "week", "month", "quarter", "year"];

export type MetricFormState = {
  title: string;
  source: Source;
  preset: Preset;
  unit: string;
  stepId: string | null;
  routineId: string | null;
  /** null: every block. */
  blockId: string | null;
  aggregation: Aggregation;
  direction: "higher" | "lower";
  showInLog: boolean;
  kind: TargetChoice;
  value: string;
  isRange: boolean;
  max: string;
  startValue: string;
  period: Period;
  startDate: string;
  endDate: string;
};

export function initialForm(metric?: MetricRead, target?: TargetRead): MetricFormState {
  const preset = metric ? presetFor(metric) : PRESETS[0];
  const format = metric?.format ?? "number";
  const asInput = (value: number | null | undefined) =>
    value === null || value === undefined ? "" : formatForInput(value, format);
  return {
    title: metric?.title ?? "",
    source: metric?.source ?? "manual",
    preset,
    unit: metric?.unit ?? preset.unit ?? "",
    stepId: metric?.routine_step_id ?? null,
    routineId: metric?.routine_id ?? null,
    blockId: metric?.block_template_id ?? null,
    aggregation: metric?.aggregation ?? "sum",
    direction: metric?.direction ?? "higher",
    showInLog: metric?.show_in_log_today ?? false,
    kind: target?.kind ?? "none",
    value: asInput(target?.target_value),
    isRange: target?.target_max !== null && target?.target_max !== undefined,
    max: asInput(target?.target_max),
    startValue: asInput(target?.start_value),
    period: target?.period ?? "month",
    startDate: target?.start_date ?? periodRange("month", today()).start,
    endDate: target?.end_date ?? "",
  };
}

/** The form's state, its setter, and what follows from it. */
export function useMetricForm(
  metric?: MetricRead,
  target?: TargetRead,
  overrides?: Partial<MetricFormState>,
) {
  const [form, setForm] = useState<MetricFormState>(() => ({
    ...initialForm(metric, target),
    ...overrides,
  }));
  const set = (changes: Partial<MetricFormState>) => setForm((old) => ({ ...old, ...changes }));
  const shown = shownAs(form);
  const format = shown.format ?? "number";
  const targetValue = parseValue(form.value, format);
  const targetMax = form.isRange ? parseValue(form.max, format) : null;
  const startValue = form.startValue.trim() ? parseValue(form.startValue, format) : null;
  return { form, set, shown, format, targetValue, targetMax, startValue };
}

export type MetricForm = ReturnType<typeof useMetricForm>;

/** How values will show: from the preset for manual entries, from the source otherwise. */
export function shownAs(form: MetricFormState): Formatted {
  if (form.source === "manual") {
    if (form.aggregation === "count") {
      return { format: "number", unit: unitFor(form.preset, form.unit) ?? "times" };
    }
    return { format: form.preset.format, unit: unitFor(form.preset, form.unit) };
  }
  if (form.aggregation === "count") return { format: "number", unit: "days" };
  switch (form.source) {
    case "routine_step":
    case "routine":
      return form.aggregation === "average"
        ? { format: "percent", unit: null }
        : { format: "number", unit: "days" };
    case "task_count":
      return { format: "number", unit: "tasks" };
    default:
      return { format: "duration", unit: null };
  }
}

/** Why the form can't be saved yet, or null. `fromToday` checks a new deadline. */
export function formProblem(
  form: MetricForm,
  options: { deadlineChanged: boolean },
): string | null {
  const { form: f, targetValue, targetMax, startValue } = form;
  if (!f.title.trim()) return "Enter a name";
  if (f.source === "routine_step" && f.stepId === null) return "Choose a routine step";
  if (f.source === "routine" && f.routineId === null) return "Choose a routine";
  if (f.kind === "none") return null;
  if (targetValue === null) return "Enter a target";
  if (f.isRange && targetMax === null) return "Enter the top of the range";
  if (f.isRange && targetMax !== null && targetMax < targetValue) {
    return "The range's top can't be below its bottom";
  }
  if (f.kind === "reach_by") {
    if (f.startValue.trim() && startValue === null) return "Enter the start value as a number";
    if (!f.endDate) return "Pick the date to reach it by";
    if (options.deadlineChanged && f.endDate < today()) return "Pick a date from today on";
  }
  if (f.kind === "per_period" && !f.startDate) return "Pick the start date";
  return null;
}

/** The source fields of a create or update body: the source and the reference it needs. */
export function sourceBody(
  form: MetricFormState,
): Pick<MetricCreate, "source" | "routine_step_id" | "routine_id" | "block_template_id"> {
  switch (form.source) {
    case "routine_step":
      return { source: form.source, routine_step_id: form.stepId };
    case "routine":
      return { source: form.source, routine_id: form.routineId };
    case "block_time":
      return { source: form.source, block_template_id: form.blockId };
    default:
      return { source: form.source };
  }
}

/** The manual metric's format and unit, as the API takes them. */
export function displayBody(form: MetricForm): Pick<MetricCreate, "format" | "unit"> {
  return { format: form.shown.format ?? "number", unit: form.shown.unit };
}

/** A new target from the form, or null for No target. */
export function targetBody(form: MetricForm): TargetCreate | null {
  const { form: f, targetValue, targetMax, startValue } = form;
  if (f.kind === "none" || targetValue === null) return null;
  const range = { target_max: f.isRange ? targetMax : null };
  return f.kind === "per_period"
    ? {
        kind: f.kind,
        target_value: targetValue,
        ...range,
        period: f.period,
        start_date: f.startDate,
      }
    : {
        kind: f.kind,
        target_value: targetValue,
        ...range,
        start_value: startValue,
        start_date: today(),
        end_date: f.endDate,
      };
}

/** The changes to an existing target of the same kind, or null when nothing changed. */
export function targetChanges(form: MetricForm, existing: TargetRead): TargetReplace | null {
  const next = targetBody(form);
  if (next === null) return null;
  const changes: TargetReplace = {};
  if (next.target_value !== existing.target_value) changes.target_value = next.target_value;
  if ((next.target_max ?? null) !== existing.target_max) changes.target_max = next.target_max;
  if (next.kind === "per_period" && next.period !== existing.period) changes.period = next.period;
  if (next.kind === "reach_by") {
    if (next.end_date !== existing.end_date) changes.end_date = next.end_date;
    if ((next.start_value ?? null) !== existing.start_value) {
      changes.start_value = next.start_value;
    }
  }
  return Object.keys(changes).length ? changes : null;
}

// ---------- Fields ----------

/** Where the values come from, and what that source needs (a step, routine or block). */
export function SourceFields({ form }: { form: MetricForm }) {
  const { form: f, set } = form;
  const changeSource = (source: Source) => {
    const allowed = aggregationOptions(source).map(([id]) => id);
    set({
      source,
      aggregation: allowed.includes(f.aggregation) ? f.aggregation : "sum",
      ...(source !== "manual" && { showInLog: false }),
    });
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL}>Source</span>
        <SourceMenu value={f.source} onChange={changeSource} />
      </div>
      {f.source === "routine_step" && (
        <StepPicker value={f.stepId} onChange={(stepId) => set({ stepId })} />
      )}
      {f.source === "routine" && (
        <RoutinePicker value={f.routineId} onChange={(routineId) => set({ routineId })} />
      )}
      {f.source === "block_time" && (
        <BlockPicker value={f.blockId} onChange={(blockId) => set({ blockId })} />
      )}
    </div>
  );
}

function SourceMenu({ value, onChange }: { value: Source; onChange: (source: Source) => void }) {
  const chosen = SOURCES.find((source) => source.id === value) ?? SOURCES[0];
  const Icon = chosen.icon;
  return (
    <Dropdown>
      <Button variant="secondary" aria-label={`Source: ${chosen.label}`} className={PICKER}>
        <Icon aria-hidden className="size-3.5 text-(--text-tertiary)" />
        <span className="flex-1 text-left">{chosen.label}</span>
        <ChevronDown aria-hidden className="size-3.5 text-(--text-tertiary)" />
      </Button>
      <Dropdown.Popover placement="bottom start" className="min-w-[240px]">
        <Dropdown.Menu aria-label="Source" onAction={(key) => onChange(key as Source)}>
          {SOURCES.map((source) => {
            const SourceIcon = source.icon;
            return (
              <Dropdown.Item key={source.id} id={source.id} textValue={source.label}>
                <SourceIcon aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" />
                <Label className="flex-1">{source.label}</Label>
                {source.id === value && <CheckMark />}
              </Dropdown.Item>
            );
          })}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

function StepPicker({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  const routines = useQuery(listRoutinesOptions());
  const groups = (routines.data ?? [])
    .map((routine) => ({
      routine,
      steps: routine.steps.filter((step) => step.archived_at === null),
    }))
    .filter((group) => group.steps.length > 0);
  const chosen = groups.flatMap((group) => group.steps).find((step) => step.id === value);
  return (
    <PickerMenu
      label="Routine step"
      icon={Circle}
      chosen={chosen?.title}
      placeholder="Choose a step"
      loading={routines.isPending}
      empty="No routine steps yet."
      onAction={onChange}
    >
      {groups.map(({ routine, steps }) => (
        <Fragment key={routine.id}>
          <Dropdown.Section className="border-(--border-default) not-first:mt-1 not-first:border-t not-first:pt-1">
            <Header className="px-2 pt-1 pb-0.5 text-xs font-semibold text-(--text-tertiary)">
              {routine.title}
            </Header>
            {steps.map((step) => (
              <Dropdown.Item key={step.id} id={String(step.id)} textValue={step.title}>
                <Label className="flex-1">{step.title}</Label>
                {step.id === value && <CheckMark />}
              </Dropdown.Item>
            ))}
          </Dropdown.Section>
        </Fragment>
      ))}
    </PickerMenu>
  );
}

function RoutinePicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string) => void;
}) {
  const routines = useQuery(listRoutinesOptions());
  const found = (routines.data ?? []).filter((routine) => routine.archived_at === null);
  return (
    <PickerMenu
      label="Routine"
      icon={Repeat}
      chosen={found.find((routine) => routine.id === value)?.title}
      placeholder="Choose a routine"
      loading={routines.isPending}
      empty="No routines yet."
      onAction={onChange}
    >
      {found.map((routine) => (
        <Dropdown.Item key={routine.id} id={String(routine.id)} textValue={routine.title}>
          <Label className="flex-1">{routine.title}</Label>
          {routine.id === value && <CheckMark />}
        </Dropdown.Item>
      ))}
    </PickerMenu>
  );
}

const EVERY_BLOCK = "every";

function BlockPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const blocks = useQuery(listBlockTemplatesOptions());
  const found = (blocks.data ?? []).filter((block) => block.archived_at === null);
  return (
    <PickerMenu
      label="Block"
      icon={Timer}
      chosen={value === null ? "Every block" : found.find((block) => block.id === value)?.title}
      placeholder="Choose a block"
      loading={blocks.isPending}
      empty="No blocks yet."
      onAction={(key) => onChange(key === EVERY_BLOCK ? null : key)}
    >
      <Dropdown.Item key={EVERY_BLOCK} id={EVERY_BLOCK} textValue="Every block">
        <Label className="flex-1">Every block</Label>
        {value === null && <CheckMark />}
      </Dropdown.Item>
      {found.map((block) => (
        <Dropdown.Item key={block.id} id={String(block.id)} textValue={block.title}>
          <Label className="flex-1">{block.title}</Label>
          {block.id === value && <CheckMark />}
        </Dropdown.Item>
      ))}
    </PickerMenu>
  );
}

function PickerMenu({
  label,
  icon: Icon,
  chosen,
  placeholder,
  loading,
  empty,
  onAction,
  children,
}: {
  label: string;
  icon: LucideIcon;
  chosen: string | undefined;
  placeholder: string;
  loading: boolean;
  empty: string;
  onAction: (key: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className={FIELD_LABEL}>{label}</span>
      <Dropdown>
        <Button
          variant="secondary"
          aria-label={`${label}: ${chosen ?? placeholder}`}
          className={PICKER}
        >
          <Icon aria-hidden className="size-3.5 text-(--text-tertiary)" />
          {chosen ? (
            <span className="flex-1 truncate text-left">{chosen}</span>
          ) : (
            <span className="flex-1 text-left text-(--text-disabled)">{placeholder}</span>
          )}
          <ChevronDown aria-hidden className="size-3.5 text-(--text-tertiary)" />
        </Button>
        <Dropdown.Popover placement="bottom start" className="max-h-[320px] min-w-[280px]">
          <Dropdown.Menu
            aria-label={label}
            onAction={(key) => onAction(String(key))}
            renderEmptyState={() => (
              <p className="px-2 py-1.5 type-meta text-(--text-tertiary)">
                {loading ? "Loading…" : empty}
              </p>
            )}
          >
            {children}
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </div>
  );
}

function CheckMark() {
  return <Check aria-hidden className="size-3.5 text-(--color-neutral-700)" strokeWidth={2} />;
}

/** Manual metrics: Measure as, with its unit or currency. */
export function MeasureFields({ form }: { form: MetricForm }) {
  const { form: f, set } = form;
  return (
    <div className="flex gap-3">
      <div className="flex flex-1 flex-col gap-1.5">
        <span className={FIELD_LABEL}>Measure as</span>
        <MeasureAsMenu
          value={f.preset}
          onChange={(preset) => set({ preset, unit: preset.unit ?? "" })}
        />
      </div>
      {f.preset.id === "number" && (
        <TextField value={f.unit} onChange={(unit) => set({ unit })} className="w-[150px] gap-1.5">
          <Label className={FIELD_LABEL}>Unit</Label>
          <Input maxLength={20} placeholder="pieces" className="h-8 type-body" />
        </TextField>
      )}
      {f.preset.units && (
        <label className="flex w-[150px] flex-col gap-1.5">
          <span className={FIELD_LABEL}>Unit</span>
          <select value={f.unit} onChange={(e) => set({ unit: e.target.value })} className={FIELD}>
            {f.preset.units.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      )}
      {f.preset.format === "currency" && (
        <CurrencySelect value={f.unit} onChange={(unit) => set({ unit })} />
      )}
    </div>
  );
}

/** Every ISO 4217 currency: the common ones first, then the rest by code. */
export function CurrencySelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (code: string) => void;
}) {
  const option = (code: string) => (
    <option key={code} value={code}>
      {code} · {currencySymbol(code)} · {currencyName(code)}
    </option>
  );
  return (
    <label className="flex w-[150px] flex-col gap-1.5">
      <span className={FIELD_LABEL}>Currency</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
        <optgroup label="Common">{CURRENCIES.map(option)}</optgroup>
        <optgroup label="All currencies">{otherCurrencies().map(option)}</optgroup>
      </select>
    </label>
  );
}

/** Each period shows, and Better when. */
export function CombineFields({ form }: { form: MetricForm }) {
  const { form: f, set } = form;
  return (
    <div className="flex gap-3">
      <Choice
        label="Each period shows"
        value={f.aggregation}
        onChange={(aggregation) => set({ aggregation })}
        options={aggregationOptions(f.source)}
      />
      <div className="w-[150px]">
        <Choice
          label="Better when"
          value={f.direction}
          onChange={(direction) => set({ direction })}
          options={[
            ["higher", "Higher"],
            ["lower", "Lower"],
          ]}
        />
      </div>
    </div>
  );
}

/** Opt-in for Home's Log today (manual metrics only). */
export function LogTodayField({ form }: { form: MetricForm }) {
  const { form: f, set } = form;
  if (f.source !== "manual") return null;
  return (
    <Toggle
      label="Show in Log today on Home"
      isSelected={f.showInLog}
      onChange={(showInLog) => set({ showInLog })}
    />
  );
}

/** No target, every period (optionally a range), or reach by a date (from a start value). */
export function TargetFields({
  form,
  showStart = true,
}: {
  form: MetricForm;
  /** Off while editing a running per-period target, whose start can't move. */
  showStart?: boolean;
}) {
  const { form: f, set, shown } = form;
  return (
    <div className="flex flex-col gap-3 rounded-(--radius-8) border border-(--border-default) p-3">
      <Choice
        label="Target"
        value={f.kind}
        onChange={(kind) => set({ kind })}
        options={[
          ["none", "No target"],
          ["per_period", "Every period"],
          ["reach_by", "Reach by a date"],
        ]}
      />
      {f.kind !== "none" && (
        <>
          <div className="flex flex-wrap items-center gap-2 type-body text-(--text-secondary)">
            {f.isRange && "between"}
            <span className="w-[110px]">
              <ValueInput
                label={f.isRange ? "Range from" : "Target number"}
                metric={shown}
                value={f.value}
                onChange={(value) => set({ value })}
              />
            </span>
            {f.isRange && (
              <>
                and
                <span className="w-[110px]">
                  <ValueInput
                    label="Range to"
                    metric={shown}
                    value={f.max}
                    onChange={(max) => set({ max })}
                  />
                </span>
              </>
            )}
            {f.kind === "per_period" ? (
              <>
                per
                <select
                  aria-label="Period"
                  value={f.period}
                  onChange={(e) => set({ period: e.target.value as Period })}
                  className={FIELD}
                >
                  {PERIODS.map((period) => (
                    <option key={period} value={period}>
                      {period}
                    </option>
                  ))}
                </select>
                {showStart && (
                  <>
                    starting
                    <span className="w-[150px]">
                      <DatePickerField
                        label="Starting"
                        value={f.startDate}
                        onChange={(startDate) => set({ startDate })}
                      />
                    </span>
                  </>
                )}
              </>
            ) : (
              <>
                by
                <span className="w-[150px]">
                  <DatePickerField
                    label="Reach by"
                    value={f.endDate}
                    onChange={(endDate) => set({ endDate })}
                  />
                </span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Toggle
              label="A range"
              isSelected={f.isRange}
              onChange={(isRange) => set({ isRange })}
            />
            {f.kind === "reach_by" && (
              <span className="flex items-center gap-2 type-meta text-(--text-secondary)">
                starting from
                <span className="w-[110px]">
                  <ValueInput
                    label="Start value"
                    metric={shown}
                    value={f.startValue}
                    onChange={(startValue) => set({ startValue })}
                  />
                </span>
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------- Shared bits ----------

/** A small labelled switch. */
export function Toggle({
  label,
  isSelected,
  onChange,
}: {
  label: string;
  isSelected: boolean;
  onChange: (selected: boolean) => void;
}) {
  return (
    <Switch size="sm" isSelected={isSelected} onChange={onChange} className="self-start">
      <Switch.Content className="flex-row items-center gap-2.5">
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <Label className="type-meta text-(--text-secondary)">{label}</Label>
      </Switch.Content>
    </Switch>
  );
}

/** The unit a preset saves: the typed or chosen one where the preset allows a choice. */
export function unitFor(preset: Preset, unit: string): string | null {
  if (preset.format === "percent" || preset.format === "duration") return null;
  if (preset.id === "number") return unit.trim() || null;
  return unit || preset.unit;
}

/** Matches an existing metric's format and unit back to its Measure as preset. */
export function presetFor(metric: Formatted): Preset {
  if (metric.format === "currency") return PRESETS.find((p) => p.id === "money") ?? PRESETS[0];
  if (metric.format === "percent") return PRESETS.find((p) => p.id === "percent") ?? PRESETS[0];
  if (metric.format === "duration") return PRESETS.find((p) => p.id === "time") ?? PRESETS[0];
  const metricUnit = metric.unit;
  if (metricUnit) {
    const matched = PRESETS.find(
      (p) => p.format === "number" && (p.unit === metricUnit || p.units?.includes(metricUnit)),
    );
    if (matched) return matched;
  }
  return PRESETS[0];
}

export const FIELD_LABEL = "text-xs leading-4 font-semibold text-(--text-primary)";
export const FIELD =
  "h-8 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2.5 type-body text-(--text-primary) outline-none focus-visible:border-brand-600 focus-visible:ring-2 focus-visible:ring-brand-200";
export const PICKER =
  "h-8 w-full justify-start gap-2 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2.5 type-body font-normal text-(--text-primary)";

/** The "Measure as" picker: each preset's icon, name and a sample value. */
export function MeasureAsMenu({
  value,
  onChange,
}: {
  value: Preset;
  onChange: (preset: Preset) => void;
}) {
  const Icon = value.icon;
  return (
    <Dropdown>
      <Button variant="secondary" aria-label={`Measure as: ${value.label}`} className={PICKER}>
        <Icon aria-hidden className="size-3.5 text-(--text-tertiary)" />
        <span className="flex-1 text-left">{value.label}</span>
        <ChevronDown aria-hidden className="size-3.5 text-(--text-tertiary)" />
      </Button>
      <Dropdown.Popover placement="bottom start" className="max-h-[360px] min-w-[240px]">
        <Dropdown.Menu
          aria-label="Measure as"
          onAction={(key) => {
            const next = PRESETS.find((preset) => preset.id === key);
            if (next) onChange(next);
          }}
        >
          {PRESETS.map((preset) => {
            const PresetIcon = preset.icon;
            return (
              <Dropdown.Item key={preset.id} id={preset.id} textValue={preset.label}>
                <PresetIcon aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" />
                <Label className={preset.id === value.id ? "font-medium" : undefined}>
                  {preset.label}
                </Label>
                <span className="ml-auto pl-4 type-meta text-(--text-tertiary) tabular-nums">
                  {formatValue(preset.sample, preset)}
                </span>
              </Dropdown.Item>
            );
          })}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** A number input showing the currency symbol before it, or the unit after it. */
export function ValueInput({
  label,
  metric,
  value,
  onChange,
}: {
  label: string;
  metric: Formatted;
  value: string;
  onChange: (value: string) => void;
}) {
  const { prefix, suffix } = inputAffixes(metric);
  const format = metric.format ?? "number";
  return (
    <span
      className={`${FIELD} flex items-center gap-1 has-[:focus-visible]:border-brand-600 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-200`}
    >
      {prefix && <span className="text-(--text-tertiary)">{prefix}</span>}
      <input
        aria-label={label}
        inputMode={format === "duration" ? "text" : "decimal"}
        placeholder={inputPlaceholder(format)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 bg-transparent tabular-nums outline-none"
      />
      {suffix && <span className="shrink-0 text-(--text-tertiary)">{suffix}</span>}
    </span>
  );
}

/** A segmented single choice, as a radio group. */
export function Choice<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: [T, string][];
}): ReactNode {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-1 flex-col gap-1.5">
      <span className={FIELD_LABEL}>{label}</span>
      <span className="flex h-7 rounded-(--radius-6) bg-(--switch-container-bg) p-0.5">
        {options.map(([key, text]) => (
          <label
            key={key}
            className={`flex flex-1 cursor-pointer items-center justify-center rounded-(--radius-4) px-3 text-xs font-medium whitespace-nowrap has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-(--focus-ring) ${
              value === key
                ? "bg-(--switch-active-bg) text-(--switch-active-text) shadow-(--effect-raised)"
                : "text-(--text-secondary)"
            }`}
          >
            <input
              type="radio"
              className="sr-only"
              name={label}
              checked={value === key}
              onChange={() => onChange(key)}
            />
            {text}
          </label>
        ))}
      </span>
    </div>
  );
}
