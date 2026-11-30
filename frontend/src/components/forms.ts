import type { KeyboardEvent } from "react";

/** Ctrl + Enter (⌘ + Enter on a Mac) submits a pop-up's form from any field in it. */
export function submitOnModEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
  event.preventDefault();
  event.currentTarget.requestSubmit();
}
