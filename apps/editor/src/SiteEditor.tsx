import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Puck, type Data } from "@puckeditor/core";
import {
  applyFreePositions,
  BLOCK_ICONS,
  BLOCK_PREVIEWS,
  createPuckConfig,
  FreeCanvasContext,
  FreeCanvasPreview,
  initialPositionsFromBlocks,
  pageDocumentToPuckData,
  previewRootStyle,
  puckDataToPageDocument,
  PuckIdBridge,
  PUCK_KNOWN_TYPES,
} from "@prefab/puck-adapter";
import { ApiClientError, type PageDocument, type PageSummary, type SiteSummary, type ThemeDocument, type ThemeTokens } from "@prefab/api-client";
import type { BlockNode, FreeRect, LayoutMode } from "@prefab/schema";
import { UnknownBlockList } from "./UnknownBlockList.js";
import { ThemeEditor } from "./ThemeEditor.js";
import { PagesPanel } from "./PagesPanel.js";
import { DomainsPanel } from "./DomainsPanel.js";
import { BlogPanel } from "./BlogPanel.js";
import { ProductsPanel } from "./ProductsPanel.js";
import { OrdersPanel } from "./OrdersPanel.js";
import { SubmissionsPanel } from "./SubmissionsPanel.js";
import { PaymentsPanel } from "./PaymentsPanel.js";
import { BillingPanel } from "./BillingPanel.js";
import { BookingsPanel } from "./BookingsPanel.js";
import { AccountMenu } from "./AccountMenu.js";
import { SectionPicker } from "./SectionPicker.js";
import { api } from "./api.js";
import {
  Card,
  Dialog,
  FilledButton,
  IconButton,
  LoadingIndicator,
  NavButton,
  OutlinedButton,
  SelectField,
  StatusBadge,
  TextButton,
  TopAppBar,
} from "./ui/index.js";
import {
  BillingIcon,
  BlogIcon,
  BookingsIcon,
  DomainsIcon,
  OrdersIcon,
  PagesIcon,
  PaymentsIcon,
  ProductsIcon,
  SubmissionsIcon,
  ThemeIcon,
} from "./ui/nav-icons.js";

type Status = "idle" | "saving" | "saved" | "publishing" | "published";

/** True only for a pointer that can actually hover — matches Puck's own drawer-item hover media query, and is also the guard `DrawerItemContent` uses before mounting a preview (see its own comment). */
function supportsHoverPreview(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

/**
 * KAN-1207 / docs/adr/0017 (revised after KAN-1207's own PR caught a real
 * regression in CI, not by inspection): Puck mounts each drawer row *twice*
 * (`draggableBg`/`draggableFg`, its own drag-ghost mechanism — see the ADR),
 * and `overrides.drawerItem` is called once per copy, for every row, on
 * every editor page load — 44 calls for 22 block types. The first version
 * of this component rendered `<preview.Component {...defaultProps}/>`
 * unconditionally in all 44, gated only by CSS `visibility`/`opacity` —
 * which does not stop React from mounting them, or stop their side effects
 * (MapEmbed's default props render a real external Google Maps `<iframe>`;
 * Image/Gallery fetch external placeholder images) or the layout cost of 44
 * always-present, `transform: scale()`d, 40rem-wide subtrees. e2e caught
 * this directly: six unrelated specs across the whole suite started timing
 * out waiting for the canvas iframe to become visible, one of them an
 * explicit p95 drag-performance budget — a page-load-time regression, not a
 * flaky test. The fix: each row owns its own local "am I hovered" state, and
 * the live preview component only mounts for the one row actually hovered —
 * everywhere else, `BLOCK_PREVIEWS[name]` is looked up but never rendered
 * into anything. This is *not* the row-position-tracking machinery ADR-0017
 * deliberately avoided (still no coordinates, no `getBoundingClientRect`,
 * the popover still docks at the same fixed CSS position) — it only changes
 * *when* the component mounts, from "always" to "while this row is
 * hovered," which is what actually bounds the cost to at most the couple of
 * rows (draggableBg + draggableFg) under the pointer at any one moment.
 * Defined at module scope, not inside `SiteEditor`, so its hover state is
 * local to each row instance and never forces `overrides` (and therefore
 * `<Puck>`'s own props) to change identity on every mouse move.
 */
function DrawerItemContent({
  name,
  children,
  previewStyle,
}: {
  name: string;
  children: ReactNode;
  previewStyle: Record<string, string>;
}) {
  const [hovered, setHovered] = useState(false);
  const icon = BLOCK_ICONS[name];
  const preview = BLOCK_PREVIEWS[name];
  return (
    <div
      className="pf-drawer-item"
      onMouseEnter={() => {
        if (supportsHoverPreview()) setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
    >
      {icon ? (
        <span className="pf-drawer-item-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="pf-drawer-item-label">{children}</div>
      {preview && hovered ? (
        <div className="pf-drawer-item-preview" aria-hidden="true">
          <div className="pf-drawer-item-preview-inner" style={previewStyle}>
            <preview.Component {...preview.defaultProps} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function SiteEditor({
  siteId,
  firstRun,
  onBack,
  onLoggedOut,
}: {
  siteId: string;
  firstRun?: boolean;
  onBack: () => void;
  onLoggedOut: () => void;
}) {
  const [site, setSite] = useState<SiteSummary | null>(null);
  const [theme, setTheme] = useState<ThemeDocument | null>(null);
  // KAN-1263: the site's full page list, kept alongside the single `page`
  // currently open in the canvas — PagesPanel reads this to render the
  // switcher/list, and `pages.length === 0` (only reachable today via a
  // hand-crafted site with no `page.create` call yet — there's no
  // `page.delete` mutation) is what used to make SiteEditor throw instead
  // of letting the owner create a first page from this same screen. `null`
  // means "still loading," distinct from the real empty-array case.
  const [pages, setPages] = useState<PageSummary[] | null>(null);
  const [page, setPage] = useState<PageDocument | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [showFirstRunBanner, setShowFirstRunBanner] = useState(Boolean(firstRun));
  // Whether this site had ever gone live before this component mounted —
  // set once, from the publish history fetched alongside the page. Drives
  // the one-time celebration below: a site's first publish only, never a
  // republish (SLICES.md: "a guided first edit and a publish celebration
  // moment").
  const hadPublishBefore = useRef(false);
  // KAN-1253: `publicUrl` is the real, unauthenticated public address —
  // this is the link an owner can actually hand to someone else.
  // `previewUrl` is the authenticated "preview as me" route (resolved from
  // the relative `liveUrl` the publish API returns) — shown only as a
  // secondary link, since it 401s for anyone but the owner's own session.
  const [celebration, setCelebration] = useState<{ publicUrl: string; previewUrl: string } | null>(null);

  // Puck owns live editing state internally once mounted (an "initial
  // value" component, not a fully controlled one) — these track what the
  // canvas holds and what the server last accepted, independently of
  // React re-renders, so a save never resets what the user is mid-editing.
  // KAN-1263: keyed on page?.id (a fresh bridge per page), not a
  // component-lifetime singleton — Puck fully remounts on every page switch
  // (`key={page.id}` below), and its raw, non-ULID ids for a
  // freshly-dropped block are minted from Puck's own internal counters,
  // which can plausibly repeat across two separate mounts. A bridge that
  // outlived a page switch could resolve a brand-new block on page B to the
  // same ULID already minted for an unrelated block on page A the first
  // time this component ever exercised switching between two real pages.
  const idBridge = useMemo(() => new PuckIdBridge(), [page?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const latestPuckData = useRef<Data | null>(null);
  const unknownBlocksRef = useRef<BlockNode[]>([]);
  const expectedVersionRef = useRef(0);
  const puckCanvasRef = useRef<HTMLDivElement>(null);
  // Mirrors unknownBlocksRef into render-visible state (R19: "shows a
  // placeholder in the editor") — the ref alone drives handleSave's
  // reconstruction of the document but doesn't itself trigger a re-render.
  const [unknownBlocks, setUnknownBlocks] = useState<BlockNode[]>([]);
  // ADR-0014 / KAN-1129: local UI state only until Save is pressed, same as
  // everything else Puck edits — `layoutMode` starts at the loaded page's
  // own value, and `positions` starts pre-seeded from whatever `position`
  // its root blocks already carry (initialPositionsFromBlocks), so toggling
  // free -> flow -> free within one session doesn't lose a block's last
  // rect even though nothing has been saved in between. The free-canvas
  // overlay (packages/puck-adapter/src/free-canvas.tsx) reads and writes
  // this same `positions` map live via FreeCanvasContext below; handleSave
  // folds it into the saved document via applyFreePositions.
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("flow");
  const [positions, setPositions] = useState<Map<string, FreeRect>>(new Map());
  const [themeEditorOpen, setThemeEditorOpen] = useState(false);
  const [pagesPanelOpen, setPagesPanelOpen] = useState(false);
  const [domainsPanelOpen, setDomainsPanelOpen] = useState(false);
  const [blogPanelOpen, setBlogPanelOpen] = useState(false);
  const [productsPanelOpen, setProductsPanelOpen] = useState(false);
  const [ordersPanelOpen, setOrdersPanelOpen] = useState(false);
  const [submissionsPanelOpen, setSubmissionsPanelOpen] = useState(false);
  const [paymentsPanelOpen, setPaymentsPanelOpen] = useState(false);
  const [billingPanelOpen, setBillingPanelOpen] = useState(false);
  const [bookingsPanelOpen, setBookingsPanelOpen] = useState(false);

  // Audit H4: the SideSheets now dock beside the canvas (see
  // ui/SideSheet.tsx) instead of floating over it, which means two open
  // at once would sit side by side squeezing the canvas rather than
  // simply stacking visually the way two overlays used to — so exactly
  // one of these ten booleans is allowed to be true at a time.
  // `openPanel` enforces that by construction: it flips every other
  // panel-open setter false before flipping the requested one true,
  // rather than each of the 10 buttons below only ever setting its own
  // flag. Comparing sette function identity (`s === setter`) is safe here
  // — React guarantees a given `useState` setter keeps the same identity
  // for the lifetime of this component instance.
  const panelSetters = [
    setThemeEditorOpen,
    setPagesPanelOpen,
    setDomainsPanelOpen,
    setBlogPanelOpen,
    setProductsPanelOpen,
    setOrdersPanelOpen,
    setSubmissionsPanelOpen,
    setPaymentsPanelOpen,
    setBillingPanelOpen,
    setBookingsPanelOpen,
  ];

  function openPanel(setter: Dispatch<SetStateAction<boolean>>) {
    for (const s of panelSetters) s(s === setter);
  }

  // KAN-1267: DomainsPanel's own plan_required gate error opens this panel
  // via this instead of embedding BillingPanel inline — `openPanel` above
  // already closes Domains (and everything else) before opening Billing.
  function openBillingFromDomains() {
    openPanel(setBillingPanelOpen);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [s, t, pageList, publishes] = await Promise.all([
        api.getSite(siteId),
        api.getTheme(siteId),
        api.listPages(siteId),
        api.listPublishes(siteId),
      ]);
      // KAN-1263: a site with no pages yet no longer throws here — it opens
      // straight into the empty-state screen below (`pages.length === 0`),
      // which offers the same PagesPanel used to switch pages as the way to
      // create the first one. `page` simply stays null until then.
      const firstPage = pageList[0];
      const p = firstPage ? await api.getPage(siteId, firstPage.id) : null;
      if (cancelled) return;
      hadPublishBefore.current = publishes.length > 0;
      setSite(s);
      setTheme(t);
      setPages(pageList);
      setPage(p);
      expectedVersionRef.current = p?.version ?? 0;
    })().catch((err) => setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [siteId]);

  const config = useMemo(() => (theme ? createPuckConfig(theme.tokens) : null), [theme]);

  // KAN-1207: the same theme-CSS-variable wrapper the canvas root already
  // applies (createPuckConfig's root.render) — used below for the drawer's
  // hover preview, which renders a real block outside that canvas root.
  const previewStyle = useMemo(() => (theme ? previewRootStyle(theme.tokens) : {}), [theme]);

  // Keyed on page.id only, deliberately — recomputing this on every
  // `page` state change (e.g. after a save) would hand Puck a fresh `data`
  // object and reset whatever the user is mid-editing.
  const initialPuckData = useMemo(() => {
    if (!page) return null;
    const { puckData, unknownBlocks: unknown } = pageDocumentToPuckData(page, PUCK_KNOWN_TYPES);
    unknownBlocksRef.current = unknown;
    return puckData;
  }, [page?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mirrors the ref into state once the memo above has run, so the
  // placeholder list (R19) re-renders when a newly loaded page has
  // unknown-typed blocks — a plain useMemo can't itself trigger a render.
  useEffect(() => {
    setUnknownBlocks(unknownBlocksRef.current);
  }, [page?.id]);

  // ADR-0014 / KAN-1129: (re-)seeds layoutMode/positions whenever a
  // *different* page loads — deliberately keyed on page.id alone, same
  // reasoning as initialPuckData above, so an in-progress toggle (not yet
  // saved) survives whatever re-renders happen while editing this same
  // page, and only resets when the editor actually navigates to another
  // page's document.
  useEffect(() => {
    if (!page) return;
    setLayoutMode(page.layoutMode);
    setPositions(initialPositionsFromBlocks(page.blocks));
  }, [page?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // KAN-1263: `latestPuckData` is a ref, not state — nothing else re-seeds
  // it when the editor switches to a different page (unlike the state
  // above, which each have their own page?.id-keyed effect). Left stale,
  // it would carry page A's last-known Puck data across a switch to page B;
  // if the user then hit Save on page B without Puck ever firing `onChange`
  // there first, handleSave's `latestPuckData.current ?? initialPuckData`
  // fallback would silently write page A's content onto page B. Only
  // matters once there's more than one page to switch between, which is
  // exactly what this ticket makes possible for the first time.
  useEffect(() => {
    latestPuckData.current = null;
  }, [page?.id]);

  // KAN-1219: Puck's own built-in ViewportControls (the zoom-level <select>
  // it renders next to the canvas, independent of the `header: () => <></>`
  // override above — see KAN-1205's comment on that override) ships with no
  // accessible name at all (verified against @puckeditor/core 0.23.0's
  // compiled output: no wrapping <label>, no aria-label, no title — a real
  // critical axe-core `select-name` violation, not a false positive). This
  // is vendor markup pre-fab has no source to patch, so the fix is a small,
  // scoped DOM patch: find the element by its (CSS-module, but
  // version-pinned per CLAUDE.md) class name and stamp an aria-label onto
  // it. A MutationObserver rather than a one-shot query because the whole
  // subtree remounts on every page switch (`key={page.id}` on `<Puck>`
  // below), and the observer costs nothing once idle. Keyed on `page?.id`,
  // not `[]`, because `.pf-puck-canvas` (and puckCanvasRef with it) doesn't
  // exist yet on this component's first render — the site/theme/page fetch
  // above is still in flight — so a mount-only effect would only ever see
  // a null ref and never retry once the canvas actually appears.
  useEffect(() => {
    const root = puckCanvasRef.current;
    if (!root) return;

    function labelZoomSelect() {
      const select = root!.querySelector('select[class*="ViewportControls-zoomSelect"]');
      if (select && !select.hasAttribute("aria-label")) {
        select.setAttribute("aria-label", "Zoom level");
      }
    }

    labelZoomSelect();
    const observer = new MutationObserver(labelZoomSelect);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [page?.id]);

  function handleRectChange(blockId: string, rect: FreeRect) {
    setPositions((prev) => {
      const next = new Map(prev);
      next.set(blockId, rect);
      return next;
    });
  }

  async function handleSave() {
    // ADR-0014 / KAN-1129: `latestPuckData.current` is only ever populated
    // by Puck's own `onChange` — which never fires for a session where the
    // only edits were layoutMode/position (both live entirely in this
    // component's own state, never routed through Puck, by design — see
    // convert.ts's note on why position is kept out of Puck's props). A
    // page opened and immediately repositioned without touching any Puck
    // field would otherwise have `latestPuckData.current` still `null` and
    // silently no-op Save. `initialPuckData` — what Puck was handed at
    // mount and hasn't reported changing — is the correct fallback: nothing
    // about Puck-owned content changed if Puck never said so.
    const puckData = latestPuckData.current ?? initialPuckData;
    if (!page || !puckData) return;
    setStatus("saving");
    setError(null);
    try {
      const updatedDoc = puckDataToPageDocument(puckData, page, unknownBlocksRef.current, idBridge);
      // ADR-0014 / KAN-1129: folds the free-canvas overlay's live
      // `positions` into the blocks Puck's own editing produced — assigning
      // a valid default to any root block that's never had a position (a
      // page just switched to "free", or a block dragged in mid-session)
      // when saving as "free", and stripping `position` from every block
      // when saving as "flow", so this write is always something
      // validatePageDocument accepts.
      const blocks = applyFreePositions(updatedDoc.blocks, layoutMode, positions);
      const saved = await api.writePage(siteId, page.id, {
        title: updatedDoc.title,
        slug: updatedDoc.slug,
        blocks,
        layoutMode,
        expectedVersion: expectedVersionRef.current,
      });
      expectedVersionRef.current = saved.version;
      setStatus("saved");
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "conflict") {
        setError("This page changed elsewhere since you loaded it — reload to see the latest before saving again.");
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
      setStatus("idle");
    }
  }

  // Restyles every block with no document mutation (SLICES.md): only
  // `theme` changes state here, never `page` — `config` above is derived
  // from `theme`, so the Puck canvas re-renders the *same* document
  // through new CSS variables the moment this resolves.
  async function handleSaveTheme(tokens: ThemeTokens) {
    const saved = await api.updateTheme(siteId, tokens);
    setTheme(saved);
  }

  // KAN-1263: swaps the canvas to an already-existing page. Deliberately
  // lets a failure propagate to PagesPanel's own try/catch rather than
  // setting this component's `error` state — a page fetch failing while
  // switching shouldn't blow away the page the owner is still looking at
  // (unlike the initial site load above, where there's no page on screen
  // yet to lose).
  async function handleSelectPage(pageId: string) {
    if (page?.id === pageId) return;
    const p = await api.getPage(siteId, pageId);
    setPage(p);
    expectedVersionRef.current = p.version;
    setStatus("idle");
  }

  // KAN-1263: `page.create` already returns the full new PageDocument, so
  // this switches straight to it without a second getPage round trip.
  function handlePageCreated(created: PageDocument) {
    setPages((prev) => [...(prev ?? []), { id: created.id, slug: created.slug, title: created.title }]);
    setPage(created);
    expectedVersionRef.current = created.version;
    setStatus("idle");
  }

  async function handlePublish() {
    setStatus("publishing");
    setError(null);
    try {
      const result = await api.publish(siteId);
      setStatus("published");
      if (!hadPublishBefore.current) {
        hadPublishBefore.current = true;
        setCelebration({ publicUrl: result.publicUrl, previewUrl: api.resolveUrl(result.liveUrl) });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus("idle");
    }
  }

  if (error) {
    return (
      <div style={{ padding: "2rem" }}>
        <p className="pf-error-text">{error}</p>
        <TextButton onClick={onBack}>← Back</TextButton>
      </div>
    );
  }

  if (!site || !theme || pages === null) {
    return <LoadingIndicator label="Loading…" />;
  }

  // KAN-1263: a site with zero pages (or, transiently, one still resolving
  // its selected page's document) gets the same TopAppBar chrome but no
  // canvas — the Pages panel is the only way in, and it's reachable from
  // right here instead of a dead end.
  if (pages.length === 0 || !page || !config || !initialPuckData) {
    return (
      <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
        <TopAppBar
          leading={<TextButton onClick={onBack}>← Sites</TextButton>}
          title={<strong>{site.name}</strong>}
          actions={
            <>
              <NavButton icon={<PagesIcon />} active={pagesPanelOpen} onClick={() => openPanel(setPagesPanelOpen)}>
                Pages
              </NavButton>
              <AccountMenu onLoggedOut={onLoggedOut} />
            </>
          }
        />
        <div style={{ flex: 1, display: "grid", placeItems: "center", padding: "2rem" }}>
          {pages.length === 0 ? (
            <Card style={{ maxWidth: 420, textAlign: "center", display: "grid", gap: "0.75rem" }}>
              <h2 className="pf-dialog-headline" style={{ margin: 0 }}>
                Add your first page
              </h2>
              <p className="pf-supporting-text" style={{ margin: 0 }}>
                This site doesn't have any pages yet — add one to start editing.
              </p>
              <FilledButton onClick={() => openPanel(setPagesPanelOpen)}>+ Add a page</FilledButton>
            </Card>
          ) : (
            <LoadingIndicator label="Loading…" />
          )}
        </div>
        {pagesPanelOpen ? (
          <PagesPanel
            siteId={siteId}
            pages={pages}
            currentPageId={page?.id ?? null}
            onSelect={handleSelectPage}
            onCreated={handlePageCreated}
            onClose={() => setPagesPanelOpen(false)}
          />
        ) : null}
      </div>
    );
  }

  // Audit H4: exactly one of these is ever true at once (openPanel above
  // enforces it), so this resolves to at most one docked panel — laid out
  // as a flex sibling of `.pf-puck-canvas` below, not stacked overlays.
  const dockedPanel = themeEditorOpen ? (
    <ThemeEditor tokens={theme.tokens} onSave={handleSaveTheme} onClose={() => setThemeEditorOpen(false)} />
  ) : pagesPanelOpen ? (
    <PagesPanel
      siteId={siteId}
      pages={pages}
      currentPageId={page.id}
      onSelect={handleSelectPage}
      onCreated={handlePageCreated}
      onClose={() => setPagesPanelOpen(false)}
    />
  ) : domainsPanelOpen ? (
    <DomainsPanel siteId={siteId} publicUrl={site.publicUrl} onClose={() => setDomainsPanelOpen(false)} onOpenBilling={openBillingFromDomains} />
  ) : blogPanelOpen ? (
    <BlogPanel siteId={siteId} onClose={() => setBlogPanelOpen(false)} />
  ) : productsPanelOpen ? (
    <ProductsPanel siteId={siteId} onClose={() => setProductsPanelOpen(false)} />
  ) : ordersPanelOpen ? (
    <OrdersPanel siteId={siteId} onClose={() => setOrdersPanelOpen(false)} />
  ) : submissionsPanelOpen ? (
    <SubmissionsPanel siteId={siteId} page={page} onClose={() => setSubmissionsPanelOpen(false)} />
  ) : bookingsPanelOpen ? (
    <BookingsPanel siteId={siteId} pages={pages} onClose={() => setBookingsPanelOpen(false)} />
  ) : paymentsPanelOpen ? (
    <PaymentsPanel siteId={siteId} pages={pages} onClose={() => setPaymentsPanelOpen(false)} />
  ) : billingPanelOpen ? (
    <BillingPanel siteId={siteId} onClose={() => setBillingPanelOpen(false)} />
  ) : null;

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <TopAppBar
        leading={
          <TextButton onClick={onBack}>← Sites</TextButton>
        }
        title={
          <span style={{ display: "flex", alignItems: "baseline", gap: "0.4rem" }}>
            <strong>{site.name}</strong>
            <span className="pf-supporting-text" style={{ margin: 0 }}>
              — {page.title}
            </span>
          </span>
        }
        actions={
          <>
            {/* Audit H1: the 10 nav pills used to be one flat, equally-weighted
                row with no icons and no grouping — the grouping below (a
                border between clusters, ui/tokens.css's `.pf-nav-group`) is
                purely visual; `role="group"` + `aria-label` gives the same
                clusters a real accessible structure, not just a look. */}
            <div className="pf-nav-group" role="group" aria-label="Content tools">
              <span className="pf-nav-group-label" aria-hidden="true">
                Content
              </span>
              <NavButton icon={<PagesIcon />} active={pagesPanelOpen} onClick={() => openPanel(setPagesPanelOpen)}>
                Pages
              </NavButton>
              <NavButton icon={<ThemeIcon />} active={themeEditorOpen} onClick={() => openPanel(setThemeEditorOpen)}>
                Theme
              </NavButton>
              <NavButton icon={<BlogIcon />} active={blogPanelOpen} onClick={() => openPanel(setBlogPanelOpen)}>
                Blog
              </NavButton>
            </div>
            <div className="pf-nav-group" role="group" aria-label="Commerce tools">
              <span className="pf-nav-group-label" aria-hidden="true">
                Commerce
              </span>
              <NavButton icon={<ProductsIcon />} active={productsPanelOpen} onClick={() => openPanel(setProductsPanelOpen)}>
                Products
              </NavButton>
              <NavButton icon={<OrdersIcon />} active={ordersPanelOpen} onClick={() => openPanel(setOrdersPanelOpen)}>
                Orders
              </NavButton>
              <NavButton icon={<PaymentsIcon />} active={paymentsPanelOpen} onClick={() => openPanel(setPaymentsPanelOpen)}>
                Payments
              </NavButton>
              <NavButton icon={<BillingIcon />} active={billingPanelOpen} onClick={() => openPanel(setBillingPanelOpen)}>
                Billing
              </NavButton>
            </div>
            <div className="pf-nav-group" role="group" aria-label="Engagement tools">
              <span className="pf-nav-group-label" aria-hidden="true">
                Engagement
              </span>
              <NavButton icon={<SubmissionsIcon />} active={submissionsPanelOpen} onClick={() => openPanel(setSubmissionsPanelOpen)}>
                Submissions
              </NavButton>
              <NavButton icon={<BookingsIcon />} active={bookingsPanelOpen} onClick={() => openPanel(setBookingsPanelOpen)}>
                Bookings
              </NavButton>
              <NavButton icon={<DomainsIcon />} active={domainsPanelOpen} onClick={() => openPanel(setDomainsPanelOpen)}>
                Domains
              </NavButton>
            </div>
            <div className="pf-nav-group">
              {/* ADR-0014 / KAN-1129: local UI state only until Save — switching
                  to "free" (or back to "flow") never touches the document until
                  handleSave runs applyFreePositions over whatever this is set
                  to at that moment. */}
              <SelectField
                label="Layout"
                id="layout-mode"
                value={layoutMode}
                onChange={(value) => setLayoutMode(value as LayoutMode)}
              >
                <option value="flow">Flow</option>
                <option value="free">Free (canvas)</option>
              </SelectField>
              <OutlinedButton onClick={handleSave} disabled={status === "saving"}>
                {status === "saving" ? "Saving…" : "Save"}
              </OutlinedButton>
              <FilledButton onClick={handlePublish} disabled={status === "publishing"}>
                {status === "publishing" ? "Publishing…" : "Publish"}
              </FilledButton>
              {status === "saved" ? <StatusBadge tone="positive">Saved</StatusBadge> : null}
              {status === "published" ? <StatusBadge tone="positive">Live</StatusBadge> : null}
              <AccountMenu onLoggedOut={onLoggedOut} />
            </div>
          </>
        }
      />
      {showFirstRunBanner ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0.5rem 1rem",
            background: "var(--md-sys-color-tertiary-container)",
            color: "var(--md-sys-color-on-tertiary-container)",
            borderBottom: "1px solid var(--md-sys-color-outline-variant)",
            fontFamily: "var(--md-ref-typeface-plain)",
            fontSize: "var(--md-sys-typescale-body-medium-size)",
          }}
        >
          <span style={{ flex: 1 }}>
            👋 Try editing the heading below, then hit <strong>Publish</strong> to make your site live.
          </span>
          <IconButton aria-label="Dismiss" onClick={() => setShowFirstRunBanner(false)}>
            ✕
          </IconButton>
        </div>
      ) : null}
      <UnknownBlockList blocks={unknownBlocks} />
      {/* Audit H4: `dockedPanel` (computed above) sits beside the canvas as
          a plain flex sibling now, not a `position: fixed` overlay on top
          of it — `minWidth: 0` on the canvas child is the same fix C3
          already applied to the TopAppBar's own actions row (ui/tokens.css)
          for the same reason: without it, a flex item's default min-width
          is its own content's min-content width, which can force this row
          wider than the viewport instead of letting the canvas shrink to
          make room for the docked panel. */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div ref={puckCanvasRef} className="pf-puck-canvas" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          <FreeCanvasContext.Provider value={{ layoutMode, positions, onRectChange: handleRectChange, idBridge }}>
            <Puck
              key={page.id}
              config={config}
              data={initialPuckData}
              overrides={{
                preview: FreeCanvasPreview,
                // KAN-1205: Puck ships its own header chrome — dark-leaning,
                // styled from its own CSS namespace, unrelated to this app's
                // --md-sys-color-* tokens (ui/tokens.css) — plus a built-in
                // "Publish" button that isn't wired to handlePublish above.
                // Suppressing it entirely leaves pre-fab's own TopAppBar (and
                // its working FilledButton onClick={handlePublish}) as the
                // only chrome above the canvas.
                header: () => <></>,
                // PRE-81: ready-made sections sit above Puck's own block list.
                drawer: ({ children }) => (
                  <>
                    <SectionPicker />
                    {children}
                  </>
                ),
                // KAN-1207 / docs/adr/0017: the only per-row extension point
                // Puck's ComponentConfig/Overrides expose — it wraps Puck's
                // own default inner content (name label + drag-grip icon,
                // `children` here), it doesn't replace the outer row element
                // (padding/hover background/shape — that's handled by the
                // `--puck-drawer-item-*` custom-property overrides + the
                // `.pf-puck-canvas` rules in ui/tokens.css instead). Adds a
                // per-block-type glyph and a hover-revealed live preview of
                // the actual block component at its default props —
                // `DrawerItemContent` (module scope, above) owns the "is this
                // row hovered" state itself, so the preview only ever mounts
                // for the row actually under the pointer, not all 44 at once.
                drawerItem: ({ children, name }) => (
                  <DrawerItemContent name={name} previewStyle={previewStyle}>
                    {children}
                  </DrawerItemContent>
                ),
              }}
              onChange={(data) => {
                latestPuckData.current = data;
              }}
            />
          </FreeCanvasContext.Provider>
        </div>
        {dockedPanel}
      </div>
      <Dialog open={celebration !== null} onClose={() => setCelebration(null)} ariaLabel="Site published">
        <h2 className="pf-dialog-headline">🎉 Your site is live!</h2>
        <p className="pf-supporting-text">
          {/* KAN-1253: this is the link to share — it works for anyone, no
              login required. (Locally, <slug>.prefab.local won't resolve
              without a hosts entry or a spoofed Host header — see
              gotoLiveSite in e2e/tests/helpers.ts — that's a known dev-only
              DNS gap, not a bug in the link itself.) */}
          {celebration ? (
            <a href={celebration.publicUrl} target="_blank" rel="noreferrer">
              {celebration.publicUrl}
            </a>
          ) : null}
        </p>
        <p className="pf-supporting-text">
          {celebration ? (
            <>
              Previewing as you?{" "}
              <a href={celebration.previewUrl} target="_blank" rel="noreferrer">
                Open the owner preview
              </a>{" "}
              (requires your login — don't share this one).
            </>
          ) : null}
        </p>
        <div className="pf-dialog-actions">
          <FilledButton onClick={() => setCelebration(null)}>Keep editing</FilledButton>
        </div>
      </Dialog>
    </div>
  );
}
