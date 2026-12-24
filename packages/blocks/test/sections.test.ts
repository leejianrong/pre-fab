import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { blockComponents, blockSchemaRegistry } from "../src/registry.js";
import { SECTION_PRESETS, getSectionPreset, instantiateSection } from "../src/sections.js";

describe("section presets (PRE-81)", () => {
  it("has unique ids and at least one block each", () => {
    const ids = SECTION_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of SECTION_PRESETS) expect(preset.blocks.length).toBeGreaterThan(0);
  });

  for (const preset of SECTION_PRESETS) {
    describe(preset.id, () => {
      it("uses only registered block types whose props pass the block's own schema", () => {
        for (const block of preset.blocks) {
          const definition = blockSchemaRegistry.get(block.type);
          expect(definition, `${preset.id}: unknown block type ${block.type}`).toBeDefined();
          const parsed = definition!.propsSchema.safeParse(block.props);
          expect(parsed.success, `${preset.id}/${block.type}: ${parsed.success ? "" : parsed.error.message}`).toBe(true);
        }
      });

      it("server-renders with no raw colour or pixel value (SSR-safe, invariant 2)", () => {
        for (const block of preset.blocks) {
          const Component = blockComponents[block.type]!;
          const html = renderToStaticMarkup(createElement(Component, block.props));
          expect(html).toContain(`data-pf-block-type="${block.type}"`);
          expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        }
      });
    });
  }

  it("instantiateSection gives every block a fresh id and clones props", () => {
    const preset = getSectionPreset("features-three")!;
    let n = 0;
    const first = instantiateSection(preset, () => `id-${n++}`);
    const second = instantiateSection(preset, () => `id-${n++}`);
    expect(first.map((b) => b.id)).toEqual(["id-0", "id-1", "id-2"]);
    expect(second[0]!.id).toBe("id-3");
    (first[2]!.props.cards as Array<{ title: string }>)[0]!.title = "changed";
    expect((preset.blocks[2]!.props.cards as Array<{ title: string }>)[0]!.title).toBe("Made for you");
  });

  it("getSectionPreset returns undefined for an unknown id", () => {
    expect(getSectionPreset("nope")).toBeUndefined();
  });
});
