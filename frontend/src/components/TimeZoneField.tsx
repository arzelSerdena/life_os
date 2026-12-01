import { ComboBox, Input, Label, ListBox } from "@heroui/react";
import { useMemo } from "react";
import { zoneLabel } from "./TimeZonePrompt";

/** Every IANA zone the browser knows, with `extra` (the saved one) and UTC always there. */
export function timeZones(extra?: string): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  return [...new Set([...zones, "UTC", ...(extra ? [extra] : [])])].sort();
}

/** "Asia/Manila" → "Manila (Asia)"; UTC stays UTC. */
export function zoneOption(zone: string): string {
  const region = zone.includes("/") ? zone.split("/")[0] : "";
  return region ? `${zoneLabel(zone)} (${region.replaceAll("_", " ")})` : zone;
}

/** A time zone picker: type a city to filter the list. */
export function TimeZoneField({
  label = "Time zone",
  value,
  onChange,
  className = "",
}: {
  label?: string;
  value: string;
  onChange: (zone: string) => void;
  className?: string;
}) {
  const zones = useMemo(() => timeZones(value), [value]);
  return (
    <ComboBox
      aria-label={label}
      className={className}
      selectedKey={value}
      onSelectionChange={(key) => {
        if (typeof key === "string" && key !== value) onChange(key);
      }}
    >
      <Label className="sr-only">{label}</Label>
      <ComboBox.InputGroup>
        <Input placeholder="Search for a city" />
        <ComboBox.Trigger />
      </ComboBox.InputGroup>
      <ComboBox.Popover>
        <ListBox>
          {zones.map((zone) => (
            <ListBox.Item key={zone} id={zone} textValue={zoneOption(zone)}>
              {zoneOption(zone)}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </ComboBox.Popover>
    </ComboBox>
  );
}
