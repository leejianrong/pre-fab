import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newUlid, DEFAULT_THEME_TOKENS, type PageDocument, type PageSeo } from "@prefab/schema";
import { buildSiteBundle } from "../src/build.js";

// PRE-82: a page's seo settings reach the published <head>.
let bundleStoreDir: string;
afterEach(async () => {
  if (bundleStoreDir) await rm(bundleStoreDir, { recursive: true, force: true });
});

async function publishHome(seo: PageSeo | undefined): Promise<string> {
  bundleStoreDir = await mkdtemp(path.join(tmpdir(), "pf-bundles-"));
  const siteId = newUlid();
  const pageId = newUlid();
  const page: PageDocument = {
    id: pageId, siteId, slug: "home", title: "Home", schemaVersion: 1, version: 0, layoutMode: "flow", blocks: [],
    ...(seo ? { seo } : {}),
  };
  const result = await buildSiteBundle({
    site: { id: siteId, slug: "seo-demo", name: "SEO Demo", ownerId: newUlid(), schemaVersion: 1, pages: [{ id: pageId, slug: "home" }] },
    theme: { id: newUlid(), siteId, schemaVersion: 1, tokens: DEFAULT_THEME_TOKENS },
    pages: [page],
    bundleStoreDir,
    runtimeApiUrl: "https://api.example.test",
  });
  return readFile(path.join(result.bundlePath, "index.html"), "utf8");
}

describe("page seo in the published head (PRE-82)", () => {
  it("emits title, description, robots and Open Graph tags from the page's seo", async () => {
    const html = await publishHome({
      title: "Custom title",
      description: 'Fresh "bread" & pastries',
      shareImage: "https://cdn.example.test/share.jpg",
      noindex: true,
    });
    expect(html).toContain("<title>Custom title</title>");
    expect(html).toContain('name="description"');
    expect(html).toContain("Fresh &quot;bread&quot; &amp; pastries");
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).toContain('property="og:image" content="https://cdn.example.test/share.jpg"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
  });

  it("leaves a page with no seo exactly as before: title only, no description or robots", async () => {
    const html = await publishHome(undefined);
    expect(html).toContain("<title>Home · SEO Demo</title>");
    expect(html).not.toContain('name="description"');
    expect(html).not.toContain('name="robots"');
    expect(html).not.toContain("og:image");
  });
});
