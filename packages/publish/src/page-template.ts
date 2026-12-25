/**
 * A single, fixed Astro page — never templated with per-build data. Every
 * publish writes a fresh `data.json` next to this file; the page itself
 * never changes, so there is no per-build string interpolation into Astro
 * source and therefore no injection surface for a block's or a theme's
 * content.
 *
 * Blocks render through the exact same @prefab/blocks components the Puck
 * canvas uses (via @prefab/puck-adapter) — no `client:*` directive for
 * almost every block, since a static block ships 0 KB (ADR-0007). The Form
 * block (Slice 6), the Booking block (Slice 9), the EventSignup block
 * (KAN-1138) and the Payment block (Slice 10 / KAN-1137) are the
 * exceptions: they're the runtime API's callers, so they alone render with
 * `client:load`. That hydration needs a *statically* importable component —
 * Astro's compiler resolves a client directive's island by generating a
 * client-side import for whatever identifier the JSX tag names, and
 * `blockComponents[block.type]` (a runtime lookup into a plain object) has
 * no such static import to point at, so it fails with "No matching import
 * has been found" for any dynamically-resolved component. `Form`,
 * `Booking`, `EventSignup`, `Payment`, (KAN-1154 / ADR-0016) `Subscription`
 * and (KAN-1245 / ADR-0018 cart addendum) `ProductDetail`/`CartDrawer` are
 * imported directly below for exactly this reason, and rendered on their
 * own branch rather than through `blockComponents`. `productGrid` is NOT in
 * that list — it makes no runtime call and has no client-side state of its
 * own (a visitor clicks through to a product's own `productDetail` page to
 * add it to a cart), so it still renders through the ordinary
 * `blockComponents` lookup like every other static block.
 * `productDetail` moved OFF that list with this card: KAN-1244/ADR-0018
 * shipped its add-to-cart button as a static, disabled stub specifically
 * because cart state didn't exist yet; now that @prefab/blocks' `useCart`
 * hook does, the button needs real client-side interactivity, so
 * `productDetail` hydrates like every other visitor-facing runtime caller.
 * `CartDrawer` hydrates for the same reason — its own state (the cart
 * itself, plus the checkout call) is 100% client-side. This file, plus
 * @prefab/publish, is the only place in the repo allowed to import Astro
 * (enforced by tools/checks).
 *
 * ADR-0014 (KAN-1129): a `"free"` page's root-level blocks each carry a
 * `position` instead of relying on document flow. `freePositionBaseStyle`/
 * `FreePositionStyle`/`rankRootBlocksForStacking` (@prefab/blocks/
 * free-position.tsx) are the CSS-emission half of that, mirroring how
 * `ResponsiveStyle` already works — but unlike `ResponsiveStyle`, nothing
 * about any individual block component changes: this file wraps each
 * root-level block's already-rendered markup in a positioned container
 * itself, in the one rendering loop below, so free positioning never
 * touches the ~30 existing block files. A `"flow"` page (the default, every
 * existing site) takes the untouched branch and renders byte-identically to
 * before this feature existed.
 *
 * ADR-0015 (KAN-1152): `scrollReveal` is passed to every block the same
 * uniform way `responsive` already is, and `ScrollRevealAssets` is rendered
 * once, gated on whether any block on this page actually opted in
 * (`pageNeedsScrollRevealAssets`) — a page with nothing opted in emits no
 * extra CSS/JS at all, so this feature is invisible to every existing
 * template/site until a block explicitly turns it on.
 */
export const SITE_PAGE_ASTRO = `---
import data from "../data.json";
import {
  blockComponents,
  resolveThemeTokens,
  themeRootStyle,
  Form,
  Booking,
  EventSignup,
  Payment,
  Subscription,
  ProductDetail,
  CartDrawer,
  FreePositionStyle,
  freePositionBaseStyle,
  rankRootBlocksForStacking,
  freeCanvasRootStyle,
  ScrollRevealAssets,
  pageNeedsScrollRevealAssets,
} from "@prefab/blocks";

// SLICES.md Slice 5: "list and detail block types with pagination." A page
// carrying a postdetail block is a *template* for one route per post
// (\${page.slug}/\${post.slug}); a page carrying a postlist block gets one
// route per pagination page (page.slug, then \${page.slug}/page/2, ...).
// KAN-1244 / ADR-0018 extends the identical pattern to productdetail/
// productgrid, one collection ("posts" or "products") per detail/list block
// type. Everything else is the plain one-route-per-page mapping slice 1
// already had. data.posts/data.products are exactly the sets the caller
// decided to build with (already visibility-filtered for a real publish,
// unfiltered for an author's own preview) — this file never re-derives
// that decision.
//
// Every helper and constant this needs is declared *inside* this function,
// not as a sibling top-level declaration: Astro's static-build compiler
// extracts getStaticPaths into its own chunk for prerendering, and anything
// only reachable from it via a sibling reference is not reliably carried
// along into that extraction (observed as a ReferenceError at build time
// for both a helper function and a top-level const) — nesting is what
// makes the closure itself carry everything along.
export function getStaticPaths() {
  const POSTLIST_TYPE = "postlist";
  const POSTDETAIL_TYPE = "postdetail";
  const PRODUCTGRID_TYPE = "productgrid";
  const PRODUCTDETAIL_TYPE = "productdetail";

  function findBlockOfType(blocks, type) {
    return blocks.find((b) => b.type === type) ?? null;
  }

  // KAN-1271: the page whose slug a detail route is actually minted under,
  // a few lines below — which is emphatically NOT the list/grid page's own
  // slug (\`pages(site_id, slug)\` is UNIQUE, so the two can never be
  // equal). A list block therefore cannot derive an item's URL from where
  // *it* lives; it has to be handed the detail page's slug, which is what
  // \`postDetailBasePath\`/\`productDetailBasePath\` below carry into the
  // block's render props. Deriving the link and the route from this one
  // lookup, in this one function, is what stops them drifting apart again
  // — the same "first page in document order carrying the detail block"
  // rule feeds.ts's findPostDetailPage/findProductDetailPage use for the
  // RSS/sitemap permalinks, so all three agree by construction.
  function findPageWithBlockOfType(pages, type) {
    return pages.find((p) => findBlockOfType(p.blocks, type) !== null) ?? null;
  }

  function routeSlug(slug) {
    return slug === "home" ? undefined : slug;
  }

  const products = data.products ?? [];
  const postDetailPage = findPageWithBlockOfType(data.pages, POSTDETAIL_TYPE);
  const productDetailPage = findPageWithBlockOfType(data.pages, PRODUCTDETAIL_TYPE);
  const paths = [];

  for (const page of data.pages) {
    const detailBlock = findBlockOfType(page.blocks, POSTDETAIL_TYPE);
    if (detailBlock) {
      for (const post of data.posts) {
        paths.push({
          params: { slug: \`\${page.slug}/\${post.slug}\` },
          props: { page, theme: data.theme, site: data.site, detailPost: post },
        });
      }
      continue;
    }

    const productDetailBlock = findBlockOfType(page.blocks, PRODUCTDETAIL_TYPE);
    if (productDetailBlock) {
      for (const product of products) {
        paths.push({
          params: { slug: \`\${page.slug}/\${product.slug}\` },
          props: { page, theme: data.theme, site: data.site, detailProduct: product },
        });
      }
      continue;
    }

    const listBlock = findBlockOfType(page.blocks, POSTLIST_TYPE);
    if (listBlock) {
      const postsPerPage = listBlock.props?.postsPerPage ?? 10;
      const totalPages = Math.max(1, Math.ceil(data.posts.length / postsPerPage));
      for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
        const slug = pageNumber === 1 ? routeSlug(page.slug) : \`\${page.slug}/page/\${pageNumber}\`;
        paths.push({
          params: { slug },
          props: {
            page,
            theme: data.theme,
            site: data.site,
            listBlockId: listBlock.id,
            listPageNumber: pageNumber,
            listTotalPages: totalPages,
            // null when the site has no postdetail page at all: there is
            // no per-post route to link to, so PostList renders each title
            // as plain text rather than a link that could only 404.
            postDetailBasePath: postDetailPage ? postDetailPage.slug : null,
          },
        });
      }
      continue;
    }

    const productGridBlock = findBlockOfType(page.blocks, PRODUCTGRID_TYPE);
    if (productGridBlock) {
      const productsPerPage = productGridBlock.props?.productsPerPage ?? 12;
      const totalPages = Math.max(1, Math.ceil(products.length / productsPerPage));
      for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
        const slug = pageNumber === 1 ? routeSlug(page.slug) : \`\${page.slug}/page/\${pageNumber}\`;
        paths.push({
          params: { slug },
          props: {
            page,
            theme: data.theme,
            site: data.site,
            productGridBlockId: productGridBlock.id,
            productGridPageNumber: pageNumber,
            productGridTotalPages: totalPages,
            // Same "null means no detail route exists" contract as
            // postDetailBasePath above.
            productDetailBasePath: productDetailPage ? productDetailPage.slug : null,
          },
        });
      }
      continue;
    }

    paths.push({
      params: { slug: routeSlug(page.slug) },
      props: { page, theme: data.theme, site: data.site },
    });
  }

  return paths;
}

const {
  page,
  theme,
  site,
  detailPost,
  listBlockId,
  listPageNumber,
  listTotalPages,
  postDetailBasePath,
  detailProduct,
  productGridBlockId,
  productGridPageNumber,
  productGridTotalPages,
  productDetailBasePath,
} = Astro.props;
const themeVars = themeRootStyle(resolveThemeTokens(theme.tokens));

// PRE-82: per-page search/share settings. Astro escapes every attribute value
// below, so nothing a customer types can break out of its tag. No template
// literals here: this file is itself a template string.
const seo = page.seo ?? {};
const pageTitle = seo.title || page.title + " · " + site.name;

// PRE-74 / ADR-0020 stage A: a page whose slug starts with a known locale
// segment (fr/about) is that locale's page; everything else is the default
// locale (en). No schema: the locale lives in the slug. The slug \`fr\` alone
// is the French home. No template literals: this file is a template string.
const KNOWN_LOCALES = ["ar", "de", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pl", "pt", "ru", "sv", "th", "tr", "vi", "zh"];
const DEFAULT_LOCALE = "en";
function splitLocale(slug) {
  const i = slug.indexOf("/");
  const head = i < 0 ? slug : slug.slice(0, i);
  if (KNOWN_LOCALES.includes(head)) return { locale: head, rest: i < 0 ? "home" : slug.slice(i + 1) };
  return { locale: DEFAULT_LOCALE, rest: slug };
}
function localeHref(baseUrl, slug) {
  return slug === "home" ? baseUrl + "/" : baseUrl + "/" + slug + "/";
}
const here = splitLocale(page.slug);
const rawBase = data.baseUrl || "";
const baseUrl = rawBase.endsWith("/") ? rawBase.slice(0, -1) : rawBase;
const alternates = data.pages
  .map((p) => ({ p, ...splitLocale(p.slug) }))
  .filter((a) => a.rest === here.rest);

// KAN-1204 (docs/design-audit-2026-09.md §1): the page-level horizontal
// gutter + content max-width the audit found missing entirely — \`gutter\`
// is a real spacing token (packages/schema's DEFAULT_THEME_TOKENS, same
// value as \`element\`, which every block that already pads itself
// horizontally already uses — see that token's own comment for why), so
// this composes with rather than duplicates the existing spacing language.
// The max-width (90rem / 1440px, matching this project's own widest
// screenshot viewport) is a structural layout constant, not a themeable
// design decision, the same "not a token" carve-out docs/BLOCK_CONTRACT.md
// already documents for a block's own structural CSS.
const pageGutterStyle = {
  padding: "0 var(--pf-spacing-gutter)",
  maxWidth: "90rem",
  marginLeft: "auto",
  marginRight: "auto",
};
---
<html lang={here.locale}>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{pageTitle}</title>
    {seo.description ? <meta name="description" content={seo.description} /> : null}
    {seo.noindex ? <meta name="robots" content="noindex" /> : null}
    {alternates.length > 1 ? alternates.map((a) => <link rel="alternate" hreflang={a.locale} href={localeHref(baseUrl, a.p.slug)} />) : null}
    {alternates.length > 1 ? <link rel="alternate" hreflang="x-default" href={localeHref(baseUrl, (alternates.find((a) => a.locale === DEFAULT_LOCALE) ?? alternates[0]).p.slug)} /> : null}
    <meta property="og:type" content="website" />
    <meta property="og:title" content={pageTitle} />
    {seo.description ? <meta property="og:description" content={seo.description} /> : null}
    {seo.shareImage ? <meta property="og:image" content={seo.shareImage} /> : null}
    <meta name="twitter:card" content={seo.shareImage ? "summary_large_image" : "summary"} />
  </head>
  <body style={themeVars} data-pf-site={site.id} data-pf-page={page.id}>
    <ScrollRevealAssets anyRevealed={pageNeedsScrollRevealAssets(page.blocks)} />
    {(() => {
      // ADR-0014: everything below this line, up to \`rendered\`, is
      // identical in shape to what this loop did before free positioning
      // existed — \`renderBlockInner\` is that same per-block branch,
      // factored out only so \`wrapIfFree\` can sit around it. When
      // \`page.layoutMode\` isn't \`"free"\` (every page before this feature,
      // and every page that hasn't opted in), \`wrapIfFree\` is a no-op and
      // \`rendered\` is returned exactly as \`page.blocks.map(renderBlockInner)\`
      // would be on its own, so a "flow" page's output is byte-identical to
      // before this feature existed.
      const isFreeLayout = page.layoutMode === "free";
      const freeZIndexByBlockId = isFreeLayout ? rankRootBlocksForStacking(page.blocks) : new Map();

      function renderBlockInner(block) {
        const Component = blockComponents[block.type];
        // R19: a block type unknown to this build is preserved in the
        // document and shown as a placeholder in the editor, but skipped
        // here rather than crashing the whole page's publish.
        if (!Component) return null;

        let extraProps = {};
        if (block.type === "languageswitcher") {
          // PRE-74: the sibling pages of this one in each locale, derived from slugs above.
          extraProps = {
            alternates: alternates.map((a) => ({ locale: a.locale, href: localeHref("", a.p.slug), current: a.p.slug === page.slug })),
          };
        } else if (block.type === "postdetail" && detailPost) {
          extraProps = { post: detailPost };
        } else if (block.type === "postlist" && block.id === listBlockId) {
          const postsPerPage = block.props?.postsPerPage ?? 10;
          const start = (listPageNumber - 1) * postsPerPage;
          extraProps = {
            posts: data.posts.slice(start, start + postsPerPage),
            pageNumber: listPageNumber,
            totalPages: listTotalPages,
            // KAN-1271: \`basePath\` is this list page's own slug and only
            // ever anchors *its own* pagination routes
            // (\${page.slug}/page/N, minted right above in
            // getStaticPaths). An individual post's permalink lives under
            // a different page entirely — \`detailBasePath\` — computed by
            // the same lookup that minted those detail routes.
            basePath: page.slug,
            detailBasePath: postDetailBasePath,
          };
        } else if (block.type === "productgrid" && block.id === productGridBlockId) {
          const productsPerPage = block.props?.productsPerPage ?? 12;
          const start = (productGridPageNumber - 1) * productsPerPage;
          extraProps = {
            products: (data.products ?? []).slice(start, start + productsPerPage),
            pageNumber: productGridPageNumber,
            totalPages: productGridTotalPages,
            // Same split as postlist immediately above (KAN-1271).
            basePath: page.slug,
            detailBasePath: productDetailBasePath,
          };
        }

        if (block.type === "form") {
          return (
            <Form
              client:load
              {...block.props}
              blockId={block.id}
              responsive={block.responsive}
              scrollReveal={block.scrollReveal}
              runtimeApiUrl={data.runtimeApiUrl}
              turnstileSiteKey={data.turnstileSiteKey}
            />
          );
        }

        if (block.type === "booking") {
          return (
            <Booking
              client:load
              {...block.props}
              blockId={block.id}
              responsive={block.responsive}
              scrollReveal={block.scrollReveal}
              runtimeApiUrl={data.runtimeApiUrl}
            />
          );
        }

        if (block.type === "eventsignup") {
          return (
            <EventSignup
              client:load
              {...block.props}
              blockId={block.id}
              responsive={block.responsive}
              scrollReveal={block.scrollReveal}
              runtimeApiUrl={data.runtimeApiUrl}
            />
          );
        }

        if (block.type === "payment") {
          return (
            <Payment
              client:load
              {...block.props}
              blockId={block.id}
              responsive={block.responsive}
              scrollReveal={block.scrollReveal}
              runtimeApiUrl={data.runtimeApiUrl}
            />
          );
        }

        if (block.type === "subscription") {
          return (
            <Subscription
              client:load
              {...block.props}
              blockId={block.id}
              responsive={block.responsive}
              scrollReveal={block.scrollReveal}
              runtimeApiUrl={data.runtimeApiUrl}
            />
          );
        }

        // KAN-1245 / ADR-0018 cart addendum: hydrates for the first time
        // this card (see this file's own module comment) — \`product\` comes
        // from \`detailProduct\` (this page's own per-product route props,
        // the same source the old static-only render used), not
        // \`extraProps\` above (which no longer computes a productdetail
        // case at all now that this branch intercepts it first).
        // KAN-1246 / ADR-0018 (part 3 addendum): \`runtimeApiUrl\`/\`siteId\`
        // added so ProductDetail can live-check stock (its own useEffect,
        // presentational only — see that endpoint's own comment in
        // apps/api/src/app.ts) without waiting for a republish.
        if (block.type === "productdetail") {
          return (
            <ProductDetail
              client:load
              {...block.props}
              blockId={block.id}
              responsive={block.responsive}
              scrollReveal={block.scrollReveal}
              product={detailProduct}
              runtimeApiUrl={data.runtimeApiUrl}
              siteId={site.id}
            />
          );
        }

        if (block.type === "cartdrawer") {
          return (
            <CartDrawer
              client:load
              {...block.props}
              blockId={block.id}
              responsive={block.responsive}
              scrollReveal={block.scrollReveal}
              runtimeApiUrl={data.runtimeApiUrl}
              siteId={site.id}
            />
          );
        }

        return (
          <Component {...block.props} {...extraProps} blockId={block.id} responsive={block.responsive} scrollReveal={block.scrollReveal} />
        );
      }

      // Root-level blocks only (ADR-0014's scope exactly) — a block with a
      // non-null \`parent\` never gets a positioned wrapper, free page or not
      // (there are no nested non-root blocks in production today, but this
      // guard is what keeps that true if one ever shows up). \`element ===
      // null\` (an unknown block type) also passes through untouched: no
      // positioning container around markup that isn't there.
      function wrapIfFree(block, element) {
        if (!isFreeLayout || element === null || block.parent !== null || !block.position) return element;
        const style = freePositionBaseStyle(block.position.base, freeZIndexByBlockId.get(block.id));
        return (
          <div style={style} data-pf-free-block-id={block.id}>
            <FreePositionStyle blockId={block.id} position={block.position} />
            {element}
          </div>
        );
      }

      const rendered = page.blocks.map((block) => wrapIfFree(block, renderBlockInner(block)));

      // KAN-1204 (docs/design-audit-2026-09.md §1): a real, token-driven
      // page-level horizontal gutter, replacing what used to be an
      // incidental reliance on the browser's own UA \`<body>\` margin (now
      // reset to 0 — see themeRootStyle's own comment) plus whichever
      // individual block happened to add its own horizontal padding.
      // \`pageGutterStyle\` only wraps the "flow" (default, non-free-layout)
      // case: a "free" page's percentage-based block positions resolve
      // against \`freeCanvasRootStyle\`'s own root (ADR-0014) — wrapping that
      // in an additional padded/max-width container would shift every
      // free-positioned block's coordinate basis, which is out of scope
      // here and not what this fix is for.
      if (!isFreeLayout) {
        return <div style={pageGutterStyle}>{rendered}</div>;
      }

      // The positioned canvas root every wrapped block's percentage
      // \`left\`/\`top\`/\`width\`/\`height\` resolves against (ADR-0014's
      // Consequences: "its own Astro render path... on a positioned canvas
      // root") — see \`freeCanvasRootStyle\`'s own comment for why it needs
      // an explicit minHeight, not just position:relative.
      return (
        <div style={freeCanvasRootStyle()} data-pf-free-canvas-root="">
          {rendered}
        </div>
      );
    })()}
  </body>
</html>
`;
