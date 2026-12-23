import { describe, expect, it } from "vitest";
import { checklistProgress } from "../src/first-run-checklist.js";

const hero = (heading: string) => ({ type: "hero", props: { id: "x", heading } });
const initial = { content: [hero("Hi")] };

describe("checklistProgress (PRE-85)", () => {
  it("is all false before any change, with publish tracked separately", () => {
    expect(checklistProgress(initial, null, false)).toEqual({ edited: false, addedSection: false, published: false });
    expect(checklistProgress(initial, initial, true).published).toBe(true);
  });
  it("detects a text edit on an existing block, ignoring minted ids", () => {
    const cur = { content: [{ type: "hero", props: { id: "other", heading: "Hello" } }] };
    expect(checklistProgress(initial, cur, false)).toMatchObject({ edited: true, addedSection: false });
    expect(checklistProgress(initial, { content: [{ type: "hero", props: { id: "other", heading: "Hi" } }] }, false).edited).toBe(false);
  });
  it("detects an added section without calling it an edit", () => {
    const cur = { content: [hero("Hi"), { type: "faq", props: { id: "y" } }] };
    expect(checklistProgress(initial, cur, false)).toMatchObject({ edited: false, addedSection: true });
  });
});
