import type { ProjectRead } from "../../client/types.gen";

/** The words for each project status. */
export const PROJECT_STATUS = {
  active: "Active",
  on_hold: "On hold",
  done: "Done",
  cancelled: "Cancelled",
} as const satisfies Record<ProjectRead["status"], string>;

/** Whether a project takes new items and shows in pickers: active or on hold, not done or
 * cancelled. (Projects in an archived area or in the Trash aren't listed at all.) */
export function isOpenProject(project: Pick<ProjectRead, "status">): boolean {
  return project.status === "active" || project.status === "on_hold";
}
