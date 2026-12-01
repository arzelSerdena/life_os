import { Button, Dropdown, Kbd, Label, Separator } from "@heroui/react";
import { Check, Ellipsis, Link2, type LucideIcon, Plus, X } from "lucide-react";
import {
  createContext,
  Fragment,
  type KeyboardEvent,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useState,
} from "react";
import { EntityCheckbox } from "../../components/EntityCheckbox";
import { IconButton } from "../../components/IconButton";
import { PropertyRow } from "../../components/PropertyRow";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { useChangeToast } from "../../stores/changeToastStore";
import { itemParam, useDetailPanel } from "../../stores/detailPanelStore";

// The editor brings Tiptap and ProseMirror; the item menus import this file too, so the
// editor loads only when a panel with notes first opens.
const NotesEditor = lazy(() =>
  import("./NotesEditor").then((module) => ({ default: module.NotesEditor })),
);

/** The panel frame's bottom-centre slot, where the notes toolbar floats. */
export const ToolbarSlot = createContext<HTMLElement | null>(null);

export type PanelAction = {
  id: string;
  label: string;
  icon: LucideIcon;
  onAction: () => void;
  isDisabled?: boolean;
  /** Red, after a separator: Delete. */
  isDanger?: boolean;
  /** Says why the action is disabled. */
  hint?: string;
  /** Primary edits come first, then state changes, then (after a divider) destructive ones.
   * Left out: Delete-like actions are destructive, edits by id, the rest state changes. */
  group?: ActionGroup;
  /** The key that does the same, shown on the right ("P", "Del"). */
  shortcut?: string;
  /** Opens a submenu of choices instead of acting: Priority ▸, Schedule ▸, Move to… ▸. */
  submenu?: SubmenuChoice[];
};

export type ActionGroup = "edit" | "state" | "danger";
export type SubmenuChoice = {
  id: string;
  label: string;
  onAction: () => void;
  isCurrent?: boolean;
};

const GROUP_RANK: Record<ActionGroup, number> = { edit: 0, state: 1, danger: 2 };
const EDIT_IDS = new Set(["edit", "log", "rename", "open"]);

/** An action's group: as given, else inferred from what it does. */
export function actionGroup(action: PanelAction): ActionGroup {
  if (action.group) return action.group;
  if (action.isDanger) return "danger";
  if (action.submenu || EDIT_IDS.has(action.id)) return "edit";
  return "state";
}

/** The one order for every ⋯ and right-click menu: edits, state changes, destructive. */
export function orderActions(actions: PanelAction[]): PanelAction[] {
  return actions
    .map((action, index) => ({ action, index }))
    .sort(
      (a, b) =>
        GROUP_RANK[actionGroup(a.action)] - GROUP_RANK[actionGroup(b.action)] || a.index - b.index,
    )
    .map(({ action }) => action);
}

export type PanelNotes = {
  /** Changing the key loads other notes, such as one occurrence's instead of the series'. */
  key: string;
  markdown: string | null;
  save: (markdown: string | null) => Promise<unknown>;
  header?: ReactNode;
  /** Shown, not edited: an archived item's notes. */
  readOnly?: boolean;
};

/** One row of the panel's property grid. */
export type PanelProperty = {
  id: string;
  label: string;
  icon?: LucideIcon;
  /** The value, usually an editable chip. */
  value: ReactNode;
  /** Optional properties with no value hide behind + Add property. */
  optional?: boolean;
  isSet?: boolean;
};

type PanelViewProps = {
  /** Text, or a picker such as the owner's; the last one is darker. */
  crumbs: ReactNode[];
  marker: ReactNode;
  title: string;
  /** Saves a new title; omit when the title can't be changed here. */
  onRename?: (title: string) => Promise<unknown>;
  /** Shown between the title and the chips, such as an area's vision. */
  lead?: ReactNode;
  /** A wrapping row of chips; or use `properties` for the label / value grid. */
  chips?: ReactNode;
  /** The property grid: a label column and a value column, empty optional rows tucked away. */
  properties?: PanelProperty[];
  /** Shown between the chips and the notes, such as a task's subtasks. */
  content?: ReactNode;
  /** Omit for an entity without notes, such as a block's day. */
  notes?: PanelNotes;
  /** Optional quick action shown beside the ⋯ menu in the header. */
  headerAction?: ReactNode;
  actions?: PanelAction[];
  error?: unknown;
};

/** Header, title row, chips, content and notes: the same layout for every entity. */
export function PanelView({
  crumbs,
  marker,
  title,
  onRename,
  lead,
  chips,
  properties,
  content,
  notes,
  headerAction,
  actions = [],
  error,
}: PanelViewProps) {
  const toolbar = useContext(ToolbarSlot);
  const target = useDetailPanel((state) => state.target);
  const close = useDetailPanel((state) => state.close);
  const showToast = useChangeToast((state) => state.show);
  const copyLink = () => {
    if (!target) return;
    const url = `${window.location.origin}${window.location.pathname}?item=${itemParam(target)}`;
    void navigator.clipboard?.writeText(url).then(
      () => showToast("Link copied", null),
      () => showToast("Couldn't copy the link", null),
    );
  };
  return (
    <>
      <header className="sticky top-0 z-10 flex h-[52px] shrink-0 items-center gap-1 border-b border-(--border-default)/60 pr-2 pl-6">
        <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-(--area-solid)" />
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs whitespace-nowrap text-(--text-tertiary)"
        >
          {crumbs.map((crumb, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: a crumb's place is its identity
              key={index}
              className="flex min-w-0 items-center gap-1.5"
            >
              {index > 0 && <span className="text-(--border-strong)">/</span>}
              <span
                className={`truncate ${index === crumbs.length - 1 ? "text-(--text-secondary)" : ""}`}
              >
                {crumb}
              </span>
            </span>
          ))}
        </nav>
        <span className="flex-1" />
        {headerAction}
        {target && (
          <IconButton label="Copy link" onPress={copyLink}>
            <Link2 />
          </IconButton>
        )}
        {actions.length > 0 && <PanelMenu actions={actions} />}
        {target && (
          <IconButton label="Close (Esc)" onPress={close}>
            <X />
          </IconButton>
        )}
      </header>
      <Scroll fade={false} className="flex min-h-0 flex-1 flex-col gap-3.5 px-6 pt-3 pb-28">
        <div className="flex items-start gap-2.5">
          {marker}
          <EditableTitle value={title} onSave={onRename} />
        </div>
        {lead}
        {properties ? (
          <PropertyGrid properties={properties} />
        ) : (
          <div className="flex flex-wrap gap-1.5">{chips}</div>
        )}
        {error ? <QueryError error={error} /> : null}
        {content}
        {notes && (
          <Suspense fallback={null}>
            <NotesEditor
              key={notes.key}
              initialMarkdown={notes.markdown}
              onSave={notes.save}
              header={notes.header}
              readOnly={notes.readOnly}
              showSource={false}
              toolbarContainer={toolbar}
            />
          </Suspense>
        )}
      </Scroll>
    </>
  );
}

/**
 * The panel's properties as label / value rows. Optional ones with no value stay hidden until
 * picked from + Add property, so an item shows only what it uses.
 */
export function PropertyGrid({ properties }: { properties: PanelProperty[] }) {
  const [added, setAdded] = useState<string[]>([]);
  const shown = properties.filter((p) => !p.optional || p.isSet || added.includes(p.id));
  const hidden = properties.filter((p) => !shown.includes(p));
  return (
    <div className="flex flex-col gap-0.5">
      {shown.map((property) => (
        <PropertyRow key={property.id} icon={property.icon} label={property.label}>
          {property.value}
        </PropertyRow>
      ))}
      {hidden.length > 0 && (
        <Dropdown>
          <Button
            variant="ghost"
            size="sm"
            className="mt-0.5 h-7 w-fit gap-1 px-1.5 type-meta text-(--text-tertiary) hover:text-(--text-primary)"
          >
            <Plus aria-hidden className="size-3.5" />
            Add property
          </Button>
          <Dropdown.Popover placement="bottom start" className="min-w-[180px]">
            <Dropdown.Menu
              aria-label="Add property"
              onAction={(key) => setAdded((list) => [...list, String(key)])}
            >
              {hidden.map((property) => (
                <Dropdown.Item key={property.id} id={property.id} textValue={property.label}>
                  {property.icon && (
                    <property.icon aria-hidden className="size-4 text-(--text-tertiary)" />
                  )}
                  <Label>{property.label}</Label>
                </Dropdown.Item>
              ))}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      )}
    </div>
  );
}

/** The ⋯ menu: the panel's, the routine page header's and each step row's. */
export function PanelMenu({
  actions,
  label = "More actions",
  placement = "bottom end",
  onOpenChange,
}: {
  actions: PanelAction[];
  label?: string;
  placement?: "bottom end" | "bottom start";
  onOpenChange?: (isOpen: boolean) => void;
}) {
  return (
    <Dropdown onOpenChange={onOpenChange}>
      <Button
        isIconOnly
        variant="ghost"
        aria-label={label}
        className="size-7 min-w-0 rounded-(--radius-6) text-(--text-tertiary) hover:bg-(--bg-hover) hover:text-(--text-primary) [&_svg]:size-4"
      >
        <Ellipsis aria-hidden />
      </Button>
      <Dropdown.Popover placement={placement} className={ACTION_MENU_WIDTH}>
        <ActionMenuList actions={actions} label={label} />
      </Dropdown.Popover>
    </Dropdown>
  );
}

export const ACTION_MENU_WIDTH = "min-w-[200px] max-w-[250px]";

/** A ⋯ menu's items: each with its icon; Delete last, in red, after a separator. Shared by the
 * ⋯ button and the right-click menu. */
export function ActionMenuList({ actions, label }: { actions: PanelAction[]; label: string }) {
  const ordered = orderActions(actions);
  const firstDanger = ordered.find((action) => actionGroup(action) === "danger")?.id;
  return (
    <Dropdown.Menu
      aria-label={label}
      disabledKeys={ordered.filter((a) => a.isDisabled).map((a) => a.id)}
      onAction={(key) => ordered.find((action) => action.id === key)?.onAction()}
    >
      {ordered.map((action) => {
        const danger = actionGroup(action) === "danger";
        const item = (
          <Dropdown.Item
            id={action.id}
            textValue={action.label}
            // The name is the label alone, not the key hint beside it.
            aria-label={action.hint ? `${action.label}, ${action.hint}` : action.label}
            variant={danger ? "danger" : undefined}
            className={`${action.hint ? "items-start" : ""} ${danger ? "text-(--text-danger)" : ""}`}
          >
            <action.icon
              aria-hidden
              className={`size-4 shrink-0 ${action.hint ? "mt-1" : ""} ${
                danger ? "" : "text-(--text-tertiary)"
              }`}
            />
            {action.hint ? (
              <span className="flex flex-col py-1">
                <Label>{action.label}</Label>
                <span className="type-tag leading-[14px] text-(--text-tertiary)">
                  {action.hint}
                </span>
              </span>
            ) : (
              <Label>{action.label}</Label>
            )}
            {action.shortcut && (
              <Kbd className="ms-auto" slot="keyboard" variant="light">
                <Kbd.Content>{action.shortcut}</Kbd.Content>
              </Kbd>
            )}
            {action.submenu && (
              <Dropdown.SubmenuIndicator className={action.shortcut ? "" : "ms-auto"} />
            )}
          </Dropdown.Item>
        );
        return (
          <Fragment key={action.id}>
            {action.id === firstDanger && <Separator />}
            {action.submenu ? (
              <Dropdown.SubmenuTrigger>
                {item}
                <Dropdown.Popover className="min-w-[180px]">
                  <Dropdown.Menu
                    aria-label={action.label}
                    onAction={(key) =>
                      action.submenu?.find((choice) => choice.id === key)?.onAction()
                    }
                  >
                    {action.submenu.map((choice) => (
                      <Dropdown.Item key={choice.id} id={choice.id} textValue={choice.label}>
                        <Label>{choice.label}</Label>
                        {choice.isCurrent && (
                          <Check aria-hidden className="ms-auto size-4 text-brand-700" />
                        )}
                      </Dropdown.Item>
                    ))}
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown.SubmenuTrigger>
            ) : (
              item
            )}
          </Fragment>
        );
      })}
    </Dropdown.Menu>
  );
}

/** Text that edits in place: Enter or leaving the field saves, Esc puts it back. */
function useInlineEdit(value: string, onSave?: (value: string) => Promise<unknown>) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (!onSave || next === value.trim()) {
      setDraft(value);
      return;
    }
    onSave(next).catch(() => setDraft(value));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, multiline = false) => {
    if (event.key === "Enter" && !(multiline && event.shiftKey)) {
      event.preventDefault();
      event.currentTarget.blur();
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      setDraft(value);
      requestAnimationFrame(() => (event.target as HTMLTextAreaElement).blur());
    }
  };
  return { draft, setDraft, commit, onKeyDown };
}

const INLINE_FIELD =
  "field-sizing-content w-full resize-none rounded-(--radius-6) bg-transparent outline-none hover:bg-(--bg-hover) focus:bg-transparent focus:shadow-[inset_0_0_0_1px_var(--color-brand-300)] read-only:hover:bg-transparent";

function EditableTitle({
  value,
  onSave,
}: {
  value: string;
  onSave?: (value: string) => Promise<unknown>;
}) {
  const edit = useInlineEdit(value, async (next) => {
    if (next && onSave) await onSave(next);
    else throw new Error("A title is required.");
  });
  return (
    <textarea
      aria-label="Title"
      rows={1}
      maxLength={200}
      readOnly={!onSave}
      value={edit.draft}
      onChange={(event) => edit.setDraft(event.target.value.replace(/\n/g, " "))}
      onBlur={edit.commit}
      onKeyDown={(event) => edit.onKeyDown(event)}
      className={`${INLINE_FIELD} -mx-1 min-w-0 flex-1 px-1 text-xl leading-7 font-semibold tracking-[-0.01em] text-(--text-primary)`}
    />
  );
}

/** A line of secondary text that edits in place, such as an area's vision. */
export function EditableLine({
  value,
  label,
  placeholder,
  maxLength,
  onSave,
}: {
  value: string | null;
  label: string;
  placeholder: string;
  maxLength: number;
  onSave: (value: string | null) => Promise<unknown>;
}) {
  const edit = useInlineEdit(value ?? "", (next) => onSave(next || null));
  return (
    <textarea
      aria-label={label}
      rows={1}
      maxLength={maxLength}
      placeholder={placeholder}
      value={edit.draft}
      onChange={(event) => edit.setDraft(event.target.value)}
      onBlur={edit.commit}
      onKeyDown={(event) => edit.onKeyDown(event, true)}
      className={`${INLINE_FIELD} -mx-1 -mt-1.5 px-1 type-body leading-[19px] text-(--text-secondary) placeholder:text-(--text-disabled)`}
    />
  );
}

// ---------- Markers ----------

const MARKER =
  "mt-[3px] grid size-[22px] shrink-0 place-items-center rounded-(--radius-6) [&_svg]:size-3.5";

/** The 22 px tile before the title, in the area's tint. */
export function Marker({ icon: Icon, solid }: { icon?: LucideIcon; solid?: boolean }) {
  return (
    <span
      aria-hidden
      className={`${MARKER} ${solid ? "bg-(--area-solid) text-white" : "bg-(--area-tint-active) text-(--area-solid)"}`}
    >
      {Icon ? (
        <Icon strokeWidth={2} />
      ) : (
        <span className="size-2.5 rounded-[3px] bg-(--area-solid)" />
      )}
    </span>
  );
}

/** A task's marker: a normal checkbox like in item cards. */
export function TaskMarker({
  done,
  title,
  onToggle,
}: {
  done: boolean;
  title: string;
  onToggle: () => void;
}) {
  return (
    <span className="mt-[2px] grid size-[22px] shrink-0 place-items-center">
      <EntityCheckbox
        checked={done}
        label={done ? `Mark ${title} not done` : `Mark ${title} done`}
        onChange={onToggle}
      />
    </span>
  );
}

// ---------- Chips ----------

// The chips and pickers are shared with New task.
export { Chip, type ChipTone, chipClass, MenuChip } from "../pickers/chips";
export { DateChip } from "../pickers/DatePicker";
