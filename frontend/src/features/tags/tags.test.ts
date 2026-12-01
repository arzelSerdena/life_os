import { describe, expect, it } from "vitest";
import { cardTags, cleanTagName, matchTags, newTagName, toggleTag } from "./tags";

const tag = (name: string, id = name) => ({ id, name, color: null });

describe("cleanTagName", () => {
  it("drops a leading # and turns spaces, commas and # into hyphens", () => {
    expect(cleanTagName("  #deep work ")).toBe("deep-work");
    expect(cleanTagName("a,b#c")).toBe("a-b-c");
    expect(cleanTagName("#")).toBe("");
    expect(cleanTagName("x".repeat(50))).toHaveLength(40);
  });
});

describe("matchTags", () => {
  it("puts names starting with the query first, ignoring case and #", () => {
    const tags = [tag("homework"), tag("Work"), tag("errands")];
    expect(matchTags(tags, "#wor").map((t) => t.name)).toEqual(["Work", "homework"]);
    expect(matchTags(tags, "").map((t) => t.name)).toEqual(["errands", "homework", "Work"]);
  });
});

describe("newTagName", () => {
  it("is the cleaned name unless a tag has it already, whatever its case", () => {
    expect(newTagName([tag("Work")], "work")).toBeNull();
    expect(newTagName([tag("Work")], "deep work")).toBe("deep-work");
    expect(newTagName([], "  ")).toBeNull();
  });
});

describe("cardTags and toggleTag", () => {
  it("shows two tags then +N, and toggles one id", () => {
    expect(cardTags(["a", "b", "c", "d"])).toEqual({ shown: ["a", "b"], more: 2 });
    expect(cardTags(["a"])).toEqual({ shown: ["a"], more: 0 });
    expect(toggleTag([tag("a"), tag("b")], "a")).toEqual(["b"]);
    expect(toggleTag([tag("a")], "b")).toEqual(["a", "b"]);
  });
});
