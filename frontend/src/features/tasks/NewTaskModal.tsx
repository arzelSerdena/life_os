import { Alert, Button, Modal } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlignLeft, Clock3, Flag, Plus, Sun, X } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useRef, useState } from "react";
import {
  createTaskMutation,
  createTaskTemplateMutation,
  listLifeAreasOptions,
  listProjectsOptions,
  listTagsOptions,
} from "../../client/@tanstack/react-query.gen";
import { createTag } from "../../client/sdk.gen";
import type { LifeAreaRead, ProjectRead } from "../../client/types.gen";
import { submitOnModEnter } from "../../components/forms";
import { IconButton } from "../../components/IconButton";
import { errorMessage } from "../../errors";
import { compareIds } from "../../ids";
import { today as localToday } from "../../period";
import { useNewTask } from "../../stores/newTaskStore";
import { useDiscardGuard } from "../confirming/useDiscardGuard";
import { MenuChip } from "../pickers/chips";
import { DateChip } from "../pickers/DatePicker";
import { dayDate } from "../pickers/dates";
import { EstimateChip } from "../pickers/EstimateChip";
import { OwnerChip } from "../pickers/OwnerPicker";
import { RepeatChip } from "../pickers/RepeatPicker";
import { TimeRangeChip } from "../pickers/TimeRangeChip";
import { isOpenProject } from "../projects/status";
import { SmartTitleInput } from "../smart-typing/SmartTitleInput";
import {
  findTokens,
  keepKey,
  type SmartContext,
  type SmartToken,
  stripTokens,
  type TokenKind,
  tokenValues,
} from "../smart-typing/smartTyping";
import { TagsChip } from "../tags/TagPicker";
import type { Priority } from "./board";
import {
  createRequest,
  type NewTaskValues,
  newTaskProblem,
  parseSubtaskLines,
  repeatAnchor,
  type TaskSpot,
} from "./newTask";

/** The priority picker: flags in their colours and the Eisenhower names at the right. */
const PRIORITY_OPTIONS: { id: Priority; label: string; note: string; leading: ReactNode }[] = [
  { id: "high", label: "High", note: "Do", leading: <PriorityFlag priority="high" /> },
  { id: "medium", label: "Medium", note: "Schedule", leading: <PriorityFlag priority="medium" /> },
  { id: "low", label: "Low", note: "Delegate", leading: <PriorityFlag priority="low" /> },
  { id: "none", label: "None", note: "Eliminate", leading: <span className="size-[15px]" /> },
];

function PriorityFlag({ priority }: { priority: Priority }) {
  const color = {
    high: "text-(--color-negative-600)",
    medium: "text-(--color-warning-600)",
    low: "text-(--color-neutral-400)",
    none: "",
  }[priority];
  return <Flag aria-hidden className={`size-[15px] shrink-0 ${color}`} strokeWidth={2} />;
}

/** The header's New task (brand 700), opening New task with the view's spot. */
export function NewTaskButton({ spot, today }: { spot?: TaskSpot; today?: string }) {
  const open = useNewTask((state) => state.open);
  return (
    <Button onPress={() => open(spot, today)}>
      <Plus aria-hidden strokeWidth={2} />
      New task
    </Button>
  );
}

/** New task, wherever it was opened from. Rendered once, by the app shell. */
export function NewTaskHost() {
  const spot = useNewTask((state) => state.spot);
  const today = useNewTask((state) => state.today);
  const close = useNewTask((state) => state.close);
  const lifeAreas = useQuery({ ...listLifeAreasOptions(), enabled: spot !== null });
  const projects = useQuery({ ...listProjectsOptions(), enabled: spot !== null });
  if (!spot || !lifeAreas.data || !projects.data) return null;
  return (
    <NewTaskModal
      spot={spot}
      today={today ?? localToday()}
      lifeAreas={lifeAreas.data.filter((area) => area.archived_at === null)}
      projects={projects.data.filter((project) => isOpenProject(project))}
      onClose={close}
    />
  );
}

/**
 * The New task pop-up (480 px): Title, then the chips (Owner, Section when the project has
 * sections, Priority, Scheduled, Due, Repeat, Tags and Estimate; unset chips dashed), Add
 * subtask rows, then Cancel and Create task. Enter submits, Esc cancels. No notes.
 *
 * The title takes Smart Typing (`#tag`, `@date`, `!priority`, `+project`): its tokens set
 * the chips while they are in it and leave the title on create. Changing a chip a token set
 * keeps that token as text.
 */
export function NewTaskModal({
  spot,
  today,
  lifeAreas,
  projects,
  onClose,
}: {
  spot: TaskSpot;
  today: string;
  lifeAreas: readonly LifeAreaRead[];
  projects: readonly ProjectRead[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<NewTaskValues>(() => {
    const project = projects.find((p) => p.id === spot.projectId);
    const area = lifeAreas.find((a) => a.id === (project?.life_area_id ?? spot.lifeAreaId));
    return {
      title: "",
      lifeAreaId: area?.id ?? null,
      projectId: project?.id ?? null,
      sectionId: project?.sections.some((s) => s.id === spot.sectionId)
        ? (spot.sectionId ?? null)
        : null,
      priority: spot.priority ?? "none",
      scheduledDate: spot.scheduledDate ?? null,
      scheduledTime: spot.scheduledTime ?? null,
      scheduledEndTime: spot.scheduledEndTime ?? null,
      dueDate: null,
      repeat: null,
      subtasks: [],
    };
  });
  const set = (changes: Partial<NewTaskValues>) => setValues((old) => ({ ...old, ...changes }));
  const initialSnapshot = useRef(JSON.stringify(values));
  const guard = useDiscardGuard(JSON.stringify(values) !== initialSnapshot.current, onClose);
  const allTags = useQuery(listTagsOptions()).data ?? [];
  const createTask = useMutation(createTaskMutation());
  const createTemplate = useMutation(createTaskTemplateMutation());
  const [tagError, setTagError] = useState<unknown>(null);
  const [isCreatingTags, setIsCreatingTags] = useState(false);
  const isPending = createTask.isPending || createTemplate.isPending || isCreatingTags;
  const error = tagError ?? createTask.error ?? createTemplate.error;

  // Smart Typing: what the title's tokens set wins over the chips while they are in it.
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const smartContext: SmartContext = useMemo(
    () => ({ today, tags: allTags, projects }),
    [today, allTags, projects],
  );
  const tokens = findTokens(values.title, smartContext, kept);
  const typed = tokenValues(tokens);
  const keep = (...dropped: SmartToken[]) =>
    setKept((old) => new Set([...old, ...dropped.map(keepKey)]));
  /** A chip changed by hand: the tokens that set it become text. */
  const setChip = (kinds: TokenKind[], changes: Partial<NewTaskValues>) => {
    const controlling = tokens.filter((token) => kinds.includes(token.kind));
    if (controlling.length > 0) keep(...controlling);
    set(changes);
  };
  const effective: NewTaskValues = {
    ...values,
    title: stripTokens(values.title, tokens),
    priority: typed.priority ?? values.priority,
    scheduledDate: typed.date ?? values.scheduledDate,
    ...(typed.project
      ? {
          lifeAreaId: typed.project.life_area_id,
          projectId: typed.project.id,
          sectionId: values.projectId === typed.project.id ? values.sectionId : null,
        }
      : {}),
    tagIds: [...new Set([...(values.tagIds ?? []), ...typed.tagIds])],
  };

  const project = projects.find((p) => p.id === effective.projectId);
  const sections = [...(project?.sections ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order || compareIds(a.id, b.id),
  );
  const section = sections.find((s) => s.id === effective.sectionId);
  const anchor = repeatAnchor(effective, today);
  const problem = newTaskProblem(effective, today);
  const canCreate = effective.title !== "" && problem === null && !isPending;
  const overdue = values.dueDate !== null && values.dueDate < today;
  const newTags = values.repeat ? [] : typed.newTags;

  /** Tags typed with `#` that don't exist yet are made first. */
  const makeNewTags = async (): Promise<string[]> => {
    if (newTags.length === 0) return [];
    setIsCreatingTags(true);
    setTagError(null);
    try {
      const made: string[] = [];
      for (const name of newTags) {
        const { data } = await createTag({ body: { name }, throwOnError: true });
        made.push(data.id);
      }
      await queryClient.invalidateQueries({ queryKey: listTagsOptions().queryKey });
      return made;
    } catch (failure) {
      setTagError(failure);
      throw failure;
    } finally {
      setIsCreatingTags(false);
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canCreate) return;
    const madeTags = await makeNewTags();
    const request = createRequest(
      { ...effective, tagIds: [...(effective.tagIds ?? []), ...madeTags] },
      today,
    );
    if (request.kind === "task") {
      await createTask.mutateAsync({ body: request.body });
    } else {
      await createTemplate.mutateAsync({ body: request.body });
      // Occurrences are made when days are loaded, so load the days before the tasks.
      await queryClient.refetchQueries({
        predicate: (query) => (query.queryKey[0] as { _id?: string })?._id === "getDays",
      });
      await queryClient.invalidateQueries({
        predicate: (query) => (query.queryKey[0] as { _id?: string })?._id === "listTasks",
      });
    }
    onClose();
  };

  return (
    <>
      <Modal.Backdrop {...guard.backdropProps}>
        {/* Long content scrolls in the body, so the footer stays on screen. */}
        <Modal.Container scroll="inside">
          <Modal.Dialog className="w-[480px] max-w-[calc(100vw-32px)] gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay)">
            <Modal.Header className="flex h-[52px] flex-row items-center justify-between border-b border-(--border-default) py-0 pr-3 pl-5">
              <Modal.Heading className="type-panel-title text-(--text-primary)">
                New task
              </Modal.Heading>
              <IconButton label="Close" size="md" onPress={onClose}>
                <X />
              </IconButton>
            </Modal.Header>
            <form
              onKeyDown={submitOnModEnter}
              noValidate
              onSubmit={(event) => void submit(event).catch(() => {})}
              className="flex min-h-0 flex-col"
            >
              <Modal.Body className="m-0 flex flex-col gap-4 px-5 py-4">
                <SmartTitleInput
                  label="Title"
                  autoFocus
                  placeholder="Task title"
                  maxLength={200}
                  value={values.title}
                  onChange={(title) => set({ title })}
                  tokens={tokens}
                  context={smartContext}
                  onKeep={(token) => keep(token)}
                />

                <div className="-mt-1 flex flex-wrap gap-1.5">
                  <OwnerChip
                    value={{ lifeAreaId: effective.lifeAreaId, projectId: effective.projectId }}
                    lifeAreas={lifeAreas}
                    projects={projects}
                    onChange={(owner) => setChip(["project"], { ...owner, sectionId: null })}
                  />
                  {sections.length > 0 && (
                    <MenuChip
                      icon={AlignLeft}
                      tone={section ? "default" : "ghost"}
                      label="Section"
                      value={section ? String(section.id) : "none"}
                      options={[
                        { id: "none", label: "No section" },
                        ...sections.map((s) => ({ id: String(s.id), label: s.title })),
                      ]}
                      onChange={(id) =>
                        // A section of the project a token picked keeps that project.
                        set({
                          sectionId: id === "none" ? null : String(id),
                          ...(typed.project
                            ? {
                                lifeAreaId: typed.project.life_area_id,
                                projectId: typed.project.id,
                              }
                            : {}),
                        })
                      }
                    >
                      {section?.title ?? "Section"}
                    </MenuChip>
                  )}
                  <MenuChip<Priority>
                    leading={<PriorityFlag priority={effective.priority} />}
                    tone={
                      effective.priority === "high"
                        ? "danger"
                        : effective.priority === "none"
                          ? "ghost"
                          : "default"
                    }
                    label="Priority"
                    value={effective.priority}
                    options={PRIORITY_OPTIONS}
                    onChange={(priority) => setChip(["priority"], { priority })}
                  >
                    {effective.priority === "none"
                      ? "Priority"
                      : PRIORITY_OPTIONS.find((p) => p.id === effective.priority)?.label}
                  </MenuChip>
                  <DateChip
                    icon={Sun}
                    tone={effective.scheduledDate ? "default" : "ghost"}
                    label="Scheduled"
                    value={effective.scheduledDate}
                    today={today}
                    clearLabel="Unscheduled"
                    onChange={(scheduledDate) =>
                      setChip(
                        ["date"],
                        scheduledDate
                          ? { scheduledDate }
                          : { scheduledDate, scheduledTime: null, scheduledEndTime: null },
                      )
                    }
                  >
                    {effective.scheduledDate ? dayDate(effective.scheduledDate) : "Scheduled"}
                  </DateChip>
                  <TimeRangeChip
                    label="Scheduled time"
                    startTime={values.scheduledTime ?? null}
                    endTime={values.scheduledEndTime ?? null}
                    requireEndAfterStart
                    onChange={({ startTime, endTime }) =>
                      set({
                        scheduledDate:
                          startTime && !effective.scheduledDate ? today : values.scheduledDate,
                        scheduledTime: startTime,
                        scheduledEndTime: endTime,
                      })
                    }
                  />
                  <DateChip
                    icon={Clock3}
                    tone={overdue ? "danger" : values.dueDate ? "default" : "ghost"}
                    label="Due"
                    value={values.dueDate}
                    today={today}
                    clearLabel="No due date"
                    onChange={(dueDate) => set({ dueDate })}
                  >
                    {values.dueDate ? `Due ${dayDate(values.dueDate)}` : "Due"}
                  </DateChip>
                  <RepeatChip
                    value={values.repeat}
                    anchor={anchor}
                    onChange={(repeat) => set({ repeat })}
                  />
                  {!values.repeat && (
                    <TagsChip
                      tags={allTags.filter((tag) => effective.tagIds?.includes(tag.id))}
                      onChange={(tagIds) => {
                        // A typed tag taken off here becomes text; the rest are the chip's.
                        const dropped = tokens.filter(
                          (token) => token.tagId && !tagIds.includes(token.tagId),
                        );
                        if (dropped.length > 0) keep(...dropped);
                        set({ tagIds: tagIds.filter((id) => !typed.tagIds.includes(id)) });
                      }}
                    />
                  )}
                  {!values.repeat && (
                    <EstimateChip
                      value={values.estimateMinutes ?? null}
                      onChange={(estimateMinutes) => set({ estimateMinutes })}
                    />
                  )}
                </div>

                <SubtaskDrafts
                  subtasks={values.subtasks}
                  onChange={(subtasks) => set({ subtasks })}
                />

                {problem && <p className="-mt-2 type-meta text-(--text-danger)">{problem}</p>}
                {error && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{errorMessage(error)}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}
              </Modal.Body>
              <Modal.Footer className="m-0 flex justify-end gap-2 border-t border-(--border-default) px-5 py-3">
                <Button
                  variant="secondary"
                  onPress={onClose}
                  className="border border-(--button-secondary-border) bg-(--bg-surface) text-(--button-secondary-text)"
                >
                  Cancel
                </Button>
                <Button type="submit" isDisabled={!canCreate} isPending={isPending}>
                  Create task
                </Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      {guard.dialog}
    </>
  );
}

/** The subtasks typed so far, then Add subtask: Enter adds one and keeps typing. */
function SubtaskDrafts({
  subtasks,
  onChange,
}: {
  subtasks: string[];
  onChange: (subtasks: string[]) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const add = () => {
    const title = (draft ?? "").trim();
    if (title) onChange([...subtasks, title]);
  };
  return (
    <ul aria-label="Subtasks" className="-mt-1 flex flex-col gap-0.5">
      {subtasks.map((title, index) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: drafts have no ids and can repeat
          key={index}
          className="group flex h-[30px] items-center gap-2 rounded-(--radius-6) px-2 type-body text-(--text-primary) hover:bg-(--bg-hover)"
        >
          <span
            aria-hidden
            className="size-3.5 shrink-0 rounded-[4px] border-2 border-(--border-strong)"
          />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <button
            type="button"
            aria-label={`Remove ${title}`}
            onClick={() => onChange(subtasks.filter((_, i) => i !== index))}
            className="grid size-6 place-items-center rounded-(--radius-6) text-(--text-tertiary) opacity-0 outline-none group-hover:opacity-100 hover:bg-(--bg-pressed) hover:text-(--text-primary) focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </li>
      ))}
      <li>
        {draft === null ? (
          <button
            type="button"
            onClick={() => setDraft("")}
            className="flex h-[30px] w-full items-center gap-2 rounded-(--radius-6) px-2 type-body text-(--text-tertiary) outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
          >
            <Plus aria-hidden className="size-3.5" strokeWidth={2} />
            Add subtask
          </button>
        ) : (
          <label className="flex h-[30px] items-center gap-2 rounded-(--radius-6) bg-(--bg-hover) px-2">
            <Plus
              aria-hidden
              className="size-3.5 shrink-0 text-(--text-tertiary)"
              strokeWidth={2}
            />
            <input
              ref={input}
              // biome-ignore lint/a11y/noAutofocus: shown when Add subtask is clicked, to type
              autoFocus
              aria-label="Add subtask"
              placeholder="Add subtask"
              maxLength={200}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text/plain");
                if (!/\r?\n/.test(text)) return;
                const lines = parseSubtaskLines(text);
                if (lines.length === 0) return;
                event.preventDefault();
                const current = (draft ?? "").trim();
                onChange([...subtasks, ...(current ? [current] : []), ...lines]);
                setDraft("");
              }}
              onKeyDown={(event) => {
                // Enter adds the subtask here instead of creating the task.
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                  setDraft("");
                  input.current?.focus();
                }
                if (event.key === "Escape" && draft) {
                  event.stopPropagation();
                  setDraft("");
                }
              }}
              onBlur={() => {
                add();
                setDraft(null);
              }}
              className="min-w-0 flex-1 bg-transparent type-body text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
            />
          </label>
        )}
      </li>
    </ul>
  );
}
