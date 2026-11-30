import { useEffect, useState } from "react";

/** The three window sizes the shell lays out for. */
export type LayoutTier = "wide" | "laptop" | "mobile";

export const MOBILE_QUERY = "(max-width: 767px)";
export const LAPTOP_QUERY = "(max-width: 1279px)";

function matches(query: string): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(query).matches
    : false;
}

/** The current tier: wide (≥ 1280 px), laptop / split screen (768–1279 px) or mobile (< 768 px). */
export function currentTier(): LayoutTier {
  if (matches(MOBILE_QUERY)) return "mobile";
  if (matches(LAPTOP_QUERY)) return "laptop";
  return "wide";
}

/** The layout tier, following window resizes. */
export function useLayoutTier(): LayoutTier {
  const [tier, setTier] = useState<LayoutTier>(currentTier);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const update = () => setTier(currentTier());
    const queries = [MOBILE_QUERY, LAPTOP_QUERY].map((query) => window.matchMedia(query));
    for (const query of queries) query.addEventListener?.("change", update);
    update();
    return () => {
      for (const query of queries) query.removeEventListener?.("change", update);
    };
  }, []);
  return tier;
}
