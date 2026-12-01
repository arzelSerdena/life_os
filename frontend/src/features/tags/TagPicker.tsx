import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Hash, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { createTagMutation, listTagsOptions } from "../../client/@tanstack/react-query.gen";
import type { TagRead } from "../../client/types.gen";
import { Scroll } from "../../components/Scroll";
import { areaDataAttribute } from "../life-areas/palette";
import { type ChipTone, PopoverChip } from "../pickers/chips";
import { TagPill } from "./TagPills";
import { MAX_ITEM_TAGS, matchTags, newTagName } from "./tags";

/**
 * Picks an item's tags: type to find one (`#` optional), click or Enter to add or take it
 * off, and Enter on a new name creates the tag. The item's tags are `selected`; each change
 * sends the whole new set.
 */
export function TagPickerPanel({
  selected,
  onChange,
}: {
  selected: readonly TagRead[];
  onChange: (tagIds: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const all = useQuery(listTagsOptions()).data ?? [];
  const create = useMutation(createTagMutation());
  // Shown at once, before the item comes back from the server.
  const [selectedIds, setSelectedIds] = useState(() => selected.map((tag) => tag.id));
  const savedIds = selected.map((tag) => tag.id).join(",");
  useEffect(() => setSelectedIds(savedIds ? savedIds.split(",") : []), [savedIds]);
  const change = (ids: string[]) => {
    setSelectedIds(ids);
    onChange(ids);
  };
  const matches = matchTags(all, query);
  const name = newTagName(all, query);
  const full = selectedIds.length >= MAX_ITEM_TAGS;

  const toggle = (id: string) => {
    if (selectedIds.includes(id)) change(selectedIds.filter((tagId) => tagId !== id));
    else if (!full) change([...selectedIds, id]);
  };
  const createAndAdd = async (tagName: string) => {
    const tag = await create.mutateAsync({ body: { name: tagName } });
    setQuery("");
    if (!full) change([...selectedIds, tag.id]);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const first = matches[0];
    if (first && first.name.toLowerCase() === query.trim().replace(/^#+/, "").toLowerCase()) {
      toggle(first.id);
      setQuery("");
    } else if (name) void createAndAdd(name);
    else if (first) toggle(first.id);
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex h-8 items-center gap-1.5 rounded-(--radius-6) border border-(--border-default) px-2 focus-within:border-(--color-brand-600)">
        <Hash aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" strokeWidth={2} />
        <input
          // biome-ignore lint/a11y/noAutofocus: the picker opens to type a tag
          autoFocus
          aria-label="Find or create a tag"
          placeholder="Find or create a tag"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          spellCheck={false}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent type-body text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
        />
      </div>
      <Scroll className="flex max-h-60 flex-col">
        <ul aria-label="Tags" className="flex flex-col">
          {matches.map((tag) => {
            const on = selectedIds.includes(tag.id);
            return (
              <li key={tag.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  disabled={!on && full}
                  onClick={() => toggle(tag.id)}
                  className="flex h-8 w-full items-center gap-2 rounded-(--radius-6) px-2 text-left type-body text-(--text-primary) outline-none hover:bg-(--bg-hover) focus-visible:bg-(--bg-hover) disabled:opacity-50"
                >
                  <span
                    aria-hidden
                    data-area={areaDataAttribute(tag.color)}
                    className="size-2.5 shrink-0 rounded-full bg-(--area-solid)"
                  />
                  <span className="min-w-0 flex-1 truncate">#{tag.name}</span>
                  {on && (
                    <Check
                      aria-hidden
                      className="size-3.5 shrink-0 text-(--color-brand-600)"
                      strokeWidth={2.5}
                    />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {name && (
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => void createAndAdd(name)}
            className="flex h-8 w-full items-center gap-2 rounded-(--radius-6) px-2 text-left type-body text-(--text-secondary) outline-none hover:bg-(--bg-hover) focus-visible:bg-(--bg-hover)"
          >
            <Plus aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
            <span className="min-w-0 truncate">
              Create <span className="font-medium text-(--text-primary)">#{name}</span>
            </span>
          </button>
        )}
        {matches.length === 0 && !name && (
          <p className="px-2 py-1.5 type-meta text-(--text-tertiary)">No tags yet. Type a name.</p>
        )}
      </Scroll>
      {create.isError && (
        <p role="alert" className="px-2 type-meta text-(--text-danger)">
          Couldn't create the tag. Try again.
        </p>
      )}
      {full && (
        <p className="px-2 type-meta text-(--text-tertiary)">
          {MAX_ITEM_TAGS} tags at most per item.
        </p>
      )}
    </div>
  );
}

/** A property chip showing an item's tags, opening the tag picker. */
export function TagsChip({
  tags,
  onChange,
  tone,
}: {
  tags: readonly TagRead[];
  onChange: (tagIds: string[]) => void;
  tone?: ChipTone;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverChip
      icon={tags.length === 0 ? Hash : undefined}
      tone={tone ?? (tags.length === 0 ? "ghost" : "default")}
      label={tags.length === 0 ? "Tags" : `Tags: ${tags.map((tag) => `#${tag.name}`).join(", ")}`}
      isOpen={open}
      onOpenChange={setOpen}
      width={260}
      chip={
        tags.length === 0 ? (
          "Add tags"
        ) : (
          <span className="inline-flex min-w-0 items-center gap-1">
            {tags.slice(0, 3).map((tag) => (
              <TagPill key={tag.id} tag={tag} />
            ))}
            {tags.length > 3 && <span className="type-tag">+{tags.length - 3}</span>}
          </span>
        )
      }
    >
      <TagPickerPanel selected={tags} onChange={onChange} />
    </PopoverChip>
  );
}
