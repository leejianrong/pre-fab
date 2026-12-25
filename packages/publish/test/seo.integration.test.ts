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

// PRE-74 / ADR-0020 stage A: locale comes from the slug prefix.
async function publishPages(slugs: string[], switcherOn: string[] = []): Promise<Record<string, string>> {
  bundleStoreDir = await mkdtemp(path.join(tmpdir(), "pf-bundles-"));
  const siteId = newUlid();
  const pages: PageDocument[] = slugs.map((slug) => ({
    id: newUlid(), siteId, slug, title: slug, schemaVersion: 1, version: 0, layoutMode: "flow",
    blocks: switcherOn.includes(slug) ? [{ id: newUlid(), type: "languageswitcher", version: 1, props: { align: "end" }, children: [] }] : [],
  }));
  const result = await buildSiteBundle({
    site: { id: siteId, slug: "i18n-demo", name: "I18n", ownerId: newUlid(), schemaVersion: 1, pages: pages.map((p) => ({ id: p.id, slug: p.slug })) },
    theme: { id: newUlid(), siteId, schemaVersion: 1, tokens: DEFAULT_THEME_TOKENS },
    pages,
    bundleStoreDir,
    baseUrl: "https://i18n.example.test",
    runtimeApiUrl: "https://api.example.test",
  });
  const out: Record<string, string> = {};
  out.home = await readFile(path.join(result.bundlePath, "index.html"), "utf8");
  out.fr = await readFile(path.join(result.bundlePath, "fr", "about", "index.html"), "utf8");
  out.about = await readFile(path.join(result.bundlePath, "about", "index.html"), "utf8");
  return out;
}

describe("locale from slug prefix (PRE-74)", () => {
  it("sets <html lang> from the prefix and links translations with hreflang", async () => {
    const html = await publishPages(["home", "about", "fr/about"]);
    expect(html.fr).toContain('<html lang="fr">');
    expect(html.about).toContain('<html lang="en">');
    expect(html.about).toContain('hreflang="fr" href="https://i18n.example.test/fr/about/"');
    expect(html.about).toContain('hreflang="x-default" href="https://i18n.example.test/about/"');
    expect(html.fr).toContain('hreflang="en" href="https://i18n.example.test/about/"');
  });

  it("emits no hreflang when a page has no translation", async () => {
    const html = await publishPages(["home", "about", "fr/about"]);
    expect(html.home).toContain('<html lang="en">');
    expect(html.home).not.toContain("hreflang");
  });

  it("renders a language switcher linking the sibling locale pages", async () => {
    const html = await publishPages(["home", "about", "fr/about"], ["about", "fr/about"]);
    expect(html.about).toContain('class="pf-block pf-languageswitcher"');
    expect(html.about).toContain('href="/fr/about/"');
    expect(html.fr).toContain('href="/about/"');
  });
});
