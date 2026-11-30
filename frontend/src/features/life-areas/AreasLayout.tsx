import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Outlet, useNavigate, useOutletContext } from "react-router";
import {
  getRoutinesHistoryOptions,
  listLifeAreasOptions,
  listProjectsOptions,
} from "../../client/@tanstack/react-query.gen";
import { today } from "../../period";
import { NewBlockModal } from "../blocks/NewBlockModal";
import { NewProjectModal } from "../projects/NewProjectModal";
import { projectPath } from "../projects/paths";
import { NewRoutineModal } from "../routines/NewRoutineModal";
import type { LifeAreaPrefill } from "./form";
import { LifeAreaFormModal } from "./LifeAreaFormModal";
import { nextFreePalette } from "./palette";

type AreasContext = {
  /** Opens the New area pop-up, optionally with a quick-start name and color filled in. */
  openCreateForm: (prefill?: LifeAreaPrefill) => void;
  /** Opens the New project pop-up, with an area chosen if one is given. */
  openNewProject: (lifeAreaId?: number) => void;
  /** Opens New routine, optionally with a quick-start name filled in. */
  openNewRoutine: (title?: string) => void;
  /** Opens New block. */
  openNewBlock: () => void;
};

/** Lets pages inside the Areas group open the New area/project/routine/block pop-ups. */
export function useAreasContext(): AreasContext {
  return useOutletContext<AreasContext>();
}

type FormTarget = { prefill?: LifeAreaPrefill };

/** Context & modal host for the /areas/* routes (sidebar is now unified in AppLayout). */
export function AreasLayout() {
  const navigate = useNavigate();
  const [formTarget, setFormTarget] = useState<FormTarget | null>(null);
  const [newProject, setNewProject] = useState<{ lifeAreaId?: number } | null>(null);
  const [newRoutine, setNewRoutine] = useState<{ title?: string } | null>(null);
  const [newBlock, setNewBlock] = useState(false);
  const lifeAreas = useQuery(listLifeAreasOptions());
  const projects = useQuery(listProjectsOptions());
  const history = useQuery(getRoutinesHistoryOptions());
  const activeAreas = lifeAreas.data ?? [];
  const activeProjects = (projects.data ?? []).filter((p) => p.status === "active");

  const context: AreasContext = {
    openCreateForm: (prefill) => setFormTarget({ prefill }),
    openNewProject: (lifeAreaId) => setNewProject({ lifeAreaId }),
    openNewRoutine: (title) => setNewRoutine({ title }),
    openNewBlock: () => setNewBlock(true),
  };

  return (
    <>
      <main className="flex min-w-0 flex-1 flex-col">
        <Outlet context={context} />
      </main>
      {formTarget && (
        <LifeAreaFormModal
          lifeAreas={activeAreas}
          onClose={() => setFormTarget(null)}
          defaultColor={formTarget.prefill?.color ?? nextFreePalette(activeAreas)}
          prefill={formTarget.prefill}
          onSaved={(area) => {
            setFormTarget(null);
            navigate(`/areas/${area.id}`);
          }}
        />
      )}
      {newProject && (
        <NewProjectModal
          lifeAreas={activeAreas}
          lifeAreaId={newProject.lifeAreaId}
          onClose={() => setNewProject(null)}
          onCreated={(project) => {
            setNewProject(null);
            navigate(projectPath(project.id));
          }}
        />
      )}
      {newRoutine && (
        <NewRoutineModal
          today={history.data?.today ?? today()}
          title={newRoutine.title}
          lifeAreas={activeAreas}
          projects={activeProjects}
          onClose={() => setNewRoutine(null)}
          onCreated={(routine) => {
            setNewRoutine(null);
            navigate(`/areas/routines/${routine.id}`);
          }}
        />
      )}
      {newBlock && (
        <NewBlockModal
          onClose={() => setNewBlock(false)}
          onCreated={(block) => {
            setNewBlock(false);
            navigate(`/areas/blocks?block=${block.id}`);
          }}
        />
      )}
    </>
  );
}
