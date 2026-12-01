import type { ProjectPageRead } from "../../client/types.gen";

export type Progress = { done: number; total: number };

/**
 * A project's progress: its own tasks, plus every sub-project's when `includeSubprojects`
 * is on (a parent's rollup). A sub-project, or a parent with no sub-projects, is its own.
 */
export function rollupProgress(page: ProjectPageRead, includeSubprojects: boolean): Progress {
  const own = page.project.progress;
  const subs = page.sub_projects ?? [];
  if (!includeSubprojects || subs.length === 0) return { done: own.done, total: own.total };
  return subs.reduce((sum, sub) => ({ done: sum.done + sub.done, total: sum.total + sub.total }), {
    done: own.done,
    total: own.total,
  });
}
