import { Button, Popover } from "@heroui/react";
import { Clock3, Timer } from "lucide-react";
import { useState } from "react";
import type { DurationPresetRead } from "../../client/types.gen";
import { chipClass, PickerRow, PickerSeparator, PopoverChip } from "../pickers/chips";
import { useTimeFormat } from "../tasks/format";
import { formatMinutes, formatTimeRange } from "./blocks";

export type Length = { duration_preset_id: string | null; duration_minutes: number | null };

/**
 * The length chip: pick a named duration, type minutes, or go back to the default (the
 * step's own length, or none for a slot). `inherited` is what the chip says with neither set.
 */
export function DurationChip({
  label,
  value,
  presets,
  inherited,
  defaultLabel = "No length",
  onChange,
}: {
  label: string;
  value: Length;
  presets: readonly DurationPresetRead[];
  /** What the item gets with nothing set here, such as the step's "Recall · 5m". */
  inherited?: string;
  /** The row that clears the length: "Step's own length" or "No length". */
  defaultLabel?: string;
  onChange: (next: Length) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [custom, setCustom] = useState(
    value.duration_minutes ? String(value.duration_minutes) : "",
  );
  const preset = presets.find((p) => p.id === value.duration_preset_id);
  const text = preset
    ? `${preset.name} · ${formatMinutes(preset.minutes)}`
    : value.duration_minutes
      ? formatMinutes(value.duration_minutes)
      : inherited || "Length";
  const isSet = preset !== undefined || value.duration_minutes !== null || Boolean(inherited);
  const pick = (next: Length) => {
    setIsOpen(false);
    onChange(next);
  };
  const minutes = Number(custom);
  const customValid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;

  return (
    <PopoverChip
      icon={Timer}
      tone={isSet ? "default" : "ghost"}
      label={label}
      width={260}
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (open) setCustom(value.duration_minutes ? String(value.duration_minutes) : "");
        setIsOpen(open);
      }}
      chip={<span className="truncate">{text}</span>}
    >
      {presets.map((option) => (
        <PickerRow
          key={option.id}
          selected={option.id === value.duration_preset_id}
          note={formatMinutes(option.minutes)}
          onPress={() => pick({ duration_preset_id: option.id, duration_minutes: null })}
        >
          {option.name}
        </PickerRow>
      ))}
      {presets.length > 0 && <PickerSeparator />}
      <form
        className="flex items-center gap-2 px-2 py-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (customValid) pick({ duration_preset_id: null, duration_minutes: minutes });
        }}
      >
        <input
          type="number"
          min={1}
          max={1440}
          aria-label="Minutes"
          placeholder="Minutes"
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          className="h-7 min-w-0 flex-1 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 type-body text-(--text-primary) outline-none focus-visible:border-(--color-brand-600)"
        />
        <Button type="submit" size="sm" isDisabled={!customValid}>
          Set
        </Button>
      </form>
      <PickerSeparator />
      <PickerRow
        selected={value.duration_preset_id === null && value.duration_minutes === null}
        note={inherited}
        onPress={() => pick({ duration_preset_id: null, duration_minutes: null })}
      >
        {defaultLabel}
      </PickerRow>
    </PopoverChip>
  );
}

/**
 * When a scheduled block starts. Only the start is picked; its end follows from the block's
 * length (`endTime`), so it is shown but never typed.
 */
export function StartTimeChip({
  value,
  endTime,
  onChange,
}: {
  value: string | null;
  endTime: string | null;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  // Typed here and saved once, when the picker closes.
  const [draft, setDraft] = useState(value);
  const timeFormat = useTimeFormat();
  const text = formatTimeRange(value, endTime, timeFormat) || "Start time";
  return (
    <Popover
      isOpen={open}
      onOpenChange={(isOpen) => {
        if (isOpen) setDraft(value);
        else if (draft !== value) onChange(draft);
        setOpen(isOpen);
      }}
    >
      <Popover.Trigger
        aria-label="Start time"
        data-open={open}
        className={chipClass(value ? "default" : "ghost")}
      >
        <Clock3 aria-hidden strokeWidth={2} />
        {text}
      </Popover.Trigger>
      <Popover.Content placement="bottom start" className="w-[220px] p-3">
        <Popover.Dialog aria-label="Start time" className="flex flex-col gap-2 outline-none">
          <label className="flex flex-col gap-1">
            <span className="type-label text-(--text-tertiary)">Starts</span>
            <input
              type="time"
              aria-label="Starts at"
              value={draft ? draft.slice(0, 5) : ""}
              onChange={(event) => setDraft(event.target.value ? `${event.target.value}:00` : null)}
              className="h-8 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 type-body text-(--text-primary) outline-none focus-visible:border-(--color-brand-600)"
            />
          </label>
          {value && (
            <Button
              size="sm"
              variant="ghost"
              onPress={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              No start time
            </Button>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
