import { areaDataAttribute } from "../features/life-areas/palette";

export type ProgressRingSegment = {
  done: boolean;
  color: string | null;
};

/** Today's progress: divided into routine step arcs colored by each step's life area when
 * `segments` are provided, or a single accent arc on a grey ring. */
export function ProgressRing({
  done,
  total,
  segments,
  className = "size-[18px]",
}: {
  done: number;
  total: number;
  segments?: ProgressRingSegment[];
  /** Its size: 18 px by default, 16 px in the sidebar. */
  className?: string;
}) {
  const circumference = 2 * Math.PI * 7;
  if (segments && segments.length > 0) {
    const count = segments.length;
    const gap = count > 1 ? 2.2 : 0;
    const segLen = Math.max(circumference / count - gap, 1);
    const stepAngle = 360 / count;
    return (
      <svg aria-hidden viewBox="0 0 18 18" className={`${className} shrink-0`}>
        {segments.map((seg, index) => (
          <circle
            // biome-ignore lint/suspicious/noArrayIndexKey: segment order is step order
            key={index}
            cx="9"
            cy="9"
            r="7"
            fill="none"
            strokeWidth="2.5"
            data-area={seg.done ? areaDataAttribute(seg.color) : undefined}
            stroke={seg.done ? "var(--area-solid)" : "var(--border-default)"}
            strokeLinecap={count === 1 ? "round" : "butt"}
            strokeDasharray={`${segLen} ${circumference}`}
            transform={`rotate(${-90 + index * stepAngle} 9 9)`}
          />
        ))}
      </svg>
    );
  }
  const filled = total ? (done / total) * circumference : 0;
  return (
    <svg aria-hidden viewBox="0 0 18 18" className={`${className} shrink-0`}>
      <circle cx="9" cy="9" r="7" fill="none" strokeWidth="2.5" stroke="var(--border-default)" />
      {filled > 0 && (
        <circle
          cx="9"
          cy="9"
          r="7"
          fill="none"
          strokeWidth="2.5"
          stroke="var(--color-brand-600)"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
          transform="rotate(-90 9 9)"
        />
      )}
    </svg>
  );
}
