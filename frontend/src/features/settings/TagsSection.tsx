import { Button, Dropdown, Label, Popover } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Ellipsis, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  createTagMutation,
  deleteTagMutation,
  listTagsOptions,
  mergeTagMutation,
  updateTagMutation,
} from "../../client/@tanstack/react-query.gen";
import type { TagSummary } from "../../client/types.gen";
import { Scroll } from "../../components/Scroll";
import { errorMessage } from "../../errors";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { plural } from "../life-areas/overview/format";
import { AREA_PALETTES, areaDataAttribute } from "../life-areas/palette";
import { cleanTagName, matchTags, newTagName } from "../tags/tags";
import { SECONDARY_BUTTON } from "./controls";

const FIELD =
  "h-7 min-w-0 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 type-body text-(--text-primary) outline-none focus:border-(--color-brand-600) placeholder:text-(--text-tertiary)";

/** Settings › Tags: add a tag, and rename, recolor, merge or delete each one. */
export function TagsSection() {
  const tags = useQuery(listTagsOptions());
  const list = tags.data ?? [];
  return (
    <div className="flex flex-col">
      <NewTagRow tags={list} />
      {tags.isError ? (
        <p role="alert" className="py-2 type-meta text-(--text-danger)">
          Couldn't load the tags.
        </p>
      ) : list.length === 0 ? (
        <p className="py-2 type-meta text-(--text-tertiary)">
          No tags yet. Add one here, or from a task's Tags.
        </p>
      ) : (
        <ul aria-label="Tags" className="flex flex-col">
          {list.map((tag) => (
            <TagRow key={tag.id} tag={tag} tags={list} />
          ))}
        </ul>
      )}
    </div>
  );
}

function NewTagRow({ tags }: { tags: TagSummary[] }) {
  const [name, setName] = useState("");
  const create = useMutation(createTagMutation());
  const cleaned = newTagName(tags, name);
  const exists = cleanTagName(name) !== "" && cleaned === null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!cleaned) return;
    await create.mutateAsync({ body: { name: cleaned } });
    setName("");
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2 py-2.5">
      <input
        aria-label="New tag name"
        placeholder="New tag, such as deep-work"
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={`${FIELD} flex-1`}
      />
      <Button type="submit" className={SECONDARY_BUTTON} isDisabled={!cleaned || create.isPending}>
        <Plus aria-hidden />
        Add tag
      </Button>
      {exists && <span className="type-meta text-(--text-tertiary)">Already a tag</span>}
      {create.isError && (
        <span role="alert" className="type-meta text-(--text-danger)">
          Couldn't add it.
        </span>
      )}
    </form>
  );
}

type Dialog = { kind: "delete" } | { kind: "merge"; into: TagSummary } | null;

function usage(tag: TagSummary): string {
  const parts = [plural(tag.task_count, "task")];
  if (tag.event_count > 0) parts.push(plural(tag.event_count, "event"));
  return parts.join(" · ");
}

function TagRow({ tag, tags }: { tag: TagSummary; tags: TagSummary[] }) {
  const [renaming, setRenaming] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const update = useMutation(updateTagMutation());
  const remove = useMutation(deleteTagMutation());
  const merge = useMutation(mergeTagMutation());
  const show = useChangeToast((state) => state.show);
  const path = { tag_id: tag.id };

  const rename = (value: string) => {
    setRenaming(false);
    const name = cleanTagName(value);
    if (name && name !== tag.name) update.mutate({ path, body: { name } });
  };

  return (
    <li className="flex min-h-11 items-center gap-2.5 border-t border-(--border-default)/50 py-1.5">
      <ColorMenu tag={tag} onChange={(color) => update.mutate({ path, body: { color } })} />
      <div className="flex min-w-0 flex-1 flex-col">
        {renaming ? (
          <input
            // biome-ignore lint/a11y/noAutofocus: renaming starts typing at once
            autoFocus
            aria-label={`Rename #${tag.name}`}
            defaultValue={tag.name}
            onBlur={(event) => rename(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") rename(event.currentTarget.value);
              if (event.key === "Escape") setRenaming(false);
            }}
            className={`${FIELD} max-w-[260px]`}
          />
        ) : (
          <span className="truncate type-body font-medium text-(--text-primary)">#{tag.name}</span>
        )}
      </div>
      <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">{usage(tag)}</span>
      <MergePopover
        tag={tag}
        tags={tags}
        isOpen={mergeOpen}
        onOpenChange={setMergeOpen}
        onPick={(into) => {
          setMergeOpen(false);
          setDialog({ kind: "merge", into });
        }}
      />
      <Dropdown>
        <Button
          isIconOnly
          variant="ghost"
          aria-label={`More for #${tag.name}`}
          className="size-6 min-w-0 rounded-(--radius-6) text-(--text-tertiary) hover:bg-(--bg-hover) hover:text-(--text-primary) [&_svg]:size-3.5"
        >
          <Ellipsis aria-hidden />
        </Button>
        <Dropdown.Popover placement="bottom end" className="min-w-[180px]">
          <Dropdown.Menu
            aria-label={`#${tag.name}`}
            onAction={(key) => {
              if (key === "rename") setRenaming(true);
              if (key === "merge") setMergeOpen(true);
              if (key === "delete") setDialog({ kind: "delete" });
            }}
          >
            <Dropdown.Item id="rename" textValue="Rename">
              <Label>Rename</Label>
            </Dropdown.Item>
            <Dropdown.Item id="merge" textValue="Merge into" isDisabled={tags.length < 2}>
              <Label>Merge into…</Label>
            </Dropdown.Item>
            <Dropdown.Item id="delete" textValue="Delete" variant="danger">
              <Label>Delete</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
      {(update.isError || remove.isError || merge.isError) && (
        <span role="alert" className="type-meta text-(--text-danger)">
          {errorMessage(update.error ?? remove.error ?? merge.error)}
        </span>
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={`Delete “#${tag.name}”?`}
          action="Delete tag"
          tone="purge"
          groups={[]}
          blocked={undefined}
          onConfirm={async () => {
            await remove.mutateAsync({ path });
            show(`Deleted #${tag.name}`, null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "merge" && (
        <ConfirmDialog
          title={`Merge “#${tag.name}” into “#${dialog.into.name}”?`}
          action="Merge tags"
          tone="purge"
          groups={[]}
          choice={
            <p className="type-body text-(--text-secondary)">
              {usage(tag)} with #{tag.name} will have #{dialog.into.name} instead, and #{tag.name}{" "}
              will be deleted.
            </p>
          }
          onConfirm={async () => {
            await merge.mutateAsync({ path, body: { into_tag_id: dialog.into.id } });
            show(`Merged #${tag.name} into #${dialog.into.name}`, null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </li>
  );
}

/** The colour dot; opens the palette (and No colour, for neutral grey). */
function ColorMenu({
  tag,
  onChange,
}: {
  tag: TagSummary;
  onChange: (color: string | null) => void;
}) {
  return (
    <Dropdown>
      <Button
        aria-label={`Colour of #${tag.name}`}
        className="grid size-6 min-w-0 place-items-center rounded-(--radius-6) bg-transparent p-0 hover:bg-(--bg-hover)"
      >
        <span
          aria-hidden
          data-area={areaDataAttribute(tag.color)}
          className="size-3 rounded-full bg-(--area-solid)"
        />
      </Button>
      <Dropdown.Popover placement="bottom start" className="max-h-80 min-w-[180px]">
        <Dropdown.Menu
          aria-label="Colour"
          selectionMode="single"
          selectedKeys={[tag.color ?? "none"]}
          onAction={(key) => onChange(key === "none" ? null : String(key))}
        >
          {[{ key: "none", name: "No colour" }, ...AREA_PALETTES].map((palette) => (
            <Dropdown.Item key={palette.key} id={palette.key} textValue={palette.name}>
              <span
                aria-hidden
                data-area={areaDataAttribute(palette.key)}
                className="size-3 shrink-0 rounded-full bg-(--area-solid)"
              />
              <Label>{palette.name}</Label>
              <Dropdown.ItemIndicator className="ml-auto text-(--color-brand-600)" />
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Merge into…: find the tag to merge into. Opened from the row's ⋯ menu. */
function MergePopover({
  tag,
  tags,
  isOpen,
  onOpenChange,
  onPick,
}: {
  tag: TagSummary;
  tags: TagSummary[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (into: TagSummary) => void;
}) {
  const [query, setQuery] = useState("");
  const others = matchTags(
    tags.filter((other) => other.id !== tag.id),
    query,
  );
  return (
    <Popover isOpen={isOpen} onOpenChange={onOpenChange}>
      {/* The anchor; the menu opens the popover. */}
      <Popover.Trigger aria-label={`Merge #${tag.name} into another tag`} className="h-0 w-0" />
      <Popover.Content
        placement="bottom end"
        style={{ width: 240 }}
        className="rounded-[10px] border border-(--border-default) p-0"
      >
        <Popover.Dialog aria-label="Merge into" className="flex flex-col gap-1 p-1.5 outline-none">
          <input
            autoFocus
            aria-label="Find a tag"
            placeholder={`Merge #${tag.name} into…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={FIELD}
          />
          <Scroll className="flex max-h-56 flex-col">
            {others.map((other) => (
              <button
                key={other.id}
                type="button"
                onClick={() => onPick(other)}
                className="flex h-8 items-center gap-2 rounded-(--radius-6) px-2 text-left type-body text-(--text-primary) outline-none hover:bg-(--bg-hover) focus-visible:bg-(--bg-hover)"
              >
                <span
                  aria-hidden
                  data-area={areaDataAttribute(other.color)}
                  className="size-2.5 shrink-0 rounded-full bg-(--area-solid)"
                />
                <span className="truncate">#{other.name}</span>
              </button>
            ))}
            {others.length === 0 && (
              <p className="px-2 py-1.5 type-meta text-(--text-tertiary)">No other tags.</p>
            )}
          </Scroll>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
