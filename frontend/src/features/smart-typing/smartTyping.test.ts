import { describe, expect, it } from "vitest";
import {
  type ActiveWord,
  activeWord,
  applySuggestion,
  findTokens,
  keepKey,
  matchProject,
  type SmartContext,
  stripTokens,
  suggestions,
  tokenEndingAt,
  tokenValues,
} from "./smartTyping";

const TODAY = "2026-11-16"; // a Monday

const context: SmartContext = {
  today: TODAY,
  tags: [
    { id: "t1", name: "Errands" },
    { id: "t2", name: "deep-work" },
  ],
  projects: [
    { id: "p1", title: "Home reno", life_area_id: "a1" },
    { id: "p2", title: "Home office", life_area_id: "a1" },
    { id: "p3", title: "Taxes", life_area_id: null },
  ],
};

/** The word being typed, which the test expects there to be. */
function typing(text: string, caret: number): ActiveWord {
  const word = activeWord(text, caret);
  if (!word) throw new Error(`No word at ${caret} in "${text}"`);
  return word;
}

function read(text: string, kept?: Set<string>) {
  const tokens = findTokens(text, context, kept);
  return { tokens, title: stripTokens(text, tokens), ...tokenValues(tokens) };
}

describe("findTokens", () => {
  it("reads a tag, a date, a priority and a project out of the title", () => {
    const result = read("Buy paint #errands @fri !h +home-reno");

    expect(result.title).toBe("Buy paint");
    expect(result.tagIds).toEqual(["t1"]);
    expect(result.date).toBe("2026-11-20");
    expect(result.priority).toBe("high");
    expect(result.project?.id).toBe("p1");
    expect(result.tokens.map((t) => t.label)).toEqual(["#Errands", "Friday", "High", "Home reno"]);
  });

  it("knows the date words", () => {
    expect(read("x @today").date).toBe(TODAY);
    expect(read("x @tomorrow").date).toBe("2026-11-17");
    expect(read("x @tom").date).toBe("2026-11-17");
    expect(read("x @mon").date).toBe(TODAY);
    expect(read("x @2026-12-24").date).toBe("2026-12-24");
    expect(read("x @+3d").date).toBe("2026-11-19");
    expect(read("x @someday").date).toBeUndefined();
  });

  it("knows the priority words and leaves others as text", () => {
    expect(read("x !1").priority).toBe("high");
    expect(read("x !med").priority).toBe("medium");
    expect(read("x !LOW").priority).toBe("low");
    expect(read("Wow !great").title).toBe("Wow !great");
  });

  it("makes a new tag from an unknown name, matching existing ones whatever their case", () => {
    const result = read("Plan #Deep-Work #trip-2027 #TRIP-2027");

    expect(result.tagIds).toEqual(["t2"]);
    expect(result.newTags).toEqual(["trip-2027"]);
    expect(result.title).toBe("Plan");
  });

  it("only reads a token at the start of a word", () => {
    const result = read("Email bob@example.com about C#");

    expect(result.tokens).toEqual([]);
    expect(result.title).toBe("Email bob@example.com about C#");
  });

  it("lets the last date, priority and project win, leaving earlier ones as text", () => {
    const result = read("Call @mon !low @tue !high");

    expect(result.date).toBe("2026-11-17");
    expect(result.priority).toBe("high");
    expect(result.title).toBe("Call @mon !low");
  });

  it("never reads a token kept as text", () => {
    const kept = new Set([keepKey({ kind: "tag", raw: "#errands" })]);

    const result = read("Pick up #errands !m", kept);

    expect(result.title).toBe("Pick up #errands");
    expect(result.priority).toBe("medium");
  });

  it("leaves a title of nothing but tokens empty", () => {
    expect(read("#errands @today").title).toBe("");
  });
});

describe("matchProject", () => {
  it("takes a whole name, or the start of only one", () => {
    expect(matchProject(context.projects, "taxes")?.id).toBe("p3");
    expect(matchProject(context.projects, "tax")?.id).toBe("p3");
    expect(matchProject(context.projects, "home")).toBeUndefined(); // two start with it
    expect(matchProject(context.projects, "home-o")?.id).toBe("p2");
    expect(matchProject(context.projects, "t")).toBeUndefined(); // too short
  });
});

describe("tokenEndingAt", () => {
  it("finds the token the caret is right after", () => {
    const tokens = findTokens("Buy #errands now", context);

    expect(tokenEndingAt(tokens, 12)?.raw).toBe("#errands");
    expect(tokenEndingAt(tokens, 13)).toBeNull();
  });
});

describe("suggestions", () => {
  it("offers matching tags while a # word is typed, and to create a new one", () => {
    const word = activeWord("Buy #er", 7);

    expect(word).toEqual({ kind: "tag", start: 4, query: "er" });
    expect(suggestions(typing("Buy #er", 7), context).map((s) => s.label)).toEqual([
      "#Errands",
      "Create #er",
    ]);
  });

  it("offers projects for a + word, those starting with it first", () => {
    const word = typing("Paint +off", 10);

    expect(suggestions(word, context).map((s) => s.label)).toEqual(["Home office"]);
    expect(suggestions(typing("x +h", 4), context).map((s) => s.insert)).toEqual([
      "+home-office",
      "+home-reno",
    ]);
  });

  it("offers nothing away from a # or + word", () => {
    expect(activeWord("Buy milk", 8)).toBeNull();
    expect(activeWord("Buy #er now", 6)).toBeNull(); // the caret is inside the word
  });

  it("replaces the word with the choice and a space", () => {
    const word = typing("Buy #er later", 7);

    expect(
      applySuggestion("Buy #er later", word, 7, { key: "t1", label: "", insert: "#Errands" }),
    ).toEqual({ text: "Buy #Errands later", caret: 13 });
  });
});
