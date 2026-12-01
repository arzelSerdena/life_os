/**
 * How a metric's raw numbers are shown. The API returns plain numbers with the metric's
 * format and unit: a duration is in minutes, a percent from 0 to 100, and a currency's
 * unit is its ISO 4217 code. See docs/DOMAIN.md section 7.
 */

export type MetricFormat = "number" | "currency" | "percent" | "duration";

/** Anything carrying a metric's format and unit (metrics, outcomes, deadlines, wins). */
export type Formatted = { format: MetricFormat | null; unit: string | null };

/** Tiles switch to compact notation (₱100K) from this size on. */
const COMPACT_FROM = 100_000;

const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const compactPlain = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});
const currencies = new Map<string, Intl.NumberFormat | null>();

function currencyFormatter(code: string, compact: boolean): Intl.NumberFormat | null {
  const key = `${code}:${compact}`;
  if (!currencies.has(key)) {
    try {
      currencies.set(
        key,
        new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: code,
          currencyDisplay: "narrowSymbol",
          minimumFractionDigits: 0,
          maximumFractionDigits: compact ? 1 : 2,
          notation: compact ? "compact" : "standard",
        }),
      );
    } catch {
      currencies.set(key, null);
    }
  }
  return currencies.get(key) ?? null;
}

/** "₱" for PHP, "$" for USD; the code itself when the browser doesn't know it. */
export function currencySymbol(code: string): string {
  const formatter = currencyFormatter(code, false);
  return formatter?.formatToParts(0).find((part) => part.type === "currency")?.value ?? code;
}

/** "1 h 30 m", "10 h", "45 m" for a number of minutes. */
export function formatDuration(minutes: number): string {
  const sign = minutes < 0 ? "-" : "";
  const total = Math.round(Math.abs(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${sign}${rest} m`;
  return rest ? `${sign}${plain.format(hours)} h ${rest} m` : `${sign}${plain.format(hours)} h`;
}

/**
 * The value as a number and a unit shown after it, for tiles that style them apart:
 * { number: "17", unit: "km" }, { number: "₱10,500", unit: "" }.
 */
export function valueParts(
  value: number,
  metric: Formatted,
  options: { compact?: boolean } = {},
): { number: string; unit: string } {
  const compact = Boolean(options.compact) && Math.abs(value) >= COMPACT_FROM;
  switch (metric.format) {
    case "currency": {
      const formatter = metric.unit ? currencyFormatter(metric.unit, compact) : null;
      if (formatter) return { number: formatter.format(value), unit: "" };
      return { number: (compact ? compactPlain : plain).format(value), unit: metric.unit ?? "" };
    }
    case "percent":
      return { number: `${plain.format(value)}%`, unit: "" };
    case "duration":
      return { number: formatDuration(value), unit: "" };
    default:
      return { number: (compact ? compactPlain : plain).format(value), unit: metric.unit ?? "" };
  }
}

/** "₱1,500", "35%", "1 h 30 m", "17 km", "3"; compact ("₱100K") from 100,000 on. */
export function formatValue(
  value: number,
  metric: Formatted,
  options: { compact?: boolean } = {},
): string {
  const { number, unit } = valueParts(value, metric, options);
  return unit ? `${number} ${unit}` : number;
}

/** What a value input shows before and after the number: "₱" … , … "km", … "%". */
export function inputAffixes(metric: Formatted): { prefix: string; suffix: string } {
  switch (metric.format) {
    case "currency":
      return { prefix: metric.unit ? currencySymbol(metric.unit) : "", suffix: "" };
    case "percent":
      return { prefix: "", suffix: "%" };
    case "duration":
      return { prefix: "", suffix: "" };
    default:
      return { prefix: "", suffix: metric.unit ?? "" };
  }
}

/** What a value input shows while empty: a duration names its unit, so "30" isn't read as hours. */
export function inputPlaceholder(format: MetricFormat): string | undefined {
  return format === "duration" ? "30m, 1.5h or 1:30" : undefined;
}

/** Why a typed value can't be read, or null when it can (or is empty). */
export function valueProblem(text: string, format: MetricFormat): string | null {
  if (!text.trim() || parseValue(text, format) !== null) return null;
  return format === "duration" ? "Add a unit: 30m, 1.5h or 1:30." : "Enter a number.";
}

/**
 * Reads a typed value into the stored unit, or null when it isn't a number. Separators
 * and symbols are ignored. A duration must name its unit, so a bare "30" is never read
 * as 30 hours: "1:30", "1.5h", "1 h 30 m", "90m" or "90 min", stored in minutes. Only a
 * bare 0 needs none.
 */
export function parseValue(text: string, format: MetricFormat): number | null {
  const typed = text.trim().toLowerCase();
  if (!typed) return null;
  if (format === "duration") {
    const clock = /^(\d+):([0-5]?\d)$/.exec(typed);
    if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
    const parts =
      /^(?:(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in(?:utes?|s)?)?)?$/.exec(
        typed,
      );
    if (parts && (parts[1] || parts[2])) {
      return Math.round(Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0));
    }
    return /^0+(?:\.0+)?$/.test(typed) ? 0 : null;
  }
  const number = Number(typed.replace(/[,\s%]/g, "").replace(/^[^\d.-]+/, ""));
  if (!Number.isFinite(number) || typed.replace(/[^\d]/g, "") === "") return null;
  return number;
}

/**
 * How many of `to` make one `from`, when stored values can be converted between them
 * (the API's UNIT_FACTORS in services/metrics.py); null otherwise.
 */
export function unitFactor(from: string | null, to: string | null): number | null {
  if (!from || !to || from === to) return null;
  return UNIT_FACTORS[`${from}>${to}`] ?? null;
}

const UNIT_FACTORS: Record<string, number> = {
  "km>mi": 1 / 1.609344,
  "mi>km": 1.609344,
  "kg>lb": 1 / 0.45359237,
  "lb>kg": 0.45359237,
  "g>kg": 0.001,
  "kg>g": 1000,
  "ml>L": 0.001,
  "L>ml": 1000,
  "m>km": 0.001,
  "km>m": 1000,
};

/** Formats a stored value back into text for a value input ("1:30" for 90 minutes). */
export function formatForInput(value: number, format: MetricFormat): string {
  if (format === "duration") {
    const total = Math.round(Math.abs(value));
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    return `${value < 0 ? "-" : ""}${hours}:${String(minutes).padStart(2, "0")}`;
  }
  return String(value);
}
