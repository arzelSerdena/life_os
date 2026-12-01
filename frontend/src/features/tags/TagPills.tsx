import type { TagRead } from "../../client/types.gen";
import { areaDataAttribute } from "../life-areas/palette";
import { cardTags, MAX_CARD_TAGS } from "./tags";

const PILL =
  "inline-flex h-(--pill-height) min-w-0 shrink-0 items-center rounded-(--pill-radius) px-(--pill-pad-x) type-tag text-(--pill-neutral-text)";

/** One tag: a muted pill tinted with its colour (neutral grey without one). Text stays neutral. */
export function TagPill({ tag }: { tag: Pick<TagRead, "name" | "color"> }) {
  return (
    <span
      data-area={areaDataAttribute(tag.color)}
      title={`#${tag.name}`}
      className={`${PILL} max-w-[120px] bg-(--pill-area-bg)`}
    >
      <span className="truncate">#{tag.name}</span>
    </span>
  );
}

/** An item's tags: the first `max` as pills, the rest as `+N`. Nothing without tags. */
export function TagPills({
  tags,
  max = MAX_CARD_TAGS,
  className = "",
}: {
  tags: readonly TagRead[];
  max?: number;
  className?: string;
}) {
  if (tags.length === 0) return null;
  const { shown, more } = cardTags(tags, max);
  return (
    <ul aria-label="Tags" className={`inline-flex min-w-0 items-center gap-1 ${className}`}>
      {shown.map((tag) => (
        <li key={tag.id} className="inline-flex min-w-0">
          <TagPill tag={tag} />
        </li>
      ))}
      {more > 0 && (
        <li
          title={tags
            .slice(max)
            .map((tag) => `#${tag.name}`)
            .join(" ")}
          className={`${PILL} bg-(--pill-neutral-bg)`}
        >
          +{more}
        </li>
      )}
    </ul>
  );
}
