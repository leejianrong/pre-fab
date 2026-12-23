import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { spacingInsertions } from "../scripts/spacing.js";

const ROOT = path.join(import.meta.dirname, "..", "templates");

describe("template section spacing (PRE-83)", () => {
  it("is idempotent for every committed template: nothing left to insert", () => {
    for (const id of readdirSync(ROOT)) {
      const page = JSON.parse(readFileSync(path.join(ROOT, id, "pages", "home.json"), "utf8"));
      const blocks = [...page.blocks].sort((a, b) => a.order - b.order);
      expect(spacingInsertions(blocks), id).toEqual([]);
    }
  });

  it("separates a testimonial from the gallery above it", () => {
    expect(spacingInsertions([{ type: "nav" }, { type: "gallery" }, { type: "testimonial" }])).toEqual([[2, "lg"]]);
  });
});
