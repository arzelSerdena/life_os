import { AtSign, Flag, Folder, Hash, type LucideIcon, X } from "lucide-react";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  activeWord,
  applySuggestion,
  type SmartContext,
  type SmartToken,
  type Suggestion,
  suggestions as suggestionsFor,
  type TokenKind,
  tokenEndingAt,
} from "./smartTyping";

const ICONS: Record<TokenKind, LucideIcon> = {
  tag: Hash,
  date: AtSign,
  priority: Flag,
  project: Folder,
};

const KIND_NAMES: Record<TokenKind, string> = {
  tag: "Tag",
  date: "Date",
  priority: "Priority",
  project: "Project",
};

/** How a token is tinted in the title: an accent wash; a high priority in red. */
function markClass(token: SmartToken): string {
  return token.priority === "high"
    ? "rounded-[3px] bg-(--color-negative-100) text-(--text-danger) shadow-[0_0_0_1px_var(--color-negative-100)]"
    : "rounded-[3px] bg-(--accent-subtle) text-(--accent-text) shadow-[0_0_0_1px_var(--accent-subtle)]";
}

/**
 * A quick-capture title with Smart Typing: `#tag`, `@date`, `!priority` and `+project`
 * tokens are tinted as they are typed, and listed below with what they set. A token's ×
 * (or Backspace right after it) keeps it as text instead. Typing a `#` or `+` word offers
 * matching tags or projects (↑ ↓ to choose, Enter or Tab to take one, Esc to close).
 *
 * The text is drawn by a mirror behind a transparent input, so the caret, selection and
 * typing stay the browser's own.
 */
export function SmartTitleInput({
  label,
  value,
  onChange,
  tokens,
  context,
  onKeep,
  placeholder,
  autoFocus,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  tokens: readonly SmartToken[];
  context: SmartContext;
  onKeep: (token: SmartToken) => void;
  placeholder?: string;
  autoFocus?: boolean;
  maxLength?: number;
}) {
  const id = useId();
  const listId = `${id}-suggestions`;
  const input = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(value.length);
  const [highlight, setHighlight] = useState(0);
  const [closedAt, setClosedAt] = useState<string | null>(null);
  // Where the caret was after typing into a token: Backspace there deletes a letter, as
  // usual. Anywhere else at a token's end it keeps the token as text.
  const typingAt = useRef<number | null>(null);
  const pendingCaret = useRef<number | null>(null);

  const word = activeWord(value, caret);
  const wordKey = word ? `${word.start}:${value}` : null;
  const options = word && wordKey !== closedAt ? suggestionsFor(word, context) : [];
  const isOpen = options.length > 0;
  const active = Math.min(highlight, Math.max(0, options.length - 1));

  // The mirror scrolls with the input when the title is longer than the field.
  useLayoutEffect(() => {
    if (mirror.current && input.current) mirror.current.scrollLeft = input.current.scrollLeft;
  });
  useLayoutEffect(() => {
    if (pendingCaret.current === null || !input.current) return;
    input.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });
  // A new word starts with its first suggestion highlighted.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the word changes
  useEffect(() => setHighlight(0), [word?.start, word?.kind]);

  const readCaret = () => setCaret(input.current?.selectionStart ?? value.length);

  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const native = event.nativeEvent as InputEvent;
    const next = event.target.selectionStart ?? event.target.value.length;
    const before = caret;
    if (native.inputType === "insertText" && native.data && !/\s/.test(native.data)) {
      typingAt.current = next;
    } else if (native.inputType === "deleteContentBackward" && typingAt.current === before) {
      typingAt.current = next;
    } else {
      typingAt.current = null;
    }
    setCaret(next);
    onChange(event.target.value);
  };

  const take = (suggestion: Suggestion) => {
    if (!word) return;
    const result = applySuggestion(value, word, caret, suggestion);
    typingAt.current = null;
    pendingCaret.current = result.caret;
    setCaret(result.caret);
    onChange(result.text);
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight((active + step + options.length) % options.length);
        return;
      }
      if ((event.key === "Enter" && !event.metaKey && !event.ctrlKey) || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        take(options[active]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setClosedAt(wordKey);
        return;
      }
    }
    if (event.key === "Backspace" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const target = event.currentTarget;
      const at = target.selectionStart ?? 0;
      if (at !== target.selectionEnd || at === typingAt.current) return;
      const token = tokenEndingAt(tokens, at);
      if (token) {
        event.preventDefault();
        onKeep(token);
      }
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs leading-4 font-semibold text-(--text-primary)">
        {label}
      </label>
      <div className="relative">
        <div className="relative h-8 rounded-(--field-radius) border border-(--field-border) bg-(--field-background) focus-within:border-(--focus-ring) focus-within:ring-2 focus-within:ring-(--focus-ring)/30">
          <div
            ref={mirror}
            aria-hidden
            className="pointer-events-none absolute inset-0 overflow-hidden px-3 leading-[30px] whitespace-pre type-body text-(--text-primary)"
          >
            <Highlighted text={value} tokens={tokens} />
          </div>
          <input
            ref={input}
            id={id}
            name="title"
            // biome-ignore lint/a11y/noAutofocus: New task opens to type its title
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck
            aria-describedby={isOpen ? `${listId}-status` : undefined}
            placeholder={placeholder}
            maxLength={maxLength}
            value={value}
            onChange={change}
            onKeyDown={keyDown}
            onSelect={() => {
              const at = input.current?.selectionStart ?? null;
              if (at !== typingAt.current) typingAt.current = null;
              readCaret();
            }}
            onScroll={() => {
              if (mirror.current && input.current) {
                mirror.current.scrollLeft = input.current.scrollLeft;
              }
            }}
            onBlur={() => setClosedAt(wordKey)}
            onFocus={() => setClosedAt(null)}
            className="relative h-full w-full bg-transparent px-3 type-body text-transparent caret-(--text-primary) outline-none placeholder:text-(--field-placeholder) selection:bg-(--accent-subtle)/60"
          />
        </div>
        {/* The keys stay in the title: ↑ ↓ choose and Enter or Tab takes, as announced. */}
        <p id={`${listId}-status`} aria-live="polite" className="sr-only">
          {isOpen
            ? `${options.length} suggestions. ${options[active]?.label}, press Enter to use it.`
            : ""}
        </p>
        {isOpen && (
          <ul
            id={listId}
            aria-label={word?.kind === "tag" ? "Tag suggestions" : "Project suggestions"}
            className="absolute top-[calc(100%+4px)] left-0 z-20 w-64 max-w-full rounded-(--radius-8) border border-(--border-default) bg-(--bg-surface) p-1 shadow-(--effect-overlay)"
          >
            {options.map((option, index) => (
              <li key={option.key}>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-current={index === active}
                  // Keeps the title focused, so the caret stays where it was.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => take(option)}
                  onMouseEnter={() => setHighlight(index)}
                  className={`flex h-7 w-full items-center gap-2 truncate rounded-(--radius-6) px-2 text-left type-body outline-none ${
                    index === active ? "bg-(--bg-hover)" : ""
                  } ${option.isNew ? "text-(--text-secondary)" : "text-(--text-primary)"}`}
                >
                  {word?.kind === "project" && (
                    <Folder aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" />
                  )}
                  <span className="truncate">{option.label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {tokens.length > 0 && (
        <ul aria-label="Smart Typing" className="flex flex-wrap gap-1">
          {tokens.map((token) => (
            <TokenChip key={`${token.start}-${token.raw}`} token={token} onKeep={onKeep} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Highlighted({ text, tokens }: { text: string; tokens: readonly SmartToken[] }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const token of tokens) {
    parts.push(text.slice(from, token.start));
    parts.push(
      <mark key={token.start} className={markClass(token)}>
        {text.slice(token.start, token.end)}
      </mark>,
    );
    from = token.end;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

/** What one token sets, with × to keep it as text. */
function TokenChip({ token, onKeep }: { token: SmartToken; onKeep: (t: SmartToken) => void }) {
  const Icon = ICONS[token.kind];
  return (
    <li className="inline-flex h-6 items-center gap-1 rounded-(--radius-6) bg-(--accent-subtle) pr-0.5 pl-2 type-meta text-(--accent-text)">
      <Icon aria-hidden className="size-3 shrink-0" strokeWidth={2} />
      <span className="sr-only">{KIND_NAMES[token.kind]}: </span>
      {token.newTag ? `New tag #${token.newTag}` : token.label}
      <button
        type="button"
        aria-label={`Keep ${token.raw} as text`}
        title="Keep as text"
        onClick={() => onKeep(token)}
        className="grid size-5 place-items-center rounded-[4px] outline-none hover:bg-(--bg-hover) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
      >
        <X aria-hidden className="size-3" strokeWidth={2} />
      </button>
    </li>
  );
}
