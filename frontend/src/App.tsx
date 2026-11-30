import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { getSettingsOptions } from "./client/@tanstack/react-query.gen";
import { AppLayout } from "./components/AppLayout";
import { AreasLayout } from "./features/life-areas/AreasLayout";
import { projectPath } from "./features/projects/paths";
import { START_PATHS } from "./features/settings/settings";
import { TasksLayout } from "./features/tasks/TasksLayout";
import { useThemeSync } from "./theme";

const HomePage = lazy(() =>
  import("./features/home/HomePage").then((module) => ({ default: module.HomePage })),
);
const AreasOverviewPage = lazy(() =>
  import("./features/life-areas/AreasOverviewPage").then((module) => ({
    default: module.AreasOverviewPage,
  })),
);
const ArchivePage = lazy(() =>
  import("./features/archive/ArchivePage").then((module) => ({ default: module.ArchivePage })),
);
const RoutinesOverviewPage = lazy(() =>
  import("./features/routines/RoutinesOverviewPage").then((module) => ({
    default: module.RoutinesOverviewPage,
  })),
);
const RoutinePage = lazy(() =>
  import("./features/routines/RoutinePage").then((module) => ({ default: module.RoutinePage })),
);
const BlocksOverviewPage = lazy(() =>
  import("./features/blocks/BlocksOverviewPage").then((module) => ({
    default: module.BlocksOverviewPage,
  })),
);
const ProjectsOverviewPage = lazy(() =>
  import("./features/projects/ProjectsOverviewPage").then((module) => ({
    default: module.ProjectsOverviewPage,
  })),
);
const ProjectPage = lazy(() =>
  import("./features/projects/ProjectPage").then((module) => ({ default: module.ProjectPage })),
);
const AreaPage = lazy(() =>
  import("./features/life-areas/AreaPage").then((module) => ({ default: module.AreaPage })),
);
const InboxPage = lazy(() =>
  import("./features/tasks/InboxPage").then((module) => ({ default: module.InboxPage })),
);
const Next7Page = lazy(() =>
  import("./features/tasks/Next7Page").then((module) => ({ default: module.Next7Page })),
);
const RoutinesPage = lazy(() =>
  import("./features/tasks/RoutinesPage").then((module) => ({ default: module.RoutinesPage })),
);
const TasksPage = lazy(() =>
  import("./features/tasks/TasksPage").then((module) => ({ default: module.TasksPage })),
);
const TasksProjectsBoardPage = lazy(() =>
  import("./features/tasks/TasksProjectsBoardPage").then((module) => ({
    default: module.TasksProjectsBoardPage,
  })),
);
const CalendarPage = lazy(() =>
  import("./features/calendar/CalendarPage").then((module) => ({ default: module.CalendarPage })),
);
const TrashPage = lazy(() =>
  import("./features/trash/TrashPage").then((module) => ({ default: module.TrashPage })),
);
const SettingsPage = lazy(() =>
  import("./features/settings/SettingsPage").then((module) => ({ default: module.SettingsPage })),
);

/** Opening the app goes where Settings › Open on start says; Home until the settings load
 * or when they can't. */
function StartPage() {
  const settings = useQuery(getSettingsOptions());
  if (settings.isPending) return null;
  return <Navigate to={START_PATHS[settings.data?.open_on_start ?? "home"] ?? "/home"} replace />;
}

/** A block's old page address opens it in Plan › Blocks, so links and bookmarks keep working. */
function BlockRedirect() {
  const { blockId } = useParams();
  return <Navigate to={`/areas/blocks?block=${blockId}`} replace />;
}

/** The old project addresses (under Plan and under Tasks) open the one canonical page, keeping
 * the view: the Tasks one was a board. */
function ProjectRedirect({ board = false }: { board?: boolean }) {
  const { projectId } = useParams();
  const { search } = useLocation();
  const query = board && !search ? "?view=board" : search;
  return <Navigate to={`${projectPath(projectId ?? "")}${query}`} replace />;
}

export function App() {
  useThemeSync();
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<StartPage />} />
        <Route
          path="home"
          element={
            <Suspense fallback={null}>
              <HomePage />
            </Suspense>
          }
        />
        <Route path="areas" element={<AreasLayout />}>
          <Route
            index
            element={
              <Suspense fallback={null}>
                <AreasOverviewPage />
              </Suspense>
            }
          />
          <Route
            path="archived"
            element={
              <Suspense fallback={null}>
                <ArchivePage />
              </Suspense>
            }
          />
          <Route
            path="routines"
            element={
              <Suspense fallback={null}>
                <RoutinesOverviewPage />
              </Suspense>
            }
          />
          <Route
            path="routines/:routineId"
            element={
              <Suspense fallback={null}>
                <RoutinePage />
              </Suspense>
            }
          />
          <Route
            path="blocks"
            element={
              <Suspense fallback={null}>
                <BlocksOverviewPage />
              </Suspense>
            }
          />
          <Route path="blocks/:blockId" element={<BlockRedirect />} />
          <Route
            path="projects"
            element={
              <Suspense fallback={null}>
                <ProjectsOverviewPage />
              </Suspense>
            }
          />
          <Route path="projects/:projectId" element={<ProjectRedirect />} />
          <Route
            path=":areaId"
            element={
              <Suspense fallback={null}>
                <AreaPage />
              </Suspense>
            }
          />
        </Route>
        <Route path="tasks" element={<TasksLayout />}>
          <Route index element={<Navigate to="all" replace />} />
          <Route
            path="inbox"
            element={
              <Suspense fallback={null}>
                <InboxPage />
              </Suspense>
            }
          />
          <Route
            path="next-7-days"
            element={
              <Suspense fallback={null}>
                <Next7Page />
              </Suspense>
            }
          />
          <Route
            path="routines"
            element={
              <Suspense fallback={null}>
                <RoutinesPage />
              </Suspense>
            }
          />
          <Route
            path="projects"
            element={
              <Suspense fallback={null}>
                <TasksProjectsBoardPage />
              </Suspense>
            }
          />
          <Route path="projects/:projectId" element={<ProjectRedirect board />} />
          <Route
            path=":view"
            element={
              <Suspense fallback={null}>
                <TasksPage />
              </Suspense>
            }
          />
        </Route>
        <Route path="projects" element={<Navigate to="/areas/projects" replace />} />
        <Route
          path="projects/:projectId"
          element={
            <Suspense fallback={null}>
              <ProjectPage />
            </Suspense>
          }
        />
        <Route
          path="calendar"
          element={
            <Suspense fallback={null}>
              <CalendarPage />
            </Suspense>
          }
        />
        <Route
          path="trash"
          element={
            <Suspense fallback={null}>
              <TrashPage />
            </Suspense>
          }
        />
        <Route
          path="settings"
          element={
            <Suspense fallback={null}>
              <SettingsPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
