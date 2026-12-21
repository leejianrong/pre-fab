import { describe, expect, it } from "vitest";
import { sectionInsertIndex } from "../src/section-insert.js";

describe("sectionInsertIndex", () => {
  it("goes right after the selected block", () => {
    expect(sectionInsertIndex(["nav", "hero", "footer"], 1)).toBe(2);
    expect(sectionInsertIndex(["nav", "hero", "footer"], 2)).toBe(3);
  });

  it("with no selection, lands before a trailing footer", () => {
    expect(sectionInsertIndex(["nav", "hero", "footer"], null)).toBe(2);
  });

  it("with no selection and no footer, appends", () => {
    expect(sectionInsertIndex(["nav", "hero"], null)).toBe(2);
    expect(sectionInsertIndex([], null)).toBe(0);
  });

  it("ignores a stale out-of-range selection", () => {
    expect(sectionInsertIndex(["nav", "footer"], 9)).toBe(1);
  });
});
