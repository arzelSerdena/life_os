import { Timer } from "lucide-react";
import { ESTIMATE_PRESETS } from "../tasks/estimates";
import { formatEstimate } from "../tasks/table";
import { MenuChip } from "./chips";

/** A task's rough length: 15m, 30m, 45m, 1h, 1h 30m, 2h, 3h or none. */
export function EstimateChip({
  value,
  onChange,
  emptyLabel = "Estimate",
}: {
  value: number | null;
  onChange: (minutes: number | null) => void;
  emptyLabel?: string;
}) {
  const presets: number[] = [...ESTIMATE_PRESETS];
  // A typed value (from the Table) is offered too, so it shows as chosen.
  if (value !== null && !presets.includes(value)) {
    presets.push(value);
    presets.sort((a, b) => a - b);
  }
  return (
    <MenuChip
      icon={Timer}
      tone={value === null ? "ghost" : "default"}
      label="Estimate"
      value={value === null ? "none" : String(value)}
      options={[
        ...presets.map((minutes) => ({ id: String(minutes), label: formatEstimate(minutes) })),
        { id: "none", label: "No estimate" },
      ]}
      onChange={(id) => onChange(id === "none" ? null : Number(id))}
    >
      {value === null ? emptyLabel : formatEstimate(value)}
    </MenuChip>
  );
}
