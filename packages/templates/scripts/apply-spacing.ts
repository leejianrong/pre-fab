// One-off/idempotent: apply spacing.ts to the committed template JSON without
// regenerating (generate.ts re-mints every ULID, which is noisy to review).
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newUlid } from "@prefab/schema";
import { spacingInsertions } from "./spacing.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates");
for (const id of await readdir(ROOT, { withFileTypes: true }).then((e) => e.filter((x) => x.isDirectory()).map((x) => x.name))) {
  const file = path.join(ROOT, id, "pages", "home.json");
  const page = JSON.parse(await readFile(file, "utf8"));
  const blocks = page.blocks as Array<{ id: string; type: string; order: number; [k: string]: unknown }>;
  const ins = spacingInsertions(blocks);
  for (const [i, height] of ins) {
    blocks.push({
      id: newUlid(), type: "spacer", parent: null, order: blocks[i]!.order - 500,
      schemaVersion: 1, props: { height }, responsive: {},
    });
  }
  blocks.sort((a, b) => a.order - b.order);
  await writeFile(file, `${JSON.stringify(page, null, 2)}\n`, "utf8");
  console.log(id, `+${ins.length}`);
}
