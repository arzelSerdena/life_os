import type { MetricRead, TargetRead } from "../../client/types.gen";

/** The target in force today (paused included), or the next one. */
export function currentTarget(metric: MetricRead): TargetRead | undefined {
  return (
    metric.targets.find((t) => t.state === "in_progress" || t.state === "paused") ??
    metric.targets.find((t) => t.state === "upcoming")
  );
}
