import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { z } from "zod";
import {
  hashToken,
  withTenantContext,
  getAccountByEmail,
  createAccount,
  setVerificationCode,
  markEmailVerified,
  createSession,
  deleteSessionByTokenHash,
  createApiToken,
  createSite,
  getSite,
  listSitesForAccount,
  createTheme,
  getTheme,
  updateThemeTokens,
  createPage,
  getPageDocument,
  writePageDocument,
  // KAN-1272: classifying a raw pg error is @prefab/db's job, not this
  // file's — see that package's pg-errors.ts.
  isUniqueViolation,
  listPagesForSite,
  createPost,
  getPost,
  writePost,
  listPostsForSite,
  listAllPostsForSite,
  listPostSlugsForSite,
  createProduct,
  getProduct,
  writeProduct,
  listProductsForSite,
  listAllProductsForSite,
  listProductSlugsForSite,
  createPublish,
  setLivePublish,
  getLivePublish,
  listPublishes,
  createAsset,
  getAssetBySha256,
  listAssetsForSite,
  createCustomDomain,
  getCustomDomain,
  listCustomDomainsForSite,
  updateCustomDomainStatus,
  deleteCustomDomain,
  findActiveCustomDomainByHostname,
  getSiteBySlug,
  upsertPublishedForm,
  getForm,
  upsertFormSettings,
  getFormSettings,
  getSiteUsage,
  listSubmissions,
  listAllSubmissionsForExport,
  listContactsForSite,
  getSubmission,
  deleteSubmission,
  listWebhookDeliveries,
  addSiteMember,
  getSiteMemberRole,
  listSiteMembers,
  updateSiteMemberRole,
  removeSiteMember,
  getOrCreateSubscription,
  getSubscriptionByAccountId,
  getSubscriptionByStripeCustomerId,
  updateSubscription,
  recordStripeWebhookEvent,
  getAccount,
  upsertAvailabilityRule,
  getAvailabilityRule,
  upsertPublishedBookingWidget,
  listBookings,
  getBooking,
  deleteBooking,
  getCalendarConnection,
  upsertCalendarConnection,
  deleteCalendarConnection,
  upsertPublishedEventSignupWidget,
  getEventSignupWidget,
  listEventSignups,
  listAllEventSignupsForExport,
  getEventSignup,
  deleteEventSignup,
  upsertPublishedPaymentBlock,
  getStripeConnection,
  createStripeConnection,
  deleteStripeConnection,
  updatePaymentRecordStatus,
  listPaymentRecordsForSite,
  upsertPublishedSubscriptionBlock,
  listSubscriptionRecordsForSite,
  getCartCheckoutRecordById,
  listCartCheckoutRecordsForSite,
  getProductPublic,
  listOrderItemsForCartCheckoutRecord,
  markOrderItemShipped,
  getOrderItem,
  listAllOrderItemsForExport,
  type Pool,
  type PoolClient,
  type SiteRow,
} from "@prefab/db";
import {
  DEFAULT_THEME_TOKENS,
  dedupeSlug,
  diffPageDocuments,
  diffPostDocuments,
  diffProductDocuments,
  isPostVisible,
  isProductVisible,
  newUlid,
  rekeyPageForFork,
  slugify,
  validatePageDocument,
  validatePostDocument,
  validateProductDocument,
  type PageDocument,
  type PostDocument,
  type ProductDocument,
  type SiteManifest,
} from "@prefab/schema";
import {
  blockSchemaRegistry,
  HERO_BLOCK_TYPE,
  heroDefaultProps,
  FORM_BLOCK_TYPE,
  BOOKING_BLOCK_TYPE,
  EVENTSIGNUP_BLOCK_TYPE,
  PAYMENT_BLOCK_TYPE,
  SUBSCRIPTION_BLOCK_TYPE,
  type FormProps,
  type BookingProps,
  type EventSignupProps,
  type PaymentProps,
  type SubscriptionProps,
} from "@prefab/blocks";
import { buildSiteBundle } from "@prefab/publish";
import { TEMPLATE_MANIFESTS, loadTemplateCheckout, templateThumbnailPath } from "@prefab/templates/server";
import {
  submitForm,
  toCsv,
  createInMemoryRateLimiter,
  listAvailableSlots,
  createBooking,
  cancelBookingAsOwner,
  cancelBookingByToken,
  rescheduleBookingByToken,
  signUpForEvent,
  createPaymentCheckout,
  createSubscriptionCheckout,
  createCartCheckout,
  type TurnstileVerifier,
} from "@prefab/runtime";
import { API_VERSION, buildOpenApiDocument, type RegisteredRoute } from "./openapi.js";
import { ApiError, conflict, forbidden, notFound, planRequired, rateLimited, unauthorized, validationError } from "./errors.js";
import { API_MUTATIONS } from "./mutations.js";
import { resolvePrincipal, authorizeSite, SESSION_COOKIE, type Principal } from "./lib/auth.js";
import { createStripeProvider, FakeStripeProvider, type StripeProvider } from "./lib/stripe.js";
import {
  canAddCustomDomain,
  isRetentionExpired,
  applyCheckoutCompleted,
  applyPaymentFailed,
  applyPaymentSucceeded,
  applyCanceled,
} from "./lib/subscriptions.js";
import { generateRawToken, generateVerificationCode } from "./lib/tokens.js";
import { buildSiteOutline } from "./lib/outline.js";
import { createEmailSender, createOutboxEmailSender, type EmailSender } from "./lib/email.js";
import { extensionFor, processImage, readAssetFile, sha256Hex, writeAssetFile } from "./lib/asset-storage.js";
import { classifyDomain, dnsInstructionFor, normalizeHostname, DomainValidationError, type DnsInstruction } from "./lib/domains.js";
import {
  createDomainProvider,
  FakeDomainProvider,
  type DomainProvider,
  type ProviderHostnameStatus,
} from "./lib/domain-provider.js";
import { createTurnstileVerifier } from "./lib/turnstile.js";
import { EmailFormNotifier } from "./lib/form-notifier.js";
import { EmailEventSignupNotifier } from "./lib/event-signup-notifier.js";
import { createPostgresFormManifestStore, createPostgresFormSettingsStore, createPostgresSubmissionStore } from "./lib/runtime-adapters.js";
import { createPostgresEventSignupWidgetStore, createPostgresEventSignupStore } from "./lib/event-signup-adapters.js";
import { createPostgresWebhookQueue, retryDueWebhookDeliveries } from "./lib/webhooks.js";
import { createCalendarProvider, FakeCalendarProvider, type CalendarProvider } from "./lib/calendar-provider.js";
import {
  createPostgresAvailabilityStore,
  createPostgresBookingStore,
  createPostgresBookingWidgetStore,
  createPostgresCalendarSyncPort,
} from "./lib/booking-adapters.js";
import { EmailBookingNotifier } from "./lib/booking-notifier.js";
import { renderManageBookingPage } from "./lib/booking-manage-page.js";
import {
  createTenantStripeProvider,
  FakeTenantStripeProvider,
  type TenantStripeProvider,
  type CartShippingConfig,
} from "./lib/tenant-stripe-provider.js";
import {
  createPostgresPaymentBlockStore,
  createPostgresStripeConnectionStore,
  createPostgresPaymentRecordStore,
} from "./lib/payment-adapters.js";
import { createPostgresCartProductStore, createPostgresCartCheckoutRecordStore } from "./lib/cart-checkout-adapters.js";
import { EmailPaymentNotifier } from "./lib/payment-notifier.js";
import { EmailSubscriptionNotifier } from "./lib/subscription-notifier.js";
import {
  applySubscriptionCheckoutCompleted,
  applyInvoicePaid,
  applyInvoicePaymentFailed,
  applySubscriptionUpdated,
  applySubscriptionDeleted,
  extractSubscriptionEventContext,
} from "./lib/subscription-webhook.js";
import { createPostgresSubscriptionBlockStore, createPostgresSubscriptionRecordStore } from "./lib/subscription-adapters.js";
import { applyCartCheckoutCompleted } from "./lib/cart-order-webhook.js";
import {
  CreatePageBodySchema,
  CreatePostBodySchema,
  CreateSiteBodySchema,
  CreateSiteFromTemplateBodySchema,
  CreateTokenBodySchema,
  DevLoginBodySchema,
  AddDomainBodySchema,
  AdvanceFakeDomainBodySchema,
  ConfigureFormBodySchema,
  ExportSubmissionsQuerySchema,
  ListPostsQuerySchema,
  CreateProductBodySchema,
  WriteProductBodySchema,
  ListProductsQuerySchema,
  ListSubmissionsQuerySchema,
  ListWebhookDeliveriesQuerySchema,
  SignupBodySchema,
  SubmitFormBodySchema,
  UpdateThemeBodySchema,
  UploadAssetBodySchema,
  VerifyEmailBodySchema,
  WritePageBodySchema,
  WritePostBodySchema,
  InviteMemberBodySchema,
  UpdateMemberRoleBodySchema,
  UpgradePlanBodySchema,
  AdvanceFakeStripeBodySchema,
  SetAvailabilityBodySchema,
  ListBookingsQuerySchema,
  ListSlotsQuerySchema,
  CreateBookingBodySchema,
  ManageBookingBodySchema,
  RescheduleBookingBodySchema,
  ConnectCalendarBodySchema,
  AdvanceFakeCalendarBodySchema,
  ListEventSignupsQuerySchema,
  ExportEventSignupsQuerySchema,
  SignUpForEventBodySchema,
  ConnectStripeBodySchema,
  AdvanceFakeStripeConnectBodySchema,
  ListPaymentsQuerySchema,
  AdvanceFakeSubscriptionBodySchema,
  ListSubscriptionsQuerySchema,
  CreateCartCheckoutBodySchema,
  ListOrdersQuerySchema,
  ExportOrdersQuerySchema,
  MarkOrderItemShippedBodySchema,
  AdvanceFakeCartBodySchema,
} from "./schemas.js";

/** The one prefix under which routes are visitor-facing rather than owner-facing (ADR-0007/ADR-0010). */
const RUNTIME_API_PREFIX = "/v1/runtime/";

/**
 * Does this request target the visitor-facing runtime API? Decides which of
 * the server's two CORS policies applies (see the `cors` registration in
 * `buildApp`, KAN-1255).
 *
 * Takes the raw request target rather than the matched route pattern on
 * purpose: a preflight for a runtime route with no hand-written OPTIONS
 * handler would match @fastify/cors's own `OPTIONS *` catch-all, and the
 * pattern would then read `*`, quietly downgrading that route to the
 * control-plane policy. Dot segments are rejected because they must never be
 * able to make a control-plane route *look* like a runtime one — Fastify's
 * router matches the target literally and never normalizes them away, so
 * such a path 404s anyway, but the wildcard policy should not be reachable
 * by anything but a genuine runtime path.
 */
export function isRuntimeApiPath(requestUrl: string): boolean {
  const path = requestUrl.split(/[?#]/, 1)[0] ?? "";
  if (!path.startsWith(RUNTIME_API_PREFIX)) return false;
  return !path.split("/").some((segment) => segment === "." || segment === "..");
}

export interface AppDeps {
  pool: Pool;
  bundleStoreDir: string;
  assetStoreDir: string;
  /** The platform's own site-hosting domain (`<slug>.<platformHost>`) — see .env.example's PUBLIC_SITE_HOST. Defaults to "prefab.local" for dev. */
  platformHost?: string;
  /** Injectable so tests (and the dev-only advance endpoint) can reach the exact same provider instance the routes use. Defaults to createDomainProvider()'s env-based choice. */
  domainProvider?: DomainProvider;
  /** Slice 6. Defaults to createTurnstileVerifier()'s env-based choice (the fake unless TURNSTILE_SECRET_KEY is set). */
  turnstile?: TurnstileVerifier;
  /** Slice 6, R7.4 — the sender used for form-submission notification emails specifically. Injectable so a test can simulate "the email provider is unavailable" without touching signup's own verification-code sender. Defaults to createEmailSender()'s env-based choice (Resend if configured, otherwise the same in-memory outbox signup uses). */
  formEmailSender?: EmailSender;
  /** Cloudflare Turnstile's public site key — not a secret, injected into published bundles for the widget. Defaults to TURNSTILE_SITE_KEY. */
  turnstileSiteKey?: string;
  /** Where a published site's Form island posts submissions to. Defaults to RUNTIME_API_URL, then falls back to this server's own public origin. */
  runtimeApiUrl?: string;
  fetchImpl?: typeof fetch;
  /** Slice 8. *Our* billing (ADR-0012) — never the tenant's own BYO-Stripe (ADR-0005). Defaults to createStripeProvider()'s env-based choice (the fake unless STRIPE_SECRET_KEY is set). */
  stripeProvider?: StripeProvider;
  /** Stripe's webhook signing secret — required only when a real StripeProvider is configured. Defaults to STRIPE_WEBHOOK_SECRET. */
  stripeWebhookSecret?: string;
  /** Slice 9. One CalendarProvider per provider name — both default to createCalendarProvider()'s env-based choice (the fake unless that provider's OAuth client id/secret are configured). Injectable so a test (or the dev-only advance endpoint) can reach the exact same fake instance the routes use. */
  calendarProviders?: Record<"google" | "microsoft", CalendarProvider>;
  /** Slice 9 — the sender used for booking confirmation/cancellation/reschedule emails specifically, same reasoning as formEmailSender. Defaults to createEmailSender()'s env-based choice. */
  bookingEmailSender?: EmailSender;
  /** KAN-1138 — the sender used for event sign-up owner-notification emails specifically, same reasoning as formEmailSender/bookingEmailSender. Defaults to createEmailSender()'s env-based choice. */
  eventSignupEmailSender?: EmailSender;
  /** Slice 10 / KAN-1137 (ADR-0005) — a tenant's OWN Stripe, never the platform's (see stripeProvider above, a completely different integration). Defaults to createTenantStripeProvider()'s env-based choice (the fake unless STRIPE_CONNECT_CLIENT_ID and STRIPE_SECRET_KEY are both configured). Injectable so a test (or the dev-only advance endpoint) can reach the exact same fake instance the routes use. */
  tenantStripeProvider?: TenantStripeProvider;
  /** Stripe Connect's own webhook signing secret — a separate registration/secret from stripeWebhookSecret above. Defaults to STRIPE_CONNECT_WEBHOOK_SECRET. */
  stripeConnectWebhookSecret?: string;
  /** Slice 10 — the sender used for "you've been paid" owner notifications specifically, same reasoning as formEmailSender/bookingEmailSender. Defaults to createEmailSender()'s env-based choice. */
  paymentEmailSender?: EmailSender;
  /** KAN-1154 part 2 — the sender used for subscription-lifecycle owner notifications (new subscriber/past-due/canceled) specifically, same reasoning as paymentEmailSender. Defaults to createEmailSender()'s env-based choice. */
  subscriptionEmailSender?: EmailSender;
  /** KAN-1245 / ADR-0018 cart addendum — the flat shipping rate applied to a cart checkout with any physical-fulfillment item. Server-configured only, never visitor-supplied (see that ADR addendum's point 4). Defaults to CART_SHIPPING_FLAT_RATE_CENTS/CART_SHIPPING_LABEL/CART_SHIPPING_ALLOWED_COUNTRIES, each with a built-in fallback. */
  cartShipping?: CartShippingConfig;
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw validationError("invalid request body", result.error.issues);
  }
  return result.data;
}

function parseQuery<T>(schema: z.ZodType<T>, query: unknown): T {
  const result = schema.safeParse(query);
  if (!result.success) {
    throw validationError("invalid query parameters", result.error.issues);
  }
  return result.data;
}

/**
 * Slice 6 is the first time a bundle ever contains a `.js` file that must
 * execute (the Form island's hydration chunk) — every prior block shipped
 * zero JS (ADR-0007), so `application/octet-stream` for "anything not
 * .html" was silently correct until now. A browser's strict MIME-type
 * checking for `<script type="module">` refuses to execute a script
 * served as `application/octet-stream`, which is why this needs to be a
 * real, if small, static-file content-type map rather than one exception.
 */
const BUNDLE_CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/**
 * Shared by the explicit `/v1/bundles/:hash/*` route and the host-based
 * public-routing fallback below — both ultimately serve "this file, out of
 * this content-addressed bundle directory," so the path-traversal guard
 * and content-type logic live in exactly one place.
 */
async function serveBundleFile(
  bundleStoreDir: string,
  contentHash: string,
  wildcardPath: string,
  reply: FastifyReply,
  /**
   * KAN-1262: the request's own path, used only to build the
   * directory-redirect `Location` below. Optional so a caller with no
   * meaningful URL of its own simply gets a clean 404 for a bare directory
   * instead of a redirect.
   */
  requestUrl?: string,
): Promise<FastifyReply> {
  const relativePath = wildcardPath === "" || wildcardPath.endsWith("/") ? `${wildcardPath}index.html` : wildcardPath;
  const bundleDir = path.join(bundleStoreDir, contentHash);
  const filePath = path.join(bundleDir, relativePath);
  if (!filePath.startsWith(bundleDir)) {
    throw notFound("not found");
  }
  let stats;
  try {
    stats = await stat(filePath);
  } catch {
    throw notFound("not found");
  }
  // KAN-1262: Astro builds in directory format, so every page route is a
  // directory holding an `index.html`. A request for the bare directory
  // path (`/shop`, no trailing slash) lands here with `stat` *succeeding*
  // — a directory is a perfectly good stat target — and used to fall
  // straight through to `createReadStream` on a directory, which Fastify
  // rejects at send time as FST_ERR_REP_INVALID_PAYLOAD_TYPE: an opaque
  // 500 for what every real static file server answers with a redirect to
  // the canonical trailing-slash form. So: redirect, which also silently
  // repairs any other non-trailing-slash link a bundle might carry.
  if (stats.isDirectory()) {
    if (requestUrl === undefined) throw notFound("not found");
    const [pathname = "", query] = splitQuery(requestUrl);
    return reply.redirect(`${pathname}/${query === undefined ? "" : `?${query}`}`, 302);
  }
  reply.type(BUNDLE_CONTENT_TYPE_BY_EXTENSION[path.extname(filePath)] ?? "application/octet-stream");
  return reply.send(createReadStream(filePath));
}

/** `["/shop", undefined]` or `["/shop", "a=1"]` — the query string is carried through the directory redirect above rather than dropped. */
function splitQuery(url: string): [string, string | undefined] {
  const index = url.indexOf("?");
  return index === -1 ? [url, undefined] : [url.slice(0, index), url.slice(index + 1)];
}

async function siteManifestFor(client: PoolClient, site: SiteRow): Promise<SiteManifest> {
  const pageRefs = await listPagesForSite(client, site.id);
  return {
    id: site.id,
    slug: site.slug,
    name: site.name,
    ownerId: site.ownerId,
    schemaVersion: site.schemaVersion,
    pages: pageRefs.map((p) => ({ id: p.id, slug: p.slug })),
  };
}

/** Every custom domain CNAMEs (or ALIAS/ANAMEs, at the apex) to the same platform-wide target — Cloudflare identifies the tenant from the Host header, not from a per-domain target (real Cloudflare-for-SaaS behaviour). */
function cnameTargetFor(platformHost: string): string {
  return `customer-domains.${platformHost}`;
}

function mapProviderStatus(status: ProviderHostnameStatus): "pending_dns" | "active" | "failed" {
  if (status === "active") return "active";
  if (status === "failed") return "failed";
  return "pending_dns";
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { pool, bundleStoreDir, assetStoreDir } = deps;
  const platformHost = deps.platformHost ?? "prefab.local";
  const domainProvider = deps.domainProvider ?? createDomainProvider();
  const platformCnameTarget = cnameTargetFor(platformHost);
  // Every site already has a free address at <slug>.<platformHost> (R1) —
  // this is the base URL RSS/sitemap generation (@prefab/publish) anchors
  // their absolute links to, independent of whether a custom domain is
  // ever added.
  function publicSiteUrl(slug: string): string {
    return `https://${slug}.${platformHost}`;
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  const turnstile = deps.turnstile ?? createTurnstileVerifier();
  const turnstileSiteKey = deps.turnstileSiteKey ?? process.env.TURNSTILE_SITE_KEY ?? "";
  const stripeProvider = deps.stripeProvider ?? createStripeProvider();
  const stripeWebhookSecret = deps.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET ?? "";
  const runtimeApiUrl = deps.runtimeApiUrl ?? process.env.RUNTIME_API_URL ?? "";
  // Slice 6's runtime API (ADR-0007/ADR-0010): apps/api is the control
  // plane, so it's the one place allowed to wire @prefab/runtime's storage
  // interfaces to Postgres — submitForm itself never knows that.
  const formsStore = createPostgresFormManifestStore(pool);
  const formSettingsStore = createPostgresFormSettingsStore(pool);
  const submissionStore = createPostgresSubmissionStore(pool);
  const webhookQueue = createPostgresWebhookQueue(pool, fetchImpl);
  // 20 submissions/minute per site, 5/minute per visitor IP — generous
  // enough for a real contact form, tight enough to blunt a naive flood
  // (SLICES.md: "Turnstile and per-IP, per-site rate limiting").
  const siteRateLimiter = createInMemoryRateLimiter({ limit: 20, windowMs: 60_000 });
  const ipRateLimiter = createInMemoryRateLimiter({ limit: 5, windowMs: 60_000 });
  const submitRateLimiter = {
    consume(key: string) {
      return key.startsWith("site:") ? siteRateLimiter.consume(key) : ipRateLimiter.consume(key);
    },
  };
  // Slice 9's runtime API (ADR-0007/ADR-0009/ADR-0010) — the same
  // "apps/api is the one place allowed to wire @prefab/runtime's storage
  // interfaces to Postgres (and a real calendar API)" discipline as forms.
  const calendarProviders = deps.calendarProviders ?? { google: createCalendarProvider("google"), microsoft: createCalendarProvider("microsoft") };
  const bookingWidgetStore = createPostgresBookingWidgetStore(pool);
  const availabilityStore = createPostgresAvailabilityStore(pool);
  const bookingStore = createPostgresBookingStore(pool);
  const calendarSyncPort = createPostgresCalendarSyncPort(pool, calendarProviders);
  const bookingRateLimiter = createInMemoryRateLimiter({ limit: 20, windowMs: 60_000 });
  const bookingRuntimeDeps = { widgets: bookingWidgetStore, availability: availabilityStore, bookings: bookingStore, calendarSync: calendarSyncPort };
  // KAN-1138's runtime API (ADR-0007/ADR-0010) — same "apps/api is the one
  // place allowed to wire @prefab/runtime's storage interfaces to
  // Postgres" discipline as forms/bookings.
  const eventSignupWidgetStore = createPostgresEventSignupWidgetStore(pool);
  const eventSignupStore = createPostgresEventSignupStore(pool);
  const eventSignupSiteRateLimiter = createInMemoryRateLimiter({ limit: 20, windowMs: 60_000 });
  const eventSignupIpRateLimiter = createInMemoryRateLimiter({ limit: 5, windowMs: 60_000 });
  const eventSignupRateLimiter = {
    consume(key: string) {
      return key.startsWith("site:") ? eventSignupSiteRateLimiter.consume(key) : eventSignupIpRateLimiter.consume(key);
    },
  };
  // Slice 10 / KAN-1137's runtime API (ADR-0005/ADR-0007/ADR-0010) — the
  // same "apps/api is the one place allowed to wire @prefab/runtime's
  // storage interfaces to Postgres (and a real payment provider)"
  // discipline as forms/bookings above.
  const tenantStripeProvider = deps.tenantStripeProvider ?? createTenantStripeProvider();
  const stripeConnectWebhookSecret = deps.stripeConnectWebhookSecret ?? process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "";
  const paymentBlockStore = createPostgresPaymentBlockStore(pool);
  const stripeConnectionStore = createPostgresStripeConnectionStore(pool);
  const paymentRecordStore = createPostgresPaymentRecordStore(pool);
  const paymentCheckoutDeps = { paymentBlocks: paymentBlockStore, stripeConnections: stripeConnectionStore, paymentRecords: paymentRecordStore, tenantStripe: tenantStripeProvider };
  // KAN-1154 / ADR-0016 — creation only (see that ADR): `stripeConnections`
  // is the exact same store instance the one-off payment path above uses,
  // never a second one, since a connected Stripe account is the same
  // account either way.
  const subscriptionBlockStore = createPostgresSubscriptionBlockStore(pool);
  const subscriptionRecordStore = createPostgresSubscriptionRecordStore(pool);
  const subscriptionCheckoutDeps = {
    subscriptionBlocks: subscriptionBlockStore,
    stripeConnections: stripeConnectionStore,
    subscriptionRecords: subscriptionRecordStore,
    tenantStripe: tenantStripeProvider,
  };
  // KAN-1245 / ADR-0018 cart addendum — creation only, the same "part 1,
  // not part 2" split ADR-0016 already took for subscriptions.
  // `stripeConnections` is, again, the exact same store instance the
  // one-off payment path above uses. `cartShipping` is server-configured
  // only (see that ADR addendum's point 4) — never derived from a visitor's
  // own request.
  const cartShipping: CartShippingConfig = deps.cartShipping ?? {
    flatRateAmount: Number.parseInt(process.env.CART_SHIPPING_FLAT_RATE_CENTS ?? "", 10) || 500,
    label: process.env.CART_SHIPPING_LABEL || "Standard shipping",
    allowedCountries: (process.env.CART_SHIPPING_ALLOWED_COUNTRIES ?? "US")
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter((c) => c.length > 0),
  };
  const cartProductStore = createPostgresCartProductStore(pool);
  const cartCheckoutRecordStore = createPostgresCartCheckoutRecordStore(pool);
  const cartCheckoutDeps = {
    products: cartProductStore,
    stripeConnections: stripeConnectionStore,
    cartCheckoutRecords: cartCheckoutRecordStore,
    tenantStripe: tenantStripeProvider,
    shipping: cartShipping,
  };
  // Default is 1 MiB — too small for asset.upload's JSON+base64 body (up
  // to ~10.9 MiB for an 8 MiB file at base64's ~4/3 expansion). Comfortably
  // above that so a legitimately-sized upload never hits Fastify's own
  // body-size rejection before reaching UploadAssetBodySchema's own,
  // precise byte-size validation.
  // `logger: false` used to mean `app.log.error(error)` in the catch-all
  // error handler below was a silent no-op — every unhandled 500 vanished
  // with zero trace anywhere (not stdout, not a log shipper). `true` gives
  // Fastify its default pino instance piped to stdout.
  const app = Fastify({ logger: true, bodyLimit: 12 * 1024 * 1024 });

  // PRE-73: the OpenAPI document is generated from the routes actually
  // registered, so this hook must run before the first route below.
  const registeredRoutes: RegisteredRoute[] = [];
  app.addHook("onRoute", (route) => {
    for (const method of Array.isArray(route.method) ? route.method : [route.method]) registeredRoutes.push({ method, url: route.url });
  });
  app.addHook("onSend", async (_request, reply) => {
    reply.header("x-prefab-api-version", API_VERSION);
  });
  app.get("/v1/openapi.json", async () => buildOpenApiDocument(registeredRoutes));
  const { sender: email, outbox: emailOutbox } = createOutboxEmailSender();
  const formEmailSender = deps.formEmailSender ?? createEmailSender(email);
  const formNotifier = new EmailFormNotifier(formEmailSender);
  const bookingEmailSender = deps.bookingEmailSender ?? createEmailSender(email);
  const bookingNotifier = new EmailBookingNotifier(bookingEmailSender);
  const eventSignupEmailSender = deps.eventSignupEmailSender ?? createEmailSender(email);
  const eventSignupNotifier = new EmailEventSignupNotifier(eventSignupEmailSender);
  const paymentEmailSender = deps.paymentEmailSender ?? createEmailSender(email);
  const paymentNotifier = new EmailPaymentNotifier(paymentEmailSender);
  const subscriptionEmailSender = deps.subscriptionEmailSender ?? createEmailSender(email);
  const subscriptionNotifier = new EmailSubscriptionNotifier(subscriptionEmailSender);

  // Stripe webhook signature verification needs the exact raw request
  // bytes (Stripe-Signature is an HMAC over the literal body, not the
  // re-serialized JSON) — this replaces Fastify's default JSON parser
  // globally, stashing the raw buffer on the request alongside the
  // ordinarily-parsed body, so every other route's `request.body` is
  // completely unaffected.
  app.addContentTypeParser<Buffer>("application/json", { parseAs: "buffer" }, (request, body, done) => {
    (request as FastifyRequest & { rawBody?: Buffer }).rawBody = body;
    if (body.length === 0) {
      done(null, undefined);
      return;
    }
    try {
      done(null, JSON.parse(body.toString("utf8")));
    } catch (error) {
      done(error as Error, undefined);
    }
  });

  app.register(cookie);
  // Two CORS policies live on this one server, and which one applies is a
  // property of the *route*, not of the request's origin (KAN-1255):
  //
  //  - Control plane (everything else). The editor SPA runs on its own Vite
  //    dev-server origin (ADR-0004 — Puck lives in a Vite React SPA, never
  //    inside Astro) and authenticates via cookie, so credentialed
  //    cross-origin requests must be explicitly allowed rather than left to
  //    the default same-origin browser behaviour — and only from
  //    EDITOR_ORIGIN, since `credentials: true` makes a permissive origin a
  //    session-theft hole.
  //  - `/v1/runtime/*` (ADR-0007/ADR-0010). The visitor-facing writes a
  //    published site makes: form submissions, bookings, event sign-ups,
  //    payment/subscription/cart checkout. These carry no cookie and no
  //    principal (they are gated by per-site/per-IP rate limiting and
  //    Turnstile instead), and the calling origin — <slug>.<platformHost>
  //    or a customer's own custom domain — is never known in advance, so
  //    the policy is wildcard-origin *without* credentials.
  //
  // @fastify/cors answers every preflight from a single global onRequest
  // hook, deliberately: it must reply before any auth plugin, since the
  // browser strips auth headers from a preflight. That hook is app-wide and
  // cannot be excluded per-route without moving routes into a sibling
  // encapsulation context, so the per-request `delegator` is how one hook
  // serves both policies. Before KAN-1255 the single EDITOR_ORIGIN policy
  // answered runtime preflights too, replying 204 with no
  // access-control-allow-origin header — which a browser reads as a refusal,
  // silently breaking every visitor-facing write from any real
  // published-site domain. The hand-written OPTIONS routes the runtime
  // section used to carry never ran: that hook always got there first. They
  // are gone now, so there is one CORS mechanism here and not two.
  const editorOrigins = (process.env.EDITOR_ORIGIN ?? "http://localhost:5173").split(",");
  app.register(cors, {
    delegator(request, done) {
      if (isRuntimeApiPath(request.url)) {
        done(null, { origin: "*", credentials: false });
        return;
      }
      done(null, { origin: editorOrigins, credentials: true });
    },
  });

  // Unauthenticated on purpose — a readiness probe (e2e's webServer check,
  // container healthchecks) shouldn't need a principal to ask "are you up".
  app.get("/health", async () => ({ ok: true }));

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      reply.status(error.statusCode).send({ error: { code: error.code, message: error.message, details: error.details } });
      return;
    }
    // A framework-level rejection (oversized body, malformed JSON) already
    // carries its own 4xx statusCode — surface that as a validation error
    // rather than the internal 500 catch-all below, which is for genuine
    // unexpected failures only.
    if (typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500) {
      reply.status(error.statusCode).send({ error: { code: "validation_error", message: error.message } });
      return;
    }
    app.log.error(error);
    reply.status(500).send({ error: { code: "internal", message: "internal error" } });
  });

  async function requirePrincipal(request: FastifyRequest): Promise<Principal> {
    return resolvePrincipal(pool, request);
  }

  // ---- Dev-only bootstrap (not a product mutation, not in API_MUTATIONS) ----
  // Slice 1's stand-in for real signup — a seeded account gets a browser
  // session with no password. Kept alongside Slice 3's real `/v1/signup` +
  // `/v1/signup/verify` below rather than replaced by them: local dev, CI
  // and this repo's own e2e suite all still seed one account and use this
  // route to get a session for it (SLICES.md: "built on slice 1's identity
  // primitive rather than replacing it").
  app.post("/v1/dev/login", async (request, reply) => {
    const body = parseBody(DevLoginBodySchema, request.body);
    const account = await withTenantContext(pool, {}, (client) => getAccountByEmail(client, body.email));
    if (!account) throw unauthorized("no account with that email — accounts are seeded in slice 1");

    const raw = generateRawToken();
    const session = await withTenantContext(pool, {}, (client) =>
      createSession(client, {
        id: newUlid(),
        accountId: account.id,
        tokenHash: hashToken(raw),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      }),
    );
    reply.setCookie(SESSION_COOKIE, raw, { path: "/", httpOnly: true, expires: session.expiresAt });
    return { accountId: account.id };
  });

  // ---- Dev-only bootstrap: read back what the outbox sender "sent" (not a
  // product mutation, not in API_MUTATIONS) — the e2e/local-dev stand-in for
  // opening an inbox, the same way `/v1/dev/login` stands in for a password. ----
  app.get<{ Querystring: { to?: string } }>("/v1/dev/emails", async (request) => {
    const { to } = request.query;
    return to ? emailOutbox.filter((message) => message.to === to) : emailOutbox;
  });

  // ---- account.signup (Slice 3) ----
  // Real signup, built on top of the same accounts/sessions tables dev/login
  // uses — passwordless, a 6-digit emailed code instead, which fits
  // ADR-0001's non-technical beachhead better than a password-reset flow.
  app.post("/v1/signup", async (request) => {
    const body = parseBody(SignupBodySchema, request.body);
    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const account = await withTenantContext(pool, {}, async (client) => {
      const existing = await getAccountByEmail(client, body.email);
      const account = existing ?? (await createAccount(client, { id: newUlid(), email: body.email }));
      return setVerificationCode(client, account.id, { codeHash: hashToken(code), expiresAt });
    });

    await email.send({
      to: account.email,
      subject: "Your pre-fab verification code",
      text: `Your verification code is ${code}. It expires in 15 minutes.`,
    });

    return { accountId: account.id, status: "pending_verification" as const };
  });

  // ---- account.verifyEmail (Slice 3) ----
  // Verifying mints a session exactly the way dev/login does — the same
  // primitive, reached through a real front door instead of a seeded email.
  app.post("/v1/signup/verify", async (request, reply) => {
    const body = parseBody(VerifyEmailBodySchema, request.body);

    const account = await withTenantContext(pool, {}, (client) => getAccountByEmail(client, body.email));
    const codeMatches = account?.verificationCodeHash === hashToken(body.code);
    const notExpired =
      account?.verificationCodeExpiresAt != null && account.verificationCodeExpiresAt.getTime() > Date.now();
    if (!account || !account.verificationCodeHash || !codeMatches || !notExpired) {
      throw unauthorized("invalid or expired verification code");
    }

    const verified = await withTenantContext(pool, {}, (client) => markEmailVerified(client, account.id));

    const raw = generateRawToken();
    const session = await withTenantContext(pool, {}, (client) =>
      createSession(client, {
        id: newUlid(),
        accountId: verified.id,
        tokenHash: hashToken(raw),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      }),
    );
    reply.setCookie(SESSION_COOKIE, raw, { path: "/", httpOnly: true, expires: session.expiresAt });
    return { accountId: verified.id };
  });

  // ---- account.me (audit H6) — lets the editor show who's signed in, for
  // a header account menu; nothing here needs write access, so this is a
  // query, not a mutation (not in API_MUTATIONS/mutations.ts). ----
  app.get("/v1/account/me", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("only a signed-in session has an account to describe");
    const account = await withTenantContext(pool, {}, (client) => getAccount(client, principal.accountId));
    if (!account) throw notFound("account not found");
    return { id: account.id, email: account.email };
  });

  // ---- account.logout (audit H6) ----
  // Not a control-plane mutation the CLI/MCP need parity for (ADR-0003 /
  // Invariant 1) — the same reasoning `/v1/dev/login` is already exempt
  // from API_MUTATIONS: this is about a *browser cookie session*, and the
  // CLI/MCP never have one (Bearer tokens only, no login/logout concept
  // to begin with). Revokes the session server-side, not just the
  // browser's cookie, so a copied/stolen cookie stops working immediately
  // rather than lingering until its natural 30-day expiry. Safe to call
  // with no session at all — signing out an already-signed-out browser is
  // a no-op, not an error.
  app.post("/v1/logout", async (request, reply) => {
    const cookieToken = (request as FastifyRequest & { cookies: Record<string, string | undefined> }).cookies[SESSION_COOKIE];
    if (cookieToken) {
      await withTenantContext(pool, {}, (client) => deleteSessionByTokenHash(client, hashToken(cookieToken)));
    }
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  // ---- site.create ----
  app.post("/v1/sites", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("sites are created from a signed-in session, not an API token");
    const body = parseBody(CreateSiteBodySchema, request.body);
    // Pre-mint the id so both RLS policies on `sites` can be satisfied at
    // once: sites_owner_access (via accountId) covers the INSERT itself,
    // and site_id being set from the first query onward is what lets the
    // theme/page inserts that follow, in the same transaction, pass
    // tenant_isolation.
    const siteId = newUlid();

    return withTenantContext(pool, { accountId: principal.accountId, siteId }, async (client) => {
      const site = await createSite(client, { id: siteId, slug: body.slug, name: body.name, ownerId: principal.accountId });
      // Slice 8: the owner's role row exists from the same moment the site
      // does — authorizeSite's role lookup has nothing else to go on.
      await addSiteMember(client, { siteId: site.id, accountId: principal.accountId, role: "owner" });
      await createTheme(client, { id: newUlid(), siteId: site.id, tokens: DEFAULT_THEME_TOKENS });

      const page = await createPage(client, { id: newUlid(), siteId: site.id, slug: "home", title: "Home" });
      const heroBlock = {
        id: newUlid(),
        type: HERO_BLOCK_TYPE,
        parent: null,
        order: 1000,
        schemaVersion: 1,
        props: { ...heroDefaultProps },
        responsive: {},
      };
      const written = await writePageDocument(client, {
        pageId: page.id,
        siteId: site.id,
        title: page.title,
        slug: page.slug,
        blocks: [heroBlock],
        expectedVersion: 0,
      });
      if (!written.ok) throw new Error("unreachable: brand-new page cannot already be at a later version");

      return { site, page: written.document };
    });
  });

  // ---- template.list ----
  // Not a mutation (a plain read), same as site.list/site.get above — no
  // API_MUTATIONS entry, but still worth a read here since agents (R14
  // spirit) and the editor's template gallery both need to enumerate what's
  // available before forking one.
  app.get("/v1/templates", async () => TEMPLATE_MANIFESTS);

  // ---- template thumbnail (KAN-1206) ----
  // Unauthenticated static file, same reasoning as `/v1/assets/:filename`
  // above: the editor's template gallery renders these in a plain `<img>`
  // before a visitor has ever signed in, so there is no token to check.
  // `:id` is validated against the fixed TEMPLATE_MANIFESTS list rather
  // than trusted as a filesystem path — templateThumbnailPath throws for
  // anything not already one of those known-good ids, so this can never
  // be used to read an arbitrary file off disk.
  app.get<{ Params: { id: string } }>("/v1/templates/:id/thumbnail", async (request, reply) => {
    const manifest = TEMPLATE_MANIFESTS.find((t) => t.id === request.params.id);
    if (!manifest) throw notFound(`unknown template "${request.params.id}"`);
    const filePath = templateThumbnailPath(manifest.id);
    try {
      await stat(filePath);
    } catch {
      throw notFound("not found");
    }
    reply.type("image/jpeg");
    return reply.send(createReadStream(filePath));
  });

  // ---- site.createFromTemplate (Slice 3 / ADR-0011) ----
  // Fork-on-use: every page and block gets a fresh ULID (rekeyPageForFork),
  // so two forks of the same template are independent from the moment
  // they're created — never `push`'s id-preserving write, which is the
  // right choice for round-tripping a site back to itself but the wrong
  // one here. Templates are seeds; they never receive upstream updates
  // (ADR-0011).
  app.post<{ Params: { templateId: string } }>("/v1/templates/:templateId/use", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("sites are created from a signed-in session, not an API token");
    const body = parseBody(CreateSiteFromTemplateBodySchema, request.body);

    const manifest = TEMPLATE_MANIFESTS.find((t) => t.id === request.params.templateId);
    if (!manifest) throw notFound(`unknown template "${request.params.templateId}"`);
    const checkout = await loadTemplateCheckout(manifest.id);

    const siteId = newUlid();

    return withTenantContext(pool, { accountId: principal.accountId, siteId }, async (client) => {
      // `sites.slug` is UNIQUE and global across every account (KAN-1279):
      // unlike a page slug, which is scoped to one site, two accounts (or
      // one account forking the same template twice) can easily collide on
      // the template's own id as a starting slug. Translate it the same way
      // KAN-1272 already does for page.create, rather than let it fall
      // through to the generic 500 handler.
      const site = await createSite(client, { id: siteId, slug: body.slug, name: body.name, ownerId: principal.accountId }).catch(
        (error) => {
          if (isUniqueViolation(error)) {
            throw conflict(`the site slug "${body.slug}" is already taken`, { slug: body.slug });
          }
          throw error;
        },
      );
      await addSiteMember(client, { siteId: site.id, accountId: principal.accountId, role: "owner" });
      await createTheme(client, { id: newUlid(), siteId: site.id, tokens: checkout.theme });

      const pages: PageDocument[] = [];
      for (const templatePage of checkout.pages) {
        const created = await createPage(client, { id: newUlid(), siteId: site.id, slug: templatePage.slug, title: templatePage.title });
        const rekeyed = rekeyPageForFork(templatePage, { siteId: site.id, pageId: created.id });
        const written = await writePageDocument(client, {
          pageId: created.id,
          siteId: site.id,
          title: rekeyed.title,
          slug: rekeyed.slug,
          blocks: rekeyed.blocks,
          // Template checkout files on disk are read as a plain, unvalidated
          // cast to PageDocument (packages/templates/src/server.ts) rather
          // than through PageDocumentSchema, so a template authored before
          // ADR-0014 has no `layoutMode` key at runtime despite the type
          // saying otherwise — default it the same way every other
          // pre-migration document defaults, rather than trust the cast.
          layoutMode: rekeyed.layoutMode ?? "flow",
          expectedVersion: 0,
        });
        if (!written.ok) throw new Error("unreachable: brand-new page cannot already be at a later version");
        pages.push(written.document);
      }

      return { site, pages, templateId: manifest.id };
    });
  });

  // ---- site.clone (PRE-78): duplicate a site's theme and pages (not its
  // posts, products, domains, form settings or bookings: those are content
  // and configuration that belong to the original). Same fork discipline as
  // template use: every page and block gets a fresh ULID. ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/clone", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("sites are cloned from a signed-in session, not an API token");
    const { siteId: sourceId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(CreateSiteFromTemplateBodySchema, request.body);

    const source = await withTenantContext(pool, { siteId: sourceId }, async (client) => {
      const theme = await getTheme(client, sourceId);
      if (!theme) throw notFound("theme not found");
      const refs = await listPagesForSite(client, sourceId);
      const pages: PageDocument[] = [];
      for (const ref of refs) {
        const doc = await getPageDocument(client, ref.id);
        if (doc) pages.push(doc);
      }
      return { theme, pages };
    });

    const siteId = newUlid();
    return withTenantContext(pool, { accountId: principal.accountId, siteId }, async (client) => {
      const site = await createSite(client, { id: siteId, slug: body.slug, name: body.name, ownerId: principal.accountId }).catch(
        (error) => {
          if (isUniqueViolation(error)) throw conflict(`the site slug "${body.slug}" is already taken`, { slug: body.slug });
          throw error;
        },
      );
      await addSiteMember(client, { siteId: site.id, accountId: principal.accountId, role: "owner" });
      await createTheme(client, { id: newUlid(), siteId: site.id, tokens: source.theme.tokens });

      const pages: PageDocument[] = [];
      for (const sourcePage of source.pages) {
        const created = await createPage(client, { id: newUlid(), siteId: site.id, slug: sourcePage.slug, title: sourcePage.title });
        const rekeyed = rekeyPageForFork(sourcePage, { siteId: site.id, pageId: created.id });
        const written = await writePageDocument(client, {
          pageId: created.id,
          siteId: site.id,
          title: rekeyed.title,
          slug: rekeyed.slug,
          blocks: rekeyed.blocks,
          layoutMode: rekeyed.layoutMode ?? "flow",
          seo: rekeyed.seo,
          expectedVersion: 0,
        });
        if (!written.ok) throw new Error("unreachable: brand-new page cannot already be at a later version");
        pages.push(written.document);
      }
      return { site, pages, clonedFrom: sourceId };
    });
  });

  // ---- site.list / site.get ----
  app.get("/v1/sites", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("listing sites requires a signed-in session");
    return withTenantContext(pool, { accountId: principal.accountId }, (client) =>
      listSitesForAccount(client, principal.accountId),
    );
  });

  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const site = await withTenantContext(pool, { siteId }, (client) => getSite(client, siteId));
    if (!site) throw notFound("site not found");
    // KAN-1253: every site already has a free, unauthenticated public
    // address at <slug>.<platformHost> (R1) — surfaced here so editor UI
    // (DomainsPanel) can show it without hardcoding platformHost itself.
    return { ...site, publicUrl: publicSiteUrl(site.slug) };
  });

  // ---- theme.get / theme.update ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/theme", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const theme = await withTenantContext(pool, { siteId }, (client) => getTheme(client, siteId));
    if (!theme) throw notFound("theme not found");
    return theme;
  });

  app.put<{ Params: { siteId: string } }>("/v1/sites/:siteId/theme", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(UpdateThemeBodySchema, request.body);
    return withTenantContext(pool, { siteId }, (client) => updateThemeTokens(client, siteId, body.tokens));
  });

  // ---- page.create ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/pages", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(CreatePageBodySchema, request.body);
    // KAN-1272: `pages(site_id, slug)` is UNIQUE, so a second page claiming
    // a slug the site already uses is a plain, expected user error — not
    // an internal fault. The database is the only thing that can actually
    // arbitrate it (a SELECT-then-INSERT pre-check races), so the
    // constraint stays the arbiter and its violation is translated here
    // into the 409 the CLI already maps to exit code 2 (R13). Unlike
    // posts/products, a page slug is never silently deduped: it *is* the
    // page's public URL, so renaming it behind the author's back would be
    // the wrong answer.
    return withTenantContext(pool, { siteId }, async (client) => {
      try {
        return await createPage(client, { id: newUlid(), siteId, slug: body.slug, title: body.title });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw conflict(`a page with the slug "${body.slug}" already exists on this site`, { slug: body.slug });
        }
        throw error;
      }
    });
  });

  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/pages", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, (client) => listPagesForSite(client, siteId));
  });

  app.get<{ Params: { siteId: string; pageId: string } }>("/v1/sites/:siteId/pages/:pageId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const document = await withTenantContext(pool, { siteId }, (client) => getPageDocument(client, request.params.pageId));
    if (!document || document.siteId !== siteId) throw notFound("page not found");
    return document;
  });

  // ---- page.write — the core mutation (ADR-0003 / ADR-0006 / R17 / R18) ----
  app.put<{ Params: { siteId: string; pageId: string } }>("/v1/sites/:siteId/pages/:pageId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const { pageId } = request.params;
    const body = parseBody(WritePageBodySchema, request.body);

    const candidate: PageDocument = {
      id: pageId,
      siteId,
      slug: body.slug,
      title: body.title,
      schemaVersion: 1,
      version: body.expectedVersion,
      layoutMode: body.layoutMode,
      ...(body.seo ? { seo: body.seo } : {}),
      blocks: body.blocks,
    };

    // R18: validated as a whole, wholesale-rejected as a whole — never a
    // partial apply. Also migrates each known block's props forward.
    const validated = validatePageDocument(candidate, blockSchemaRegistry);
    if (!validated.ok) {
      throw validationError("document failed validation", validated.issues);
    }

    return withTenantContext(pool, { siteId }, async (client) => {
      // A pageId that exists but belongs to a different site is invisible
      // under this transaction's RLS context either way — but checked
      // explicitly here (matching the GET route just above) so it surfaces
      // as a 404, not as writePageDocument's internal "page vanished"
      // error falling through to a 500.
      const existing = await getPageDocument(client, pageId);
      if (!existing || existing.siteId !== siteId) throw notFound("page not found");

      // KAN-1272: renaming a page onto a slug another page on this site
      // already holds trips the same `pages(site_id, slug)` UNIQUE
      // constraint page.create does, and deserves the same clean 409
      // rather than an opaque 500.
      let result;
      try {
        result = await writePageDocument(client, {
          pageId,
          siteId,
          title: validated.document.title,
          slug: validated.document.slug,
          blocks: validated.document.blocks,
          layoutMode: validated.document.layoutMode,
          seo: validated.document.seo,
          expectedVersion: body.expectedVersion,
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw conflict(`a page with the slug "${validated.document.slug}" already exists on this site`, {
            slug: validated.document.slug,
          });
        }
        throw error;
      }

      if (!result.ok) {
        // R17: stale-version writes are rejected with the current state and
        // a diff, never silently lost.
        const diff = diffPageDocuments(result.current, candidate);
        throw conflict("page has moved on since expectedVersion", { current: result.current, diff });
      }

      return result.document;
    });
  });

  // ---- post.create (Slice 5) ----
  // An omitted slug is auto-generated from the title and deduped against
  // the site's existing posts — the same discipline @prefab/schema's
  // `dedupeSlug` gets unit-tested against directly.
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/posts", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(CreatePostBodySchema, request.body);

    return withTenantContext(pool, { siteId }, async (client) => {
      const existingSlugs = await listPostSlugsForSite(client, siteId);
      const slug = body.slug ? dedupeSlug(body.slug, existingSlugs) : dedupeSlug(slugify(body.title), existingSlugs);
      const date = body.date ?? new Date().toISOString().slice(0, 10);

      return createPost(client, {
        id: newUlid(),
        siteId,
        slug,
        title: body.title,
        date,
        author: body.author,
        tags: body.tags,
        cover: body.cover,
        body: body.body,
        locale: body.locale,
        status: body.status,
      });
    });
  });

  // ---- post.list ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/posts", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListPostsQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listPostsForSite(client, siteId, query));
  });

  // ---- post.get ----
  app.get<{ Params: { siteId: string; postId: string } }>("/v1/sites/:siteId/posts/:postId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const post = await withTenantContext(pool, { siteId }, (client) => getPost(client, request.params.postId));
    if (!post || post.siteId !== siteId) throw notFound("post not found");
    return post;
  });

  // ---- post.write — the collection's core mutation, same discipline as page.write (ADR-0006/R17/R18) ----
  app.put<{ Params: { siteId: string; postId: string } }>("/v1/sites/:siteId/posts/:postId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const { postId } = request.params;
    const body = parseBody(WritePostBodySchema, request.body);

    const candidate: PostDocument = {
      id: postId,
      siteId,
      slug: body.slug,
      title: body.title,
      schemaVersion: 1,
      version: body.expectedVersion,
      date: body.date,
      author: body.author,
      tags: body.tags,
      cover: body.cover,
      body: body.body,
      locale: body.locale,
      status: body.status,
    };
    const validated = validatePostDocument(candidate);
    if (!validated.ok) throw validationError("post failed validation", validated.issues);

    return withTenantContext(pool, { siteId }, async (client) => {
      const existing = await getPost(client, postId);
      if (!existing || existing.siteId !== siteId) throw notFound("post not found");

      const result = await writePost(client, {
        postId,
        siteId,
        slug: validated.document.slug,
        title: validated.document.title,
        date: validated.document.date,
        author: validated.document.author,
        tags: validated.document.tags,
        cover: validated.document.cover,
        body: validated.document.body,
        locale: validated.document.locale,
        status: validated.document.status,
        expectedVersion: body.expectedVersion,
      });

      if (!result.ok) {
        throw conflict("post has moved on since expectedVersion", {
          current: result.current,
          diff: diffPostDocuments(result.current, candidate),
        });
      }
      return result.document;
    });
  });

  // ---- product.create (KAN-1244 / ADR-0018) ----
  // Same auto-slug discipline as post.create. `stockCount` omitted defaults
  // to 0 for a physical product (the default fulfillmentType) or null for
  // a digital/service one — the pairing validateProductDocument enforces,
  // resolved here rather than left ambiguous the way `date` is resolved
  // for a post.
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/products", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(CreateProductBodySchema, request.body);

    return withTenantContext(pool, { siteId }, async (client) => {
      const existingSlugs = await listProductSlugsForSite(client, siteId);
      const slug = body.slug ? dedupeSlug(body.slug, existingSlugs) : dedupeSlug(slugify(body.title), existingSlugs);
      const fulfillmentType = body.fulfillmentType ?? "physical";
      const stockCount = body.stockCount !== undefined ? body.stockCount : fulfillmentType === "physical" ? 0 : null;

      const candidate = {
        id: newUlid(),
        siteId,
        slug,
        title: body.title,
        schemaVersion: 1,
        version: 0,
        description: body.description ?? "",
        images: body.images ?? [],
        price: body.price,
        currency: body.currency ?? "usd",
        fulfillmentType,
        stockCount,
        successMessage: body.successMessage ?? "Thank you for your purchase.",
        status: body.status ?? "draft",
      };
      const validated = validateProductDocument(candidate);
      if (!validated.ok) throw validationError("product failed validation", validated.issues);

      return createProduct(client, {
        id: validated.document.id,
        siteId,
        slug: validated.document.slug,
        title: validated.document.title,
        description: validated.document.description,
        images: validated.document.images,
        price: validated.document.price,
        currency: validated.document.currency,
        fulfillmentType: validated.document.fulfillmentType,
        stockCount: validated.document.stockCount,
        successMessage: validated.document.successMessage,
        status: validated.document.status,
      });
    });
  });

  // ---- product.list ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/products", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListProductsQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listProductsForSite(client, siteId, query));
  });

  // ---- product.get ----
  app.get<{ Params: { siteId: string; productId: string } }>("/v1/sites/:siteId/products/:productId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const product = await withTenantContext(pool, { siteId }, (client) => getProduct(client, request.params.productId));
    if (!product || product.siteId !== siteId) throw notFound("product not found");
    return product;
  });

  // ---- product.write — the collection's core mutation, same discipline as post.write (ADR-0006/R17/R18) ----
  app.put<{ Params: { siteId: string; productId: string } }>("/v1/sites/:siteId/products/:productId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const { productId } = request.params;
    const body = parseBody(WriteProductBodySchema, request.body);

    const candidate: ProductDocument = {
      id: productId,
      siteId,
      slug: body.slug,
      title: body.title,
      schemaVersion: 1,
      version: body.expectedVersion,
      description: body.description,
      images: body.images,
      price: body.price,
      currency: body.currency,
      fulfillmentType: body.fulfillmentType,
      stockCount: body.stockCount,
      successMessage: body.successMessage,
      status: body.status,
    };
    const validated = validateProductDocument(candidate);
    if (!validated.ok) throw validationError("product failed validation", validated.issues);

    return withTenantContext(pool, { siteId }, async (client) => {
      const existing = await getProduct(client, productId);
      if (!existing || existing.siteId !== siteId) throw notFound("product not found");

      const result = await writeProduct(client, {
        productId,
        siteId,
        slug: validated.document.slug,
        title: validated.document.title,
        description: validated.document.description,
        images: validated.document.images,
        price: validated.document.price,
        currency: validated.document.currency,
        fulfillmentType: validated.document.fulfillmentType,
        stockCount: validated.document.stockCount,
        successMessage: validated.document.successMessage,
        status: validated.document.status,
        expectedVersion: body.expectedVersion,
      });

      if (!result.ok) {
        throw conflict("product has moved on since expectedVersion", {
          current: result.current,
          diff: diffProductDocuments(result.current, candidate),
        });
      }
      return result.document;
    });
  });

  // ---- KAN-1246 / ADR-0018 (part 3 addendum): orders, inventory and
  // fulfillment. An "order" is a cart_checkout_records row once its status
  // moves to 'completed' — see that ADR addendum's point 1 for why there is
  // no separate orders table/route prefix; this deliberately lives under
  // /v1/sites/:siteId/orders (an owner-facing name), not
  // /v1/sites/:siteId/cart-checkout-records, since "order" is what an owner
  // actually calls it. ----

  // ---- order.list ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/orders", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListOrdersQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listCartCheckoutRecordsForSite(client, siteId, query));
  });

  // ---- order.get: the header (cart_checkout_records row) plus its own line items ----
  app.get<{ Params: { siteId: string; orderId: string } }>("/v1/sites/:siteId/orders/:orderId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const { orderId } = request.params;
    return withTenantContext(pool, { siteId }, async (client) => {
      const order = await getCartCheckoutRecordById(client, siteId, orderId);
      if (!order) throw notFound("order not found");
      const items = await listOrderItemsForCartCheckoutRecord(client, siteId, orderId);
      return { order, items };
    });
  });

  // ---- order.export: CSV/JSON, one row per order_item, joined against its
  // own order header for buyerEmail — mirrors submission.export/
  // eventSignup.export exactly. ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/orders/export", async (request, reply) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const query = parseQuery(ExportOrdersQuerySchema, request.query);

    const rows = await withTenantContext(pool, { siteId }, (client) => listAllOrderItemsForExport(client, siteId));

    if (query.format === "json") {
      return rows.map((row) => ({
        orderId: row.cartCheckoutRecordId,
        orderItemId: row.id,
        orderCreatedAt: row.orderCreatedAt,
        buyerEmail: row.buyerEmail,
        productId: row.productId,
        title: row.title,
        quantity: row.quantity,
        unitAmount: row.unitAmount,
        currency: row.currency,
        fulfillmentType: row.fulfillmentType,
        status: row.status,
        trackingNumber: row.trackingNumber,
        oversold: row.oversold,
      }));
    }

    const columns = [
      "orderId",
      "orderItemId",
      "orderCreatedAt",
      "buyerEmail",
      "productId",
      "title",
      "quantity",
      "unitAmount",
      "currency",
      "fulfillmentType",
      "status",
      "trackingNumber",
      "oversold",
    ];
    const csvRows = rows.map((row) => ({
      orderId: row.cartCheckoutRecordId,
      orderItemId: row.id,
      orderCreatedAt: row.orderCreatedAt.toISOString(),
      buyerEmail: row.buyerEmail ?? "",
      productId: row.productId,
      title: row.title,
      quantity: String(row.quantity),
      unitAmount: String(row.unitAmount),
      currency: row.currency,
      fulfillmentType: row.fulfillmentType,
      status: row.status,
      trackingNumber: row.trackingNumber ?? "",
      oversold: String(row.oversold),
    }));
    reply.type("text/csv; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="${siteId}-orders.csv"`);
    return reply.send(toCsv(columns, csvRows));
  });

  // ---- order.markShipped: the one owner-driven fulfillment transition this
  // card wires a mutation for (unfulfilled -> shipped, free-text tracking
  // number) — see the ADR addendum's point 6 for why "mark delivered" for a
  // physical line has no mutation yet. Guarded by markOrderItemShipped's own
  // `AND status = 'unfulfilled'` (no matching row -> 404, same "no side
  // effect on a mismatched precondition" discipline booking.cancel's own
  // cancelBookingAsOwner already follows). ----
  app.post<{ Params: { siteId: string; orderItemId: string } }>("/v1/sites/:siteId/orders/items/:orderItemId/ship", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const { orderItemId } = request.params;
    const body = parseBody(MarkOrderItemShippedBodySchema, request.body);

    return withTenantContext(pool, { siteId }, async (client) => {
      const existing = await getOrderItem(client, siteId, orderItemId);
      if (!existing) throw notFound("order item not found");
      const updated = await markOrderItemShipped(client, siteId, orderItemId, body.trackingNumber);
      if (!updated) throw conflict("order item is not 'unfulfilled' (already shipped/delivered, or not a physical line)", { current: existing });
      return updated;
    });
  });

  // ---- form.configure (Slice 6) — notification email and webhook
  // settings for a Form block, kept out of the site tree entirely (R20):
  // `forms.fields`/`heading`/`submitLabel` are snapshotted from block
  // props at publish time (see publish.create below), never written here. ----
  app.put<{ Params: { siteId: string; formId: string } }>("/v1/sites/:siteId/forms/:formId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(ConfigureFormBodySchema, request.body);
    return withTenantContext(pool, { siteId }, (client) =>
      upsertFormSettings(client, {
        formId: request.params.formId,
        siteId,
        notifyEmail: body.notifyEmail ?? null,
        webhookUrl: body.webhookUrl ?? null,
        webhookSecret: body.webhookSecret ?? null,
      }),
    );
  });

  // ---- form.get: the manifest + current settings together, for the dashboard ----
  app.get<{ Params: { siteId: string; formId: string } }>("/v1/sites/:siteId/forms/:formId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, async (client) => {
      const form = await getForm(client, siteId, request.params.formId);
      const settings = await getFormSettings(client, siteId, request.params.formId);
      return { form, settings };
    });
  });

  // ---- submission.list ----
  app.get<{ Params: { siteId: string; formId: string } }>("/v1/sites/:siteId/forms/:formId/submissions", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListSubmissionsQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listSubmissions(client, siteId, request.params.formId, query));
  });

  // ---- KAN-1264: owner-facing read of a form's webhook delivery history,
  // any status — mirrors payment.list exactly (a genuinely new mutation
  // surface for reads, but ADR-0003's three-surface parity requirement
  // applies to mutations, not reads: findUncoveredMutations only walks
  // API_MUTATIONS, and this route has no `mutation:` entry there). Returns
  // the delivery rows as-is (secret included) the same way form.get
  // already returns a form's configured webhookSecret to its own owner —
  // no separate projection needed, same reasoning ListPaymentsResult's own
  // route comment gives for not adding one. ----
  app.get<{ Params: { siteId: string; formId: string } }>("/v1/sites/:siteId/forms/:formId/webhook-deliveries", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListWebhookDeliveriesQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listWebhookDeliveries(client, siteId, request.params.formId, query));
  });

  // ---- submission.export: CSV/JSON, one column per declared field plus
  // submitted-at and notify-status (SLICES.md: "CSV/JSON export") ----
  app.get<{ Params: { siteId: string; formId: string } }>(
    "/v1/sites/:siteId/forms/:formId/submissions/export",
    async (request, reply) => {
      const principal = await requirePrincipal(request);
      const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
      const { formId } = request.params;
      const query = parseQuery(ExportSubmissionsQuerySchema, request.query);

      const { form, submissions } = await withTenantContext(pool, { siteId }, async (client) => {
        const form = await getForm(client, siteId, formId);
        const submissions = await listAllSubmissionsForExport(client, siteId, formId);
        return { form, submissions };
      });
      if (!form) throw notFound("form not found");

      if (query.format === "json") {
        return submissions.map((s) => ({ id: s.id, createdAt: s.createdAt, notifyStatus: s.notifyStatus, values: s.values }));
      }

      const columns = ["id", "createdAt", "notifyStatus", ...form.fields.map((f) => f.name)];
      const rows = submissions.map((s) => ({
        id: s.id,
        createdAt: s.createdAt.toISOString(),
        notifyStatus: s.notifyStatus,
        ...Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, String(v)])),
      }));
      reply.type("text/csv; charset=utf-8");
      reply.header("content-disposition", `attachment; filename="${formId}-submissions.csv"`);
      return reply.send(toCsv(columns, rows));
    },
  );

  // ---- contacts.export (PRE-77): consented newsletter sign-ups across the
  // site's forms. A read, so no ADR-0003 mutation entry. ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/contacts/export", async (request, reply) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const query = parseQuery(ExportSubmissionsQuerySchema, request.query);
    const contacts = await withTenantContext(pool, { siteId }, (client) => listContactsForSite(client, siteId));
    if (query.format === "json") {
      return contacts.map((c) => ({ email: c.email, firstSeenAt: c.firstSeenAt, forms: c.forms }));
    }
    reply.type("text/csv; charset=utf-8");
    reply.header("content-disposition", 'attachment; filename="contacts.csv"');
    return reply.send(
      toCsv(
        ["email", "firstSeenAt", "forms"],
        contacts.map((c) => ({ email: c.email, firstSeenAt: c.firstSeenAt.toISOString(), forms: c.forms.join("; ") })),
      ),
    );
  });

  // ---- submission.delete: per-record deletion for PDPA/GDPR (SLICES.md) ----
  app.delete<{ Params: { siteId: string; formId: string; submissionId: string } }>(
    "/v1/sites/:siteId/forms/:formId/submissions/:submissionId",
    async (request) => {
      const principal = await requirePrincipal(request);
      const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
      const { submissionId } = request.params;
      const existing = await withTenantContext(pool, { siteId }, (client) => getSubmission(client, siteId, submissionId));
      if (!existing || existing.formId !== request.params.formId) throw notFound("submission not found");
      await withTenantContext(pool, { siteId }, (client) => deleteSubmission(client, siteId, submissionId));
      return { removed: true };
    },
  );

  // ---- submission.get: one record, for per-record PDPA/GDPR export ----
  app.get<{ Params: { siteId: string; formId: string; submissionId: string } }>(
    "/v1/sites/:siteId/forms/:formId/submissions/:submissionId",
    async (request) => {
      const principal = await requirePrincipal(request);
      const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
      const existing = await withTenantContext(pool, { siteId }, (client) => getSubmission(client, siteId, request.params.submissionId));
      if (!existing || existing.formId !== request.params.formId) throw notFound("submission not found");
      return existing;
    },
  );

  // ---- asset.upload ----
  // JSON + base64 rather than multipart: keeps this mutation identical in
  // shape across all three surfaces (ADR-0003) — the CLI reads a local
  // file and base64-encodes it exactly the way MCP's tool input schema
  // and a fetch() body both already expect, with no separate multipart
  // client needed on any surface.
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/assets", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId, accountId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(UploadAssetBodySchema, request.body);

    let bytes: Buffer;
    try {
      bytes = Buffer.from(body.dataBase64, "base64");
    } catch {
      throw validationError("dataBase64 is not valid base64");
    }
    const MAX_BYTES = 8 * 1024 * 1024;
    if (bytes.length === 0 || bytes.length > MAX_BYTES) {
      throw validationError(`asset must be between 1 byte and ${MAX_BYTES} bytes`);
    }

    const sha256 = sha256Hex(bytes);

    // Dedup by hash (integration test: "Asset upload deduplicates
    // identical files by hash") — an identical re-upload returns the
    // existing row untouched rather than writing a second copy or a
    // second DB row.
    const existing = await withTenantContext(pool, { siteId }, (client) => getAssetBySha256(client, siteId, sha256));
    if (existing) return existing;

    const ext = extensionFor(body.contentType, body.filename);
    const key = `${sha256}${ext}`;
    await writeAssetFile(assetStoreDir, key, bytes);

    const { width, height, variants } = await processImage(assetStoreDir, sha256, body.contentType, bytes);

    const asset = await withTenantContext(pool, { siteId }, (client) =>
      createAsset(client, {
        id: newUlid(),
        siteId,
        sha256,
        contentType: body.contentType,
        byteSize: bytes.length,
        filename: body.filename,
        width: width || null,
        height: height || null,
        variants,
        createdBy: accountId,
      }),
    );

    return asset;
  });

  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/assets", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, (client) => listAssetsForSite(client, siteId));
  });

  // ---- serving a stored asset's bytes: unauthenticated, like bundle
  // serving below — a published page's <img> tag has no API token to
  // send, and the filename is itself the content address (sha256[-wN]),
  // so there is nothing to authorize a GET against. ----
  const ASSET_CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
  };

  app.get<{ Params: { filename: string } }>("/v1/assets/:filename", async (request, reply) => {
    const { filename } = request.params;
    if (!/^[a-f0-9]{64}(-w\d+)?\.\w+$/.test(filename)) throw notFound("not found");
    try {
      const bytes = await readAssetFile(assetStoreDir, filename);
      const ext = path.extname(filename);
      reply.type(ASSET_CONTENT_TYPE_BY_EXTENSION[ext] ?? "application/octet-stream");
      return reply.send(bytes);
    } catch {
      throw notFound("not found");
    }
  });

  // ---- token.create ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/tokens", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("tokens are minted from a signed-in session, not another token");
    const { siteId, accountId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const body = parseBody(CreateTokenBodySchema, request.body);

    const raw = generateRawToken();
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const token = await withTenantContext(pool, { siteId, accountId }, (client) =>
      createApiToken(client, { id: newUlid(), siteId, accountId, name: body.name, tokenHash: hashToken(raw), expiresAt }),
    );

    return { id: token.id, name: token.name, token: raw, expiresAt: token.expiresAt };
  });

  // ---- domain.add / domain.list (Slice 4, ADR-0007) ----
  function dnsInstructionForDomain(hostname: string): DnsInstruction {
    const classification = classifyDomain(hostname, platformHost);
    return dnsInstructionFor(classification, platformCnameTarget);
  }

  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/domains", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId, accountId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const body = parseBody(AddDomainBodySchema, request.body);

    // Slice 8's first plan gate (ADR-0012): custom domains are the free
    // tier's paid line. A `past_due` grace-period account keeps full
    // access — only an actually `canceled` subscription is blocked, same
    // as free (lib/subscriptions.ts's canAddCustomDomain).
    const subscription = await withTenantContext(pool, {}, (client) => getOrCreateSubscription(client, newUlid(), accountId));
    if (!canAddCustomDomain(subscription)) {
      throw planRequired("custom domains require the pro plan — upgrade to add one");
    }

    const hostname = normalizeHostname(body.hostname);
    let classification;
    try {
      classification = classifyDomain(hostname, platformHost);
    } catch (error) {
      if (error instanceof DomainValidationError) throw validationError(error.message);
      throw error;
    }

    const created = await domainProvider.createCustomHostname(hostname);

    const domain = await withTenantContext(pool, { siteId, accountId }, (client) =>
      createCustomDomain(client, {
        id: newUlid(),
        siteId,
        hostname,
        isApex: classification.isApex,
        providerHostnameId: created.providerHostnameId,
        cnameTarget: platformCnameTarget,
        createdBy: accountId,
      }),
    );

    return { domain, dnsInstruction: dnsInstructionForDomain(hostname) };
  });

  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/domains", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const domains = await withTenantContext(pool, { siteId }, (client) => listCustomDomainsForSite(client, siteId));
    return domains.map((domain) => ({ domain, dnsInstruction: dnsInstructionForDomain(domain.hostname) }));
  });

  // ---- domain.verify (Slice 4): re-checks the provider now, rather than waiting for the next lazy poll ----
  app.post<{ Params: { siteId: string; domainId: string } }>(
    "/v1/sites/:siteId/domains/:domainId/verify",
    async (request) => {
      const principal = await requirePrincipal(request);
      const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
      const { domainId } = request.params;

      const domain = await withTenantContext(pool, { siteId }, (client) => getCustomDomain(client, siteId, domainId));
      if (!domain) throw notFound("domain not found");
      if (!domain.providerHostnameId) {
        return { domain, dnsInstruction: dnsInstructionForDomain(domain.hostname) };
      }

      const status = await domainProvider.getCustomHostnameStatus(domain.providerHostnameId);
      const updated = await withTenantContext(pool, { siteId }, (client) =>
        updateCustomDomainStatus(client, domainId, {
          status: mapProviderStatus(status.status),
          verificationError: status.verificationErrors.length > 0 ? status.verificationErrors.join("; ") : null,
        }),
      );

      return { domain: updated, dnsInstruction: dnsInstructionForDomain(updated.hostname) };
    },
  );

  // ---- domain.remove (Slice 4): deprovisioning the provider hostname is best-effort — the DB row is what actually controls whether this build's host-routing serves the domain, so it is removed regardless of whether the provider call succeeds. ----
  app.delete<{ Params: { siteId: string; domainId: string } }>("/v1/sites/:siteId/domains/:domainId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const { domainId } = request.params;

    const domain = await withTenantContext(pool, { siteId }, (client) => getCustomDomain(client, siteId, domainId));
    if (!domain) throw notFound("domain not found");

    if (domain.providerHostnameId) {
      try {
        await domainProvider.deleteCustomHostname(domain.providerHostnameId);
      } catch (error) {
        app.log.error(error, "failed to deprovision custom hostname with the domain provider — removing our record anyway");
      }
    }

    await withTenantContext(pool, { siteId }, (client) => deleteCustomDomain(client, siteId, domainId));
    return { removed: true };
  });

  // ---- Dev-only: drive the fake domain provider's state, the same "dev-only
  // bootstrap, not a product mutation" pattern as /v1/dev/login and
  // /v1/dev/emails — how e2e and local dev simulate DNS propagation
  // completing (or failing) with no real DNS involved. A no-op 404 when the
  // real Cloudflare provider is configured, since there is nothing fake to advance. ----
  app.post<{ Params: { providerHostnameId: string } }>(
    "/v1/dev/domains/:providerHostnameId/advance",
    async (request) => {
      if (!(domainProvider instanceof FakeDomainProvider)) {
        throw notFound("the fake domain provider is not in use — nothing to advance");
      }
      const body = parseBody(AdvanceFakeDomainBodySchema, request.body);
      domainProvider.advance(request.params.providerHostnameId, body.status, body.verificationErrors ?? []);
      return { ok: true };
    },
  );

  // ---- member.invite / member.list / member.updateRole / member.remove
  // (Slice 8): owner/editor/viewer roles, the same site_members table
  // authorizeSite's role lookup itself reads. Invite-only by email — the
  // invited account must already exist (this repo's dev-only email outbox
  // has no separate "invite" notification to send, so there is nothing to
  // build here beyond what SLICES.md's own test list asks for: role
  // enforcement, not an invitation-email flow). ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/members", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const body = parseBody(InviteMemberBodySchema, request.body);

    return withTenantContext(pool, { siteId }, async (client) => {
      const account = await getAccountByEmail(client, body.email);
      if (!account) throw notFound("no account with that email — the invited person must sign up first");
      const existingRole = await getSiteMemberRole(client, siteId, account.id);
      if (existingRole) throw conflict(`${body.email} is already a member of this site`);
      return addSiteMember(client, { siteId, accountId: account.id, role: body.role });
    });
  });

  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/members", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, (client) => listSiteMembers(client, siteId));
  });

  app.put<{ Params: { siteId: string; accountId: string } }>("/v1/sites/:siteId/members/:accountId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const body = parseBody(UpdateMemberRoleBodySchema, request.body);
    const targetAccountId = request.params.accountId;

    return withTenantContext(pool, { siteId }, async (client) => {
      const existingRole = await getSiteMemberRole(client, siteId, targetAccountId);
      if (!existingRole) throw notFound("that account is not a member of this site");
      if (existingRole === "owner") throw forbidden("the site owner's role cannot be changed");
      const updated = await updateSiteMemberRole(client, siteId, targetAccountId, body.role);
      if (!updated) throw notFound("that account is not a member of this site");
      return updated;
    });
  });

  app.delete<{ Params: { siteId: string; accountId: string } }>("/v1/sites/:siteId/members/:accountId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const targetAccountId = request.params.accountId;

    return withTenantContext(pool, { siteId }, async (client) => {
      const existingRole = await getSiteMemberRole(client, siteId, targetAccountId);
      if (!existingRole) throw notFound("that account is not a member of this site");
      if (existingRole === "owner") throw forbidden("the site owner cannot be removed");
      await removeSiteMember(client, siteId, targetAccountId);
      return { removed: true };
    });
  });

  // ---- plan.upgrade / plan.cancel / subscription.get (Slice 8, ADR-0012):
  // *our* billing, account-level (not site-scoped — an account's plan
  // covers every site it owns), and reachable only from a signed-in
  // session, never an API token — the same restriction token.create
  // already applies to site-level administration, for the same reason:
  // billing is not something a scoped, revocable site token should be
  // able to touch. ----
  app.get("/v1/account/subscription", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("billing is read from a signed-in session, not an API token");
    return withTenantContext(pool, {}, (client) => getOrCreateSubscription(client, newUlid(), principal.accountId));
  });

  // ---- usage.get: per-site counts for the current UTC month plus all-time.
  // Read from the tenant tables under RLS — no new store. ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/usage", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, (client) => getSiteUsage(client, siteId));
  });

  app.post("/v1/account/plan", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("billing is managed from a signed-in session, not an API token");
    parseBody(UpgradePlanBodySchema, request.body);

    const subscription = await withTenantContext(pool, {}, (client) => getOrCreateSubscription(client, newUlid(), principal.accountId));
    if (canAddCustomDomain(subscription)) {
      // Already pro and not canceled — idempotent, no new checkout needed.
      return { subscription, checkout: null };
    }

    const priceId = process.env.STRIPE_PRICE_ID_PRO ?? "price_pro_fake";
    const checkout = await stripeProvider.createCheckoutSession({ accountId: principal.accountId, priceId });
    return { subscription, checkout };
  });

  app.post("/v1/account/plan/cancel", async (request) => {
    const principal = await requirePrincipal(request);
    if (principal.kind !== "session") throw forbidden("billing is managed from a signed-in session, not an API token");

    const subscription = await withTenantContext(pool, {}, (client) => getOrCreateSubscription(client, newUlid(), principal.accountId));
    if (subscription.status === "canceled") return subscription;

    // Best-effort against Stripe, same discipline as domain.remove's
    // provider deprovisioning: our own record is what actually controls
    // access, so it is updated regardless of whether the provider call
    // succeeds.
    if (subscription.stripeSubscriptionId) {
      await stripeProvider.cancelSubscription(subscription.stripeSubscriptionId).catch((error) => {
        app.log.error(error, "failed to cancel subscription with Stripe — canceling our own record anyway");
      });
    }
    return withTenantContext(pool, {}, (client) => updateSubscription(client, principal.accountId, applyCanceled()));
  });

  // ---- Dev-only: drive the fake Stripe provider's state, the same
  // "dev-only bootstrap, not a product mutation" pattern as
  // /v1/dev/domains/:id/advance — simulates a webhook arriving without a
  // real Stripe account (this environment has none, same as Cloudflare/
  // Resend/Turnstile in prior slices). Keyed by accountId directly since
  // FakeStripeProvider carries no session state of its own to correlate
  // back (see its own module comment). ----
  app.post<{ Params: { accountId: string } }>("/v1/dev/stripe/:accountId/advance", async (request) => {
    if (!(stripeProvider instanceof FakeStripeProvider)) {
      throw notFound("the fake stripe provider is not in use — nothing to advance");
    }
    const body = parseBody(AdvanceFakeStripeBodySchema, request.body);
    const { accountId } = request.params;

    const subscription = await withTenantContext(pool, {}, (client) => getOrCreateSubscription(client, newUlid(), accountId));

    const patch =
      body.event === "checkout_completed"
        ? applyCheckoutCompleted({
            stripeCustomerId: subscription.stripeCustomerId ?? `fake_cus_${newUlid()}`,
            stripeSubscriptionId: subscription.stripeSubscriptionId ?? `fake_sub_${newUlid()}`,
          })
        : body.event === "payment_failed"
          ? applyPaymentFailed()
          : body.event === "payment_succeeded"
            ? applyPaymentSucceeded()
            : applyCanceled();

    const updated = await withTenantContext(pool, {}, (client) => updateSubscription(client, accountId, patch));
    return { subscription: updated };
  });

  // ---- Stripe webhooks (Slice 8): the real, signature-verified inbound
  // path — dunning (invoice.payment_failed/succeeded) and a
  // cancellation initiated from the Stripe dashboard both only ever
  // arrive this way, never through a mutation this platform's own UI
  // calls. UNVERIFIED against a live Stripe account (see lib/stripe.ts's
  // module comment) — structurally complete, never exercised against
  // real Stripe delivery. Idempotent via stripe_webhook_events: Stripe
  // itself retries delivery, so the same event.id can arrive more than
  // once. ----
  app.post("/v1/webhooks/stripe", async (request, reply) => {
    const rawBody = (request as FastifyRequest & { rawBody?: Buffer }).rawBody ?? Buffer.from("");
    const signature = request.headers["stripe-signature"] as string | undefined;

    let event;
    try {
      event = stripeProvider.constructEvent(rawBody, signature, stripeWebhookSecret);
    } catch (error) {
      throw validationError(error instanceof Error ? error.message : "invalid webhook payload");
    }

    const isNewEvent = await withTenantContext(pool, {}, (client) => recordStripeWebhookEvent(client, event.id, event.type));
    if (!isNewEvent) {
      reply.status(200);
      return { ok: true, deduped: true };
    }

    // checkout.session.completed is special: it's the one event where we
    // don't have a stripe_customer_id on file yet to look the account up
    // by — that's exactly what this event is establishing. It carries the
    // accountId back instead, via client_reference_id (or metadata, kept
    // as a fallback in case Stripe's dashboard-driven checkout ever
    // doesn't thread client_reference_id through).
    if (event.type === "checkout.session.completed") {
      const object = event.data.object as { customer?: string; subscription?: string; client_reference_id?: string; metadata?: { accountId?: string } };
      const accountId = object.client_reference_id ?? object.metadata?.accountId;
      if (accountId && object.customer && object.subscription) {
        await withTenantContext(pool, {}, (client) => getOrCreateSubscription(client, newUlid(), accountId));
        await withTenantContext(pool, {}, (client) =>
          updateSubscription(client, accountId, applyCheckoutCompleted({ stripeCustomerId: object.customer!, stripeSubscriptionId: object.subscription! })),
        );
      }
      reply.status(200);
      return { ok: true };
    }

    const customerId = event.data.object.customer as string | undefined;
    if (customerId) {
      const subscription = await withTenantContext(pool, {}, (client) => getSubscriptionByStripeCustomerId(client, customerId));
      if (subscription) {
        const patch =
          event.type === "invoice.payment_failed"
            ? applyPaymentFailed()
            : event.type === "invoice.payment_succeeded"
              ? applyPaymentSucceeded()
              : event.type === "customer.subscription.deleted"
                ? applyCanceled()
                : null;
        if (patch) {
          await withTenantContext(pool, {}, (client) => updateSubscription(client, subscription.accountId, patch));
        }
      }
    }

    reply.status(200);
    return { ok: true };
  });

  // ---- Slice 9: scheduling and bookings (ADR-0009) — owner-authenticated,
  // dashboard-facing mutations and reads. The visitor-facing runtime API
  // (slot listing, booking create/cancel/reschedule) lives further below,
  // alongside the runtime form routes it mirrors. ----

  // ---- availability.set / availability.get: one rule per site, whole-
  // document replace (see 0008_slice9.sql's own header comment for why
  // there is no per-block availability config). ----
  app.put<{ Params: { siteId: string } }>("/v1/sites/:siteId/availability", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const body = parseBody(SetAvailabilityBodySchema, request.body);
    return withTenantContext(pool, { siteId }, (client) => upsertAvailabilityRule(client, { id: newUlid(), siteId, ...body }));
  });

  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/availability", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, (client) => getAvailabilityRule(client, siteId));
  });

  // ---- booking.list (dashboard) ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/bookings", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListBookingsQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listBookings(client, siteId, query));
  });

  // ---- booking.cancel (owner-initiated) — same finish path
  // (cancelBookingAsOwner) a visitor's own manage-page cancel uses. ----
  app.post<{ Params: { siteId: string; bookingId: string } }>("/v1/sites/:siteId/bookings/:bookingId/cancel", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const [site, rule] = await Promise.all([
      withTenantContext(pool, { siteId }, (client) => getSite(client, siteId)),
      withTenantContext(pool, { siteId }, (client) => getAvailabilityRule(client, siteId)),
    ]);
    if (!site) throw notFound("site not found");
    const owner = await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId));

    const result = await cancelBookingAsOwner(
      { siteId, bookingId: request.params.bookingId, ownerEmail: owner?.email ?? null, ownerTimezone: rule?.timezone ?? "UTC" },
      { bookings: bookingStore, calendarSync: calendarSyncPort, notifier: bookingNotifier },
    );
    if (result.status === "not_found") throw notFound("booking not found");
    // result.booking is @prefab/runtime's narrower BookingRecord shape (no
    // status/createdAt/canceledAt) — re-fetch the full row so this response
    // matches booking.list's shape exactly, the same "one canonical Booking
    // shape across every route" discipline the rest of this API follows.
    return withTenantContext(pool, { siteId }, (client) => getBooking(client, siteId, result.booking.id));
  });

  // ---- booking.get: one record, for per-record PDPA/GDPR export ----
  app.get<{ Params: { siteId: string; bookingId: string } }>("/v1/sites/:siteId/bookings/:bookingId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const booking = await withTenantContext(pool, { siteId }, (client) => getBooking(client, siteId, request.params.bookingId));
    if (!booking) throw notFound("booking not found");
    return booking;
  });

  // ---- booking.delete: per-record PDPA/GDPR deletion. Only a canceled
  // booking can be deleted — cancel first, which releases the slot and
  // updates the calendar invite; this then erases the visitor's record. ----
  app.delete<{ Params: { siteId: string; bookingId: string } }>("/v1/sites/:siteId/bookings/:bookingId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
    const existing = await withTenantContext(pool, { siteId }, (client) => getBooking(client, siteId, request.params.bookingId));
    if (!existing) throw notFound("booking not found");
    if (existing.status === "confirmed") throw conflict("cancel the booking before deleting it", { status: existing.status });
    await withTenantContext(pool, { siteId }, (client) => deleteBooking(client, siteId, request.params.bookingId));
    return { removed: true };
  });

  // ---- calendar.connect / calendar.disconnect / calendar.status (Slice 9

  // two-way sync) — owner-only (billing-adjacent credential management,
  // same minRole as token.create/domain administration). "connect" hands
  // back real tokens only for a RealGoogleCalendarProvider/
  // RealMicrosoftCalendarProvider (UNVERIFIED — see calendar-provider.ts's
  // module comment); the fake always succeeds synchronously, no
  // authorizationCode required. ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/calendar", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const body = parseBody(ConnectCalendarBodySchema, request.body);
    const provider = calendarProviders[body.provider];
    const tokens = await provider.connect({ authorizationCode: body.authorizationCode, redirectUri: body.redirectUri });
    const connection = await withTenantContext(pool, { siteId }, (client) =>
      upsertCalendarConnection(client, {
        id: newUlid(),
        siteId,
        provider: body.provider,
        externalCalendarId: tokens.externalCalendarId,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tokenExpiresAt: new Date(tokens.expiresAt),
      }),
    );
    return { id: connection.id, provider: connection.provider, status: connection.status, externalCalendarId: connection.externalCalendarId };
  });

  app.delete<{ Params: { siteId: string } }>("/v1/sites/:siteId/calendar", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    await withTenantContext(pool, { siteId }, (client) => deleteCalendarConnection(client, siteId));
    return { removed: true };
  });

  // Never returns access/refresh tokens — the dashboard only needs
  // provider/status/lastSyncError to render a connected/degraded badge
  // (SLICES.md integration test: "the dashboard surfaces the failure").
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/calendar", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const connection = await withTenantContext(pool, { siteId }, (client) => getCalendarConnection(client, siteId));
    if (!connection) return null;
    return { id: connection.id, provider: connection.provider, status: connection.status, externalCalendarId: connection.externalCalendarId, lastSyncError: connection.lastSyncError };
  });

  // ---- Dev-only: drive the fake calendar provider's state, the same
  // "dev-only bootstrap, not a product mutation" pattern as
  // /v1/dev/domains/:id/advance and /v1/dev/stripe/:accountId/advance —
  // simulates synced busy time arriving, or the provider becoming
  // unreachable, with no real Google/Microsoft account in this
  // environment. ----
  app.post<{ Params: { siteId: string } }>("/v1/dev/calendar/:siteId/advance", async (request) => {
    const connection = await withTenantContext(pool, { siteId: request.params.siteId }, (client) => getCalendarConnection(client, request.params.siteId));
    if (!connection) throw notFound("no calendar connection for this site");
    const provider = calendarProviders[connection.provider];
    if (!(provider instanceof FakeCalendarProvider)) {
      throw notFound("the fake calendar provider is not in use — nothing to advance");
    }
    const body = parseBody(AdvanceFakeCalendarBodySchema, request.body);
    const calendarId = connection.externalCalendarId ?? "default";
    if (body.busy) provider.setBusyTimes(calendarId, body.busy);
    if (body.unavailable !== undefined) provider.setUnavailable(calendarId, body.unavailable);
    return { ok: true };
  });

  // ---- KAN-1138: event sign-ups — owner-authenticated, dashboard-facing
  // reads/mutation. The visitor-facing runtime API (sign-up create) lives
  // further below, alongside the runtime form/booking routes it mirrors. ----

  // ---- eventSignupWidget.get: the published widget's own manifest (heading/fields/capacity/waitlistEnabled), for the dashboard — mirrors form.get, minus a separate settings row (there is none: see 0009_slice10_events.sql's own header comment). ----
  app.get<{ Params: { siteId: string; widgetId: string } }>("/v1/sites/:siteId/event-signups/:widgetId", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const widget = await withTenantContext(pool, { siteId }, (client) => getEventSignupWidget(client, siteId, request.params.widgetId));
    if (!widget) throw notFound("event sign-up widget not found");
    return widget;
  });

  // ---- eventSignup.list ----
  app.get<{ Params: { siteId: string; widgetId: string } }>("/v1/sites/:siteId/event-signups/:widgetId/signups", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListEventSignupsQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listEventSignups(client, siteId, request.params.widgetId, query));
  });

  // ---- eventSignup.export: CSV/JSON, one column per declared field plus status/position/submitted-at (mirrors submission.export) ----
  app.get<{ Params: { siteId: string; widgetId: string } }>(
    "/v1/sites/:siteId/event-signups/:widgetId/signups/export",
    async (request, reply) => {
      const principal = await requirePrincipal(request);
      const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
      const { widgetId } = request.params;
      const query = parseQuery(ExportEventSignupsQuerySchema, request.query);

      const { widget, signups } = await withTenantContext(pool, { siteId }, async (client) => {
        const widget = await getEventSignupWidget(client, siteId, widgetId);
        const signups = await listAllEventSignupsForExport(client, siteId, widgetId);
        return { widget, signups };
      });
      if (!widget) throw notFound("event sign-up widget not found");

      if (query.format === "json") {
        return signups.map((s) => ({ id: s.id, createdAt: s.createdAt, status: s.status, position: s.position, values: s.values }));
      }

      const columns = ["id", "createdAt", "status", "position", ...widget.fields.map((f) => f.name)];
      const rows = signups.map((s) => ({
        id: s.id,
        createdAt: s.createdAt.toISOString(),
        status: s.status,
        position: s.position === null ? "" : String(s.position),
        ...Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, String(v)])),
      }));
      reply.type("text/csv; charset=utf-8");
      reply.header("content-disposition", `attachment; filename="${widgetId}-signups.csv"`);
      return reply.send(toCsv(columns, rows));
    },
  );

  // ---- eventSignup.delete: per-record deletion for PDPA/GDPR (mirrors submission.delete) ----
  app.delete<{ Params: { siteId: string; widgetId: string; signupId: string } }>(
    "/v1/sites/:siteId/event-signups/:widgetId/signups/:signupId",
    async (request) => {
      const principal = await requirePrincipal(request);
      const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
      const { signupId } = request.params;
      const existing = await withTenantContext(pool, { siteId }, (client) => getEventSignup(client, siteId, signupId));
      if (!existing || existing.widgetId !== request.params.widgetId) throw notFound("event sign-up not found");
      await withTenantContext(pool, { siteId }, (client) => deleteEventSignup(client, siteId, signupId));
      return { removed: true };
    },
  );

  // ---- stripe.connect / stripe.disconnect / stripe.status (Slice 10 /
  // KAN-1137, ADR-0005) — owner-only (billing-adjacent credential
  // management, same minRole as calendar.connect/token.create). This is
  // the TENANT's own Stripe account (bring-your-own), never the platform's
  // (Slice 8's stripeProvider above) — "connect" hands back a real access
  // token only for a RealTenantStripeProvider (UNVERIFIED — see
  // tenant-stripe-provider.ts's module comment); the fake always succeeds
  // synchronously, no real OAuth consent screen required. ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/stripe", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    const body = parseBody(ConnectStripeBodySchema, request.body);
    const tokens = await tenantStripeProvider.connect({ authorizationCode: body.authorizationCode });
    const connection = await withTenantContext(pool, { siteId }, (client) =>
      createStripeConnection(client, { id: newUlid(), siteId, stripeAccountId: tokens.stripeAccountId, accessToken: tokens.accessToken }),
    );
    return { id: connection.id, stripeAccountId: connection.stripeAccountId, status: connection.status };
  });

  app.delete<{ Params: { siteId: string } }>("/v1/sites/:siteId/stripe", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "owner" });
    await withTenantContext(pool, { siteId }, (client) => deleteStripeConnection(client, siteId));
    return { removed: true };
  });

  // Never returns the access token — the dashboard only needs
  // stripeAccountId/status to render a connected/disconnected badge, same
  // discipline as calendar.status.
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/stripe", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const connection = await withTenantContext(pool, { siteId }, (client) => getStripeConnection(client, siteId));
    if (!connection) return null;
    return { id: connection.id, stripeAccountId: connection.stripeAccountId, status: connection.status };
  });

  // ---- payment.list: owner-facing read of a Payment block's own checkout
  // history — mirrors submission.list exactly. ----
  app.get<{ Params: { siteId: string; blockId: string } }>("/v1/sites/:siteId/payment-blocks/:blockId/payments", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListPaymentsQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listPaymentRecordsForSite(client, siteId, request.params.blockId, query));
  });

  // ---- subscription.list (KAN-1154 part 2): owner-facing read of a
  // Subscription block's own lifecycle history — mirrors payment.list
  // exactly (point 3 of this card's own scope: a data-access surface
  // consistent with the existing one-off pattern, not a new dashboard
  // screen). Every column this part 2 populates (status, current_period_end,
  // cancel_at_period_end, canceled_at, stripe_subscription_id) is already on
  // the row `listSubscriptionRecordsForSite` returns — no separate
  // projection needed. ----
  app.get<{ Params: { siteId: string; blockId: string } }>("/v1/sites/:siteId/subscription-blocks/:blockId/subscriptions", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const query = parseQuery(ListSubscriptionsQuerySchema, request.query);
    return withTenantContext(pool, { siteId }, (client) => listSubscriptionRecordsForSite(client, siteId, request.params.blockId, query));
  });

  // ---- Dev-only: drive the fake tenant-Stripe provider's state, the same
  // "dev-only bootstrap, not a product mutation" pattern as
  // /v1/dev/calendar/:siteId/advance and the EXISTING (unrelated)
  // /v1/dev/stripe/:accountId/advance — simulates a checkout.session.
  // completed webhook arriving, with no real Stripe account in this
  // environment. Keyed by siteId (not by session id) so a test already
  // holding a siteId can drive this with no extra lookup, exactly like
  // calendar's own advance route. ----
  app.post<{ Params: { siteId: string } }>("/v1/dev/stripe-connect/:siteId/advance", async (request) => {
    if (!(tenantStripeProvider instanceof FakeTenantStripeProvider)) {
      throw notFound("the fake tenant-Stripe provider is not in use — nothing to advance");
    }
    const { siteId } = request.params;
    const body = parseBody(AdvanceFakeStripeConnectBodySchema, request.body);

    const updated = await withTenantContext(pool, { siteId }, (client) =>
      updatePaymentRecordStatus(client, siteId, body.sessionId, {
        status: "completed",
        stripePaymentIntentId: `fake_pi_${newUlid()}`,
        buyerEmail: body.buyerEmail ?? null,
      }),
    );
    if (!updated) throw notFound("no payment record for that session id on this site");

    const site = await withTenantContext(pool, { siteId }, (client) => getSite(client, siteId));
    const owner = site ? await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId)) : null;
    if (owner?.email) {
      await paymentNotifier
        .notifyCompleted({ ownerEmail: owner.email, amount: updated.amount, currency: updated.currency, buyerEmail: updated.buyerEmail })
        .catch(() => {});
    }

    return { record: updated };
  });

  // ---- Dev-only: drive the subscription lifecycle state machine
  // (KAN-1154 part 2 / ADR-0016) the same way advance-stripe-connect above
  // drives one-off payments — one flexible route keyed by `event` rather
  // than five, since every event this state machine handles shares the
  // same "resolve siteId (already known — this route is keyed by it, no
  // webhook payload to parse), apply one guarded transition, notify
  // best-effort" shape; see subscription-webhook.ts, which this route
  // calls into UNCHANGED from what the real webhook below calls — the two
  // can never disagree about what a given event does. ----
  app.post<{ Params: { siteId: string } }>("/v1/dev/stripe-connect/:siteId/subscriptions/advance", async (request) => {
    if (!(tenantStripeProvider instanceof FakeTenantStripeProvider)) {
      throw notFound("the fake tenant-Stripe provider is not in use — nothing to advance");
    }
    const { siteId } = request.params;
    const body = parseBody(AdvanceFakeSubscriptionBodySchema, request.body);
    const eventId = body.eventId ?? newUlid();
    const deps = { pool, notifier: subscriptionNotifier };

    switch (body.event) {
      case "checkout_completed": {
        if (!body.stripeCheckoutSessionId || !body.stripeSubscriptionId || !body.stripeCustomerId) {
          throw validationError("checkout_completed needs stripeCheckoutSessionId, stripeSubscriptionId and stripeCustomerId");
        }
        const outcome = await applySubscriptionCheckoutCompleted(
          eventId,
          {
            siteId,
            stripeCheckoutSessionId: body.stripeCheckoutSessionId,
            stripeSubscriptionId: body.stripeSubscriptionId,
            stripeCustomerId: body.stripeCustomerId,
            buyerEmail: body.buyerEmail ?? null,
            currentPeriodEnd: body.currentPeriodEnd ?? null,
          },
          deps,
        );
        if (outcome.status === "no_match") throw notFound("no subscription record for that checkout session id on this site (or it is no longer 'incomplete')");
        return outcome;
      }
      case "invoice_paid": {
        if (!body.stripeSubscriptionId) throw validationError("invoice_paid needs stripeSubscriptionId");
        const outcome = await applyInvoicePaid(eventId, { siteId, stripeSubscriptionId: body.stripeSubscriptionId }, deps);
        if (outcome.status === "no_match") throw notFound("no subscription record in a state invoice.paid can apply to");
        return outcome;
      }
      case "invoice_payment_failed": {
        if (!body.stripeSubscriptionId) throw validationError("invoice_payment_failed needs stripeSubscriptionId");
        const outcome = await applyInvoicePaymentFailed(eventId, { siteId, stripeSubscriptionId: body.stripeSubscriptionId }, deps);
        if (outcome.status === "no_match") throw notFound("no subscription record in a state invoice.payment_failed can apply to");
        return outcome;
      }
      case "subscription_updated": {
        if (!body.stripeSubscriptionId || !body.status) throw validationError("subscription_updated needs stripeSubscriptionId and status");
        const outcome = await applySubscriptionUpdated(
          eventId,
          {
            siteId,
            stripeSubscriptionId: body.stripeSubscriptionId,
            status: body.status,
            currentPeriodEnd: body.currentPeriodEnd ?? null,
            cancelAtPeriodEnd: body.cancelAtPeriodEnd ?? false,
            canceledAt: body.status === "canceled" ? new Date() : null,
          },
          deps,
        );
        if (outcome.status === "no_match") throw notFound("no subscription record in a state customer.subscription.updated can apply to");
        return outcome;
      }
      case "subscription_deleted": {
        if (!body.stripeSubscriptionId) throw validationError("subscription_deleted needs stripeSubscriptionId");
        const outcome = await applySubscriptionDeleted(eventId, { siteId, stripeSubscriptionId: body.stripeSubscriptionId, canceledAt: new Date() }, deps);
        if (outcome.status === "no_match") throw notFound("no subscription record in a state customer.subscription.deleted can apply to");
        return outcome;
      }
    }
  });

  // ---- Dev-only: drive KAN-1246's cart-order webhook consumer
  // (apps/api/src/lib/cart-order-webhook.ts) the same way advance-stripe-
  // connect/subscriptions-advance above drive the one-off/subscription
  // paths — needed for e2e testability since no live Stripe account exists
  // in this environment. Keyed by `sessionId` (the Stripe Checkout session
  // id the runtime cart-checkout route's own response url embeds — see
  // sessionIdFromUrl-shaped extraction in the payments/subscriptions test
  // suites), the same key `/v1/dev/stripe-connect/:siteId/advance` above
  // already uses for the one-off path — not this row's own internal id
  // (see markCartCheckoutRecordCompleted's own comment for why). Calls the
  // exact same applyCartCheckoutCompleted the real webhook route below
  // calls, so the two can never disagree. ----
  app.post<{ Params: { siteId: string } }>("/v1/dev/stripe-connect/:siteId/cart/advance", async (request) => {
    if (!(tenantStripeProvider instanceof FakeTenantStripeProvider)) {
      throw notFound("the fake tenant-Stripe provider is not in use — nothing to advance");
    }
    const { siteId } = request.params;
    const body = parseBody(AdvanceFakeCartBodySchema, request.body);
    const eventId = body.eventId ?? newUlid();

    const outcome = await applyCartCheckoutCompleted(
      eventId,
      { siteId, stripeSessionId: body.sessionId, buyerEmail: body.buyerEmail ?? null },
      { pool },
    );
    if (outcome.status === "no_match") throw notFound("no cart checkout record for that id on this site (or it is no longer 'pending')");
    return outcome;
  });

  // ---- Real Stripe Connect webhooks (Slice 10 / KAN-1137): the real,
  // signature-verified inbound path — UNVERIFIED against a live Stripe
  // account (see tenant-stripe-provider.ts's module comment). Distinct
  // registration/secret from Slice 8's own /v1/webhooks/stripe (a
  // completely different Stripe integration — see that route's own
  // comment). No tenant context and no siteId in this route's own URL at
  // all (unlike the dev-advance route above), so this relies on
  // `client_reference_id`/`metadata.siteId`, which
  // RealTenantStripeProvider.createCheckoutSession threads through
  // Checkout for exactly this reason (see CreateCheckoutSessionInput's own
  // comment) — the same "carry an identifier through the event you'll
  // need it back from" mechanism Slice 8's own webhook already uses for
  // `accountId`. ----
  app.post("/v1/webhooks/stripe-connect", async (request, reply) => {
    const rawBody = (request as FastifyRequest & { rawBody?: Buffer }).rawBody ?? Buffer.from("");
    const signature = request.headers["stripe-signature"] as string | undefined;

    let event;
    try {
      event = tenantStripeProvider.constructEvent(rawBody, signature, stripeConnectWebhookSecret);
    } catch (error) {
      throw validationError(error instanceof Error ? error.message : "invalid webhook payload");
    }

    if (event.type === "checkout.session.completed") {
      const object = event.data.object as {
        id?: string;
        mode?: string;
        payment_intent?: string;
        subscription?: string;
        customer?: string;
        customer_details?: { email?: string };
        metadata?: { siteId?: string; checkoutType?: string; cartCheckoutRecordId?: string };
      };

      // KAN-1154 part 2 / ADR-0016: a subscription-mode Checkout session —
      // dispatched to its own handler and returned early, entirely before
      // the one-off payment branch immediately below, whose own code is
      // untouched by this part. Discriminated by Checkout's own `mode`
      // field (always present on a real Checkout Session, and not
      // something a tampered client ever influences — this event comes
      // from Stripe, signature-verified above, not from a visitor).
      if (object.mode === "subscription") {
        const siteId = object.metadata?.siteId;
        if (siteId && object.id && object.subscription && object.customer) {
          await applySubscriptionCheckoutCompleted(
            event.id,
            {
              siteId,
              stripeCheckoutSessionId: object.id,
              stripeSubscriptionId: object.subscription,
              stripeCustomerId: object.customer,
              buyerEmail: object.customer_details?.email ?? null,
              currentPeriodEnd: null,
            },
            { pool, notifier: subscriptionNotifier },
          );
        }
        reply.status(200);
        return { ok: true };
      }

      // KAN-1246 / ADR-0018 (part 3 addendum): a cart-mode Checkout
      // session — also `mode: "payment"` (the same mode a one-off Payment
      // block session uses), so this must be discriminated by
      // `metadata.checkoutType` (KAN-1245's own createCartCheckoutSession
      // already sets it), NOT by `mode` alone. Dispatched to its own
      // handler and returned early, entirely before the one-off payment
      // branch immediately below (whose own code stays untouched by this
      // card) — inserted here so a cart checkout can never fall through
      // into updatePaymentRecordStatus, which would silently no-op for it
      // (no payment_records row exists for a cart session). Keyed by
      // `object.id` (Stripe's own Checkout Session id), exactly like the
      // one-off branch immediately below keys `updatePaymentRecordStatus`
      // — see markCartCheckoutRecordCompleted's own comment for why this
      // is `stripe_session_id`, not `metadata.cartCheckoutRecordId`.
      if (object.metadata?.checkoutType === "cart") {
        const siteId = object.metadata?.siteId;
        if (siteId && object.id) {
          const outcome = await applyCartCheckoutCompleted(
            event.id,
            { siteId, stripeSessionId: object.id, buyerEmail: object.customer_details?.email ?? null },
            { pool },
          );
          if (outcome.status === "applied") {
            const site = await withTenantContext(pool, { siteId }, (client) => getSite(client, siteId));
            const owner = site ? await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId)) : null;
            if (owner?.email) {
              await paymentNotifier
                .notifyCompleted({
                  ownerEmail: owner.email,
                  amount: outcome.cartCheckoutRecord.amountSubtotal,
                  currency: outcome.cartCheckoutRecord.currency,
                  buyerEmail: outcome.cartCheckoutRecord.buyerEmail,
                })
                .catch(() => {});
            }
          }
        }
        reply.status(200);
        return { ok: true };
      }

      const siteId = object.metadata?.siteId;
      if (siteId && object.id) {
        const updated = await withTenantContext(pool, { siteId }, (client) =>
          updatePaymentRecordStatus(client, siteId, object.id!, {
            status: "completed",
            stripePaymentIntentId: object.payment_intent ?? null,
            buyerEmail: object.customer_details?.email ?? null,
          }),
        );
        if (updated) {
          const site = await withTenantContext(pool, { siteId }, (client) => getSite(client, siteId));
          const owner = site ? await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId)) : null;
          if (owner?.email) {
            await paymentNotifier
              .notifyCompleted({ ownerEmail: owner.email, amount: updated.amount, currency: updated.currency, buyerEmail: updated.buyerEmail })
              .catch(() => {});
          }
        }
      }
      reply.status(200);
      return { ok: true };
    }

    // ---- KAN-1154 part 2 / ADR-0016: subscription lifecycle events —
    // see subscription-webhook.ts for the state machine these funnel into
    // (the same functions the dev-advance route above calls, so the two
    // can never disagree about what a given event does). siteId/subscription
    // id are resolved from Stripe's own payload via
    // extractSubscriptionEventContext — see that function's own comment for
    // exactly which (UNVERIFIED, more than one Stripe API version's shape
    // considered) fields this reads. ----
    if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const { siteId, stripeSubscriptionId } = extractSubscriptionEventContext(event.type, event.data.object);
      if (siteId && stripeSubscriptionId) {
        const apply = event.type === "invoice.paid" ? applyInvoicePaid : applyInvoicePaymentFailed;
        await apply(event.id, { siteId, stripeSubscriptionId }, { pool, notifier: subscriptionNotifier });
      }
      reply.status(200);
      return { ok: true };
    }

    if (event.type === "customer.subscription.updated") {
      const { siteId, stripeSubscriptionId } = extractSubscriptionEventContext(event.type, event.data.object);
      const object = event.data.object as { status?: string; current_period_end?: number; cancel_at_period_end?: boolean; canceled_at?: number };
      if (siteId && stripeSubscriptionId && object.status) {
        await applySubscriptionUpdated(
          event.id,
          {
            siteId,
            stripeSubscriptionId,
            status: object.status,
            currentPeriodEnd: object.current_period_end ? new Date(object.current_period_end * 1000) : null,
            cancelAtPeriodEnd: object.cancel_at_period_end ?? false,
            canceledAt: object.canceled_at ? new Date(object.canceled_at * 1000) : null,
          },
          { pool, notifier: subscriptionNotifier },
        );
      }
      reply.status(200);
      return { ok: true };
    }

    if (event.type === "customer.subscription.deleted") {
      const { siteId, stripeSubscriptionId } = extractSubscriptionEventContext(event.type, event.data.object);
      const object = event.data.object as { canceled_at?: number };
      if (siteId && stripeSubscriptionId) {
        await applySubscriptionDeleted(
          event.id,
          { siteId, stripeSubscriptionId, canceledAt: object.canceled_at ? new Date(object.canceled_at * 1000) : new Date() },
          { pool, notifier: subscriptionNotifier },
        );
      }
      reply.status(200);
      return { ok: true };
    }

    reply.status(200);
    return { ok: true };
  });

  // ---- site.outline (R14) ----
  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/outline", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, async (client) => {
      const site = await getSite(client, siteId);
      if (!site) throw notFound("site not found");
      return buildSiteOutline(client, site);
    });
  });

  // ---- publish.create ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/publish", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId, accountId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });

    const { manifest, theme, pages, posts, products, availabilityRule } = await withTenantContext(pool, { siteId }, async (client) => {
      const site = await getSite(client, siteId);
      if (!site) throw notFound("site not found");
      const theme = await getTheme(client, siteId);
      if (!theme) throw notFound("theme not found");
      const pageRefs = await listPagesForSite(client, siteId);
      const pages = (await Promise.all(pageRefs.map((p) => getPageDocument(client, p.id)))).filter(
        (p): p is PageDocument => p !== null,
      );
      // R "publish includes only published posts": a draft or scheduled
      // (future-dated) post is filtered out *here*, before the build ever
      // sees it — @prefab/publish never re-derives visibility itself, so
      // there is exactly one place this rule can drift.
      const allPosts = await listAllPostsForSite(client, siteId);
      const posts = allPosts.filter((post) => isPostVisible(post));
      // KAN-1244 / ADR-0018: identical "filter before the build ever sees
      // it" discipline for products — a draft product is never built into a
      // publish, the same rule posts already get.
      const allProducts = await listAllProductsForSite(client, siteId);
      const products = allProducts.filter((product) => isProductVisible(product));

      // Slice 6: snapshot every Form block's field manifest into `forms`
      // so the runtime submit endpoint can validate against it with no
      // tenant context and no dependency on page documents at all (R20 /
      // ADR-0010) — see upsertPublishedForm's own comment for why this
      // never touches form_settings.
      // Slice 9: snapshot every Booking block's own props into
      // `booking_widgets` — mirrors the Form loop immediately above, and
      // for the identical reason (the runtime resolves a widgetId with no
      // tenant context at all). The site's availability rule itself is
      // never touched here — it isn't page-document content (see
      // 0008_slice9.sql's header comment), so `availability.set` already
      // is its own source of truth with no publish step required.
      for (const page of pages) {
        for (const block of page.blocks) {
          if (block.type === FORM_BLOCK_TYPE) {
            const props = block.props as FormProps;
            await upsertPublishedForm(client, {
              id: block.id,
              siteId,
              heading: props.heading,
              fields: props.fields,
              submitLabel: props.submitLabel,
              turnstileEnabled: props.turnstileEnabled,
            });
          } else if (block.type === BOOKING_BLOCK_TYPE) {
            const props = block.props as BookingProps;
            await upsertPublishedBookingWidget(client, {
              id: block.id,
              siteId,
              heading: props.heading,
              description: props.description,
              confirmLabel: props.confirmLabel,
              successMessage: props.successMessage,
            });
          } else if (block.type === EVENTSIGNUP_BLOCK_TYPE) {
            // KAN-1138: snapshot every EventSignup block's field manifest
            // and capacity into `event_signup_widgets` — mirrors the Form
            // and Booking loops immediately above, and for the identical
            // reason (the runtime resolves a widgetId with no tenant
            // context at all).
            const props = block.props as EventSignupProps;
            await upsertPublishedEventSignupWidget(client, {
              id: block.id,
              siteId,
              heading: props.heading,
              fields: props.fields,
              capacity: props.capacity,
              waitlistEnabled: props.waitlistEnabled,
              submitLabel: props.submitLabel,
            });
          } else if (block.type === PAYMENT_BLOCK_TYPE) {
            // Slice 10 / KAN-1137: snapshot every Payment block's own props
            // into `payment_blocks` — mirrors the Form/Booking loops above,
            // and for the identical reason (the runtime resolves a blockId
            // with no tenant context at all, and must never trust a
            // visitor-supplied amount — see 0009_slice10_payments.sql's
            // header comment).
            const props = block.props as PaymentProps;
            await upsertPublishedPaymentBlock(client, {
              id: block.id,
              siteId,
              heading: props.heading,
              description: props.description,
              buttonLabel: props.buttonLabel,
              amount: props.amount,
              currency: props.currency,
              successMessage: props.successMessage,
            });
          } else if (block.type === SUBSCRIPTION_BLOCK_TYPE) {
            // KAN-1154 / ADR-0016: snapshot every Subscription block's own
            // props into `subscription_blocks` — mirrors the Payment loop
            // immediately above, and for the identical reason (the runtime
            // resolves a blockId with no tenant context, and must never
            // trust a visitor-supplied price/interval/trial — see
            // 0012_kan1154_subscriptions.sql's header comment).
            const props = block.props as SubscriptionProps;
            await upsertPublishedSubscriptionBlock(client, {
              id: block.id,
              siteId,
              heading: props.heading,
              description: props.description,
              buttonLabel: props.buttonLabel,
              price: props.price,
              currency: props.currency,
              interval: props.interval,
              trialPeriodDays: props.trialPeriodDays,
              successMessage: props.successMessage,
            });
          }
        }
      }

      const rule = await getAvailabilityRule(client, siteId);
      const availabilityRule = rule
        ? {
            siteId: rule.siteId,
            timezone: rule.timezone,
            weeklyWindows: rule.weeklyWindows,
            dateOverrides: rule.dateOverrides,
            slotDurationMinutes: rule.slotDurationMinutes,
            bufferBeforeMinutes: rule.bufferBeforeMinutes,
            bufferAfterMinutes: rule.bufferAfterMinutes,
            minNoticeMinutes: rule.minNoticeMinutes,
            maxHorizonDays: rule.maxHorizonDays,
          }
        : null;
      return { manifest: await siteManifestFor(client, site), theme, pages, posts, products, availabilityRule };
    });

    // Astro build runs outside the DB transaction — it's slow (real
    // process-level work) and, per R4, must never be able to leave the live
    // pointer half-swapped: the swap below is the only thing that mutates
    // "what's live", and it happens only after a build fully succeeds.
    const built = await buildSiteBundle({
      site: manifest,
      theme,
      pages,
      posts,
      products,
      baseUrl: publicSiteUrl(manifest.slug),
      runtimeApiUrl,
      turnstileSiteKey,
      availabilityRule,
      bundleStoreDir,
    });

    const publish = await withTenantContext(pool, { siteId }, async (client) => {
      const record = await createPublish(client, {
        id: newUlid(),
        siteId,
        bundlePath: built.bundlePath,
        contentHash: built.contentHash,
        createdBy: accountId,
      });
      await setLivePublish(client, siteId, record.id);
      return { ...record, isLive: true };
    });

    // `liveUrl` is an authenticated preview route (relative to the API's own
    // base URL) — see packages/commands/test/commands.integration.test.ts,
    // which exercises exactly that. It is NOT shareable: an owner handing
    // this link to anyone else hands out a 401 (KAN-1253). `publicUrl` is
    // the real, unauthenticated public address — the same host-based
    // routing already served by setNotFoundHandler below ("Host-based
    // public routing") and already used as this bundle's own baseUrl just
    // above. Surface `publicUrl` to visitors; keep `liveUrl` only for the
    // owner-as-authenticated-user preview use case it was built for.
    return { publish, liveUrl: `/v1/sites/${siteId}/live/`, publicUrl: publicSiteUrl(manifest.slug) };
  });

  // ---- publish.rollback ----
  app.post<{ Params: { siteId: string; publishId: string } }>(
    "/v1/sites/:siteId/publishes/:publishId/rollback",
    async (request) => {
      const principal = await requirePrincipal(request);
      const { siteId } = await authorizeSite(pool, principal, request.params.siteId, { minRole: "editor" });
      await withTenantContext(pool, { siteId }, (client) => setLivePublish(client, siteId, request.params.publishId));
      const live = await withTenantContext(pool, { siteId }, (client) => getLivePublish(client, siteId));
      return { publish: live };
    },
  );

  app.get<{ Params: { siteId: string } }>("/v1/sites/:siteId/publishes", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    return withTenantContext(pool, { siteId }, (client) => listPublishes(client, siteId));
  });

  // ---- Serving a bundle: substitutes for real edge hosting (Cloudflare,
  // ADR-0007) in slice 1 — content-addressed, so this route works
  // identically for the live pointer and for any preview build. ----
  app.get<{ Params: { hash: string; "*": string } }>("/v1/bundles/:hash/*", async (request, reply) => {
    return serveBundleFile(bundleStoreDir, request.params.hash, request.params["*"] ?? "", reply, request.url);
  });

  app.get<{ Params: { siteId: string; "*": string } }>("/v1/sites/:siteId/live/*", async (request, reply) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);
    const live = await withTenantContext(pool, { siteId }, (client) => getLivePublish(client, siteId));
    if (!live) throw notFound("site has never been published");
    return reply.redirect(`/v1/bundles/${live.contentHash}/${request.params["*"] ?? ""}`, 302);
  });

  // ---- preview (R15): builds the current draft and returns a stable, content-addressed URL ----
  app.post<{ Params: { siteId: string } }>("/v1/sites/:siteId/preview", async (request) => {
    const principal = await requirePrincipal(request);
    const { siteId } = await authorizeSite(pool, principal, request.params.siteId);

    const { manifest, theme, pages, posts, products } = await withTenantContext(pool, { siteId }, async (client) => {
      const site = await getSite(client, siteId);
      if (!site) throw notFound("site not found");
      const theme = await getTheme(client, siteId);
      if (!theme) throw notFound("theme not found");
      const pageRefs = await listPagesForSite(client, siteId);
      const pages = (await Promise.all(pageRefs.map((p) => getPageDocument(client, p.id)))).filter(
        (p): p is PageDocument => p !== null,
      );
      // Preview shows every post/product, drafts included — it's "what the
      // author is working on," not "what's public" (that filtering only
      // happens at publish time, above).
      const posts = await listAllPostsForSite(client, siteId);
      const products = await listAllProductsForSite(client, siteId);
      return { manifest: await siteManifestFor(client, site), theme, pages, posts, products };
    });

    const built = await buildSiteBundle({
      site: manifest,
      theme,
      pages,
      posts,
      products,
      baseUrl: publicSiteUrl(manifest.slug),
      runtimeApiUrl,
      turnstileSiteKey,
      bundleStoreDir,
    });
    return { contentHash: built.contentHash, previewUrl: `/v1/bundles/${built.contentHash}/index.html` };
  });

  // ---- The runtime API (Slice 6, ADR-0007/ADR-0010): the one mutation a
  // visitor, not a signed-in owner, can reach — no principal, gated by
  // per-site/per-IP rate limiting and optional Turnstile instead. Every
  // storage decision lives in @prefab/runtime's submitForm; this route is
  // just the HTTP-and-CORS shell around it, which is exactly what Slice
  // 7's self-host runtime reimplements in its own shell.
  //
  // CORS for every route under /v1/runtime/ — preflight included — comes
  // from the wildcard-origin, no-credentials half of the `cors` delegator
  // at the top of buildApp, because a published site's own origin
  // (<slug>.<platformHost> or a customer's custom domain) is never known in
  // advance. Each handler below still sets access-control-allow-origin
  // itself so the shell reads the same as apps/self-host's, which has no
  // such plugin. Do not add a hand-written OPTIONS route here: @fastify/cors
  // answers preflights from a global onRequest hook that runs first, so one
  // would be unreachable — that mismatch is exactly what KAN-1255 was. ----
  app.post<{ Params: { formId: string } }>("/v1/runtime/forms/:formId/submissions", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const body = parseBody(SubmitFormBodySchema, request.body);

    const result = await submitForm(
      { id: newUlid(), formId: request.params.formId, values: body.values, ip: request.ip, turnstileToken: body.turnstileToken },
      {
        forms: formsStore,
        formSettings: formSettingsStore,
        submissions: submissionStore,
        rateLimiter: submitRateLimiter,
        turnstile,
        notifier: formNotifier,
        webhooks: webhookQueue,
      },
    );

    switch (result.status) {
      case "created":
        // Opportunistic retry sweep (see webhooks.ts's own comment on why
        // there's no background queue yet) — piggybacks on the one moment
        // this site is guaranteed to already have fresh tenant context.
        await retryDueWebhookDeliveries(pool, (await formsStore.getForm(request.params.formId))?.siteId ?? "", fetchImpl).catch(() => {});
        reply.status(201);
        return { id: result.submissionId };
      case "not_found":
        throw notFound("form not found");
      case "invalid":
        throw validationError("submission failed validation", result.issues);
      case "rate_limited":
        reply.header("retry-after", String(Math.ceil(result.retryAfterMs / 1000)));
        throw rateLimited("too many submissions — try again shortly");
      case "turnstile_failed":
        throw forbidden("spam verification failed");
    }
  });

  // ---- The runtime API (Slice 9, ADR-0007/ADR-0009/ADR-0010): scheduling
  // and bookings' own visitor-facing surface, the same shape as the Form
  // routes immediately above — no principal, CORS opened explicitly since a
  // published site's own origin is never known in advance. Every storage
  // and calendar-sync decision lives in @prefab/runtime's
  // listAvailableSlots/createBooking/cancelBookingByToken/
  // rescheduleBookingByToken; these routes are just the HTTP-and-CORS shell
  // around them, exactly what apps/self-host reimplements in its own shell
  // for R10 (local availability/bookings only — see self-host's own
  // runtime-adapters.ts for why calendar sync itself isn't offered there). ----
  app.get<{ Params: { widgetId: string } }>("/v1/runtime/booking-widgets/:widgetId/slots", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const query = parseQuery(ListSlotsQuerySchema, request.query);
    const result = await listAvailableSlots(
      { widgetId: request.params.widgetId, rangeStartMs: query.rangeStart.getTime(), rangeEndMs: query.rangeEnd.getTime() },
      bookingRuntimeDeps,
    );
    if (result.status !== "ok") throw notFound("booking widget not found");
    return {
      slots: result.slots.map((s) => ({ startMs: s.startMs, endMs: s.endMs })),
      slotDurationMinutes: result.rule.slotDurationMinutes,
      calendarSyncOk: result.calendarSyncOk,
    };
  });

  app.post<{ Params: { widgetId: string } }>("/v1/runtime/booking-widgets/:widgetId/bookings", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const body = parseBody(CreateBookingBodySchema, request.body);

    const widget = await bookingWidgetStore.getWidget(request.params.widgetId);
    if (!widget) throw notFound("booking widget not found");
    const site = await withTenantContext(pool, { siteId: widget.siteId }, (client) => getSite(client, widget.siteId));
    const owner = site ? await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId)) : null;

    const result = await createBooking(
      {
        id: newUlid(),
        widgetId: request.params.widgetId,
        startsAtMs: body.startsAt.getTime(),
        visitorName: body.visitorName,
        visitorEmail: body.visitorEmail,
        visitorTimezone: body.visitorTimezone,
        notes: body.notes,
        manageToken: generateRawToken(),
        manageBaseUrl: runtimeApiUrl,
        ownerEmail: owner?.email ?? null,
      },
      { ...bookingRuntimeDeps, notifier: bookingNotifier, rateLimiter: bookingRateLimiter },
    );

    switch (result.status) {
      case "created":
        reply.status(201);
        return { id: result.booking.id, startsAt: result.booking.startsAt, endsAt: result.booking.endsAt, calendarSyncOk: result.calendarSyncOk };
      case "widget_not_found":
      case "rule_not_found":
        throw notFound("booking widget not found");
      case "invalid":
        throw validationError("booking failed validation", result.issues);
      case "slot_taken":
        throw conflict("that slot is no longer available");
      case "rate_limited":
        reply.header("retry-after", String(Math.ceil(result.retryAfterMs / 1000)));
        throw rateLimited("too many booking requests — try again shortly");
    }
  });

  // ---- The visitor's own manage link (cancel/reschedule) — siteId is
  // already known from the link's own URL (see booking-notifier.ts), so
  // every lookup below resolves tenant context explicitly rather than
  // relying on any public read policy on `bookings` (0008_slice9.sql: R20,
  // bookings carry visitor PII and have none). ----
  app.get<{ Params: { siteId: string; bookingId: string }; Querystring: { token?: string } }>(
    "/v1/runtime/bookings/:siteId/:bookingId",
    async (request, reply) => {
      reply.header("access-control-allow-origin", "*");
      const token = request.query.token;
      if (!token) throw validationError("a manage token is required");
      const booking = await bookingStore.getByManageToken(request.params.siteId, request.params.bookingId, token);
      if (!booking) throw notFound("booking not found");
      return { id: booking.id, startsAt: booking.startsAt, endsAt: booking.endsAt, visitorName: booking.visitorName, visitorTimezone: booking.visitorTimezone, status: booking.status };
    },
  );

  app.get<{ Params: { siteId: string; bookingId: string }; Querystring: { token?: string } }>(
    "/v1/runtime/bookings/:siteId/:bookingId/manage",
    async (request, reply) => {
      reply.type("text/html; charset=utf-8");
      return reply.send(renderManageBookingPage({ runtimeApiUrl, siteId: request.params.siteId, bookingId: request.params.bookingId, token: request.query.token ?? "" }));
    },
  );

  app.post<{ Params: { siteId: string; bookingId: string } }>("/v1/runtime/bookings/:siteId/:bookingId/cancel", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const body = parseBody(ManageBookingBodySchema, request.body);
    const { siteId, bookingId } = request.params;
    const [site, rule] = await Promise.all([
      withTenantContext(pool, { siteId }, (client) => getSite(client, siteId)),
      withTenantContext(pool, { siteId }, (client) => getAvailabilityRule(client, siteId)),
    ]);
    if (!site) throw notFound("booking not found");
    const owner = await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId));

    const result = await cancelBookingByToken(
      { siteId, bookingId, manageToken: body.token, ownerEmail: owner?.email ?? null, ownerTimezone: rule?.timezone ?? "UTC" },
      { bookings: bookingStore, calendarSync: calendarSyncPort, notifier: bookingNotifier },
    );
    if (result.status === "not_found") throw notFound("booking not found");
    return { status: "canceled" as const };
  });

  app.post<{ Params: { siteId: string; bookingId: string } }>("/v1/runtime/bookings/:siteId/:bookingId/reschedule", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const body = parseBody(RescheduleBookingBodySchema, request.body);
    const { siteId, bookingId } = request.params;
    const [site, rule] = await Promise.all([
      withTenantContext(pool, { siteId }, (client) => getSite(client, siteId)),
      withTenantContext(pool, { siteId }, (client) => getAvailabilityRule(client, siteId)),
    ]);
    if (!site) throw notFound("booking not found");
    const owner = await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId));

    const result = await rescheduleBookingByToken(
      {
        siteId,
        bookingId,
        manageToken: body.token,
        newStartsAtMs: body.startsAt.getTime(),
        ownerEmail: owner?.email ?? null,
        ownerTimezone: rule?.timezone ?? "UTC",
        manageBaseUrl: runtimeApiUrl,
      },
      { ...bookingRuntimeDeps, notifier: bookingNotifier, rateLimiter: bookingRateLimiter },
    );

    switch (result.status) {
      case "rescheduled":
        return { id: result.booking.id, startsAt: result.booking.startsAt, endsAt: result.booking.endsAt, calendarSyncOk: result.calendarSyncOk };
      case "not_found":
        throw notFound("booking not found");
      case "slot_taken":
        throw conflict("that slot is no longer available");
      case "invalid":
        throw validationError("invalid reschedule request", result.issues);
    }
  });

  // ---- The runtime API (KAN-1138, ADR-0007/ADR-0010): event sign-ups' own
  // visitor-facing surface, the same shape as the Form/Booking routes above
  // — no principal, CORS opened explicitly since a published site's own
  // origin is never known in advance. Every storage decision lives in
  // @prefab/runtime's signUpForEvent; this route is just the HTTP-and-CORS
  // shell around it, exactly what apps/self-host reimplements in its own
  // shell for R10. ----
  app.post<{ Params: { widgetId: string } }>("/v1/runtime/event-signups/:widgetId/signups", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const body = parseBody(SignUpForEventBodySchema, request.body);

    const widget = await eventSignupWidgetStore.getWidget(request.params.widgetId);
    const site = widget ? await withTenantContext(pool, { siteId: widget.siteId }, (client) => getSite(client, widget.siteId)) : null;
    const owner = site ? await withTenantContext(pool, {}, (client) => getAccount(client, site.ownerId)) : null;

    const result = await signUpForEvent(
      { id: newUlid(), widgetId: request.params.widgetId, values: body.values, ip: request.ip, ownerEmail: owner?.email ?? null },
      { widgets: eventSignupWidgetStore, signups: eventSignupStore, rateLimiter: eventSignupRateLimiter, notifier: eventSignupNotifier },
    );

    switch (result.status) {
      case "confirmed":
        reply.status(201);
        return { status: "confirmed", id: result.signupId };
      case "waitlisted":
        reply.status(201);
        return { status: "waitlisted", id: result.signupId, position: result.position };
      case "full":
        throw conflict("this event is full");
      case "not_found":
        throw notFound("event sign-up widget not found");
      case "invalid":
        throw validationError("sign-up failed validation", result.issues);
      case "rate_limited":
        reply.header("retry-after", String(Math.ceil(result.retryAfterMs / 1000)));
        throw rateLimited("too many sign-up requests — try again shortly");
    }
  });

  // ---- The runtime API (Slice 10 / KAN-1137, ADR-0005/ADR-0007/ADR-0010):
  // the Payment block's own visitor-facing surface, the same shape as the
  // Form/Booking routes above — no principal, CORS opened explicitly since
  // a published site's own origin is never known in advance. No request
  // body at all: amount/currency are resolved from the block's own
  // publish-safe snapshot (`payment_blocks`), never from the visitor's own
  // request, or a tampered request could pay whatever it wants. Every
  // storage and provider decision lives in @prefab/runtime's
  // createPaymentCheckout; this route is just the HTTP-and-CORS shell
  // around it, exactly what apps/self-host reimplements in its own shell
  // for R10. successUrl/cancelUrl are derived from the visitor's own
  // Referer header (the page the checkout button was clicked from) rather
  // than accepted as body input, for the same "never trust visitor input
  // for anything this route acts on" reasoning as the missing amount. ----
  app.post<{ Params: { blockId: string } }>("/v1/runtime/payment-blocks/:blockId/checkout", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const { blockId } = request.params;
    const referer = (request.headers.referer as string | undefined) ?? (request.headers.origin as string | undefined) ?? runtimeApiUrl ?? "http://localhost/";

    function returnUrl(outcome: "success" | "cancel"): string {
      let url: URL;
      try {
        url = new URL(referer);
      } catch {
        url = new URL("http://localhost/");
      }
      url.searchParams.set("pf_payment", outcome);
      url.searchParams.set("pf_payment_block", blockId);
      return url.toString();
    }

    const result = await createPaymentCheckout(
      { id: newUlid(), blockId, successUrl: returnUrl("success"), cancelUrl: returnUrl("cancel") },
      paymentCheckoutDeps,
    );

    switch (result.status) {
      case "created":
        reply.status(201);
        return { url: result.url };
      case "not_found":
        throw notFound("payment block not found");
      case "no_connection":
        throw notFound("this site has not connected a Stripe account");
      case "provider_error":
        throw new ApiError("internal", "the payment provider could not create a checkout session");
    }
  });

  // ---- The runtime API (KAN-1154 / ADR-0016, part 1 — creation only): the
  // Subscription block's own visitor-facing surface, the same shape as the
  // Payment route immediately above — no principal, CORS opened explicitly,
  // no request body, price/currency/interval/trialPeriodDays resolved from
  // the block's own publish-safe snapshot (`subscription_blocks`), never
  // from the visitor's own request. This route does not, and cannot yet,
  // reflect what happens to the subscription after Stripe Checkout
  // completes — see ADR-0016 for what part 2's webhook consumer still
  // owes the record this creates. ----
  app.post<{ Params: { blockId: string } }>("/v1/runtime/subscription-blocks/:blockId/checkout", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const { blockId } = request.params;
    const referer = (request.headers.referer as string | undefined) ?? (request.headers.origin as string | undefined) ?? runtimeApiUrl ?? "http://localhost/";

    function returnUrl(outcome: "success" | "cancel"): string {
      let url: URL;
      try {
        url = new URL(referer);
      } catch {
        url = new URL("http://localhost/");
      }
      url.searchParams.set("pf_subscription", outcome);
      url.searchParams.set("pf_subscription_block", blockId);
      return url.toString();
    }

    const result = await createSubscriptionCheckout(
      { id: newUlid(), blockId, successUrl: returnUrl("success"), cancelUrl: returnUrl("cancel") },
      subscriptionCheckoutDeps,
    );

    switch (result.status) {
      case "created":
        reply.status(201);
        return { url: result.url };
      case "not_found":
        throw notFound("subscription block not found");
      case "no_connection":
        throw notFound("this site has not connected a Stripe account");
      case "provider_error":
        throw new ApiError("internal", "the payment provider could not create a checkout session");
    }
  });

  // ---- The runtime API (KAN-1245 / ADR-0018 cart addendum): multi-item
  // cart checkout — the same shape as the Payment/Subscription routes
  // immediately above (no principal, CORS opened explicitly), but keyed by
  // siteId rather than a single blockId: a cart spans however many
  // products a visitor added, off any one page's block, not one block's
  // own publish-safe snapshot. Every price/currency/stock decision lives in
  // @prefab/runtime's createCartCheckout; this route is just the
  // HTTP-and-CORS shell around it, same as every other runtime route here.
  // Deliberately NOT registered in mutations.ts's API_MUTATIONS (see that
  // file's own comments on booking.create/payment-blocks checkout for why:
  // no signed-in principal — a visitor, not an owner). ----
  app.post<{ Params: { siteId: string } }>("/v1/runtime/sites/:siteId/cart-checkout", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const { siteId } = request.params;
    const body = parseBody(CreateCartCheckoutBodySchema, request.body);
    const referer = (request.headers.referer as string | undefined) ?? (request.headers.origin as string | undefined) ?? runtimeApiUrl ?? "http://localhost/";
    // KAN-1246 / ADR-0018 (part 3 addendum): generated up front (not
    // inline) so the success redirect can carry it as `pf_cart_id` —
    // CartDrawer's own success-detection effect reads it back to fetch each
    // purchased item's post-purchase message from the new receipt route
    // below. Not new information reaching the visitor's browser: this is
    // the same id already threaded into the Checkout Session's own
    // `client_reference_id`/`metadata.cartCheckoutRecordId`.
    const cartCheckoutRecordId = newUlid();

    function returnUrl(outcome: "success" | "cancel"): string {
      let url: URL;
      try {
        url = new URL(referer);
      } catch {
        url = new URL("http://localhost/");
      }
      url.searchParams.set("pf_cart", outcome);
      if (outcome === "success") url.searchParams.set("pf_cart_id", cartCheckoutRecordId);
      return url.toString();
    }

    const result = await createCartCheckout(
      { id: cartCheckoutRecordId, siteId, items: body.items, successUrl: returnUrl("success"), cancelUrl: returnUrl("cancel") },
      cartCheckoutDeps,
    );

    switch (result.status) {
      case "created":
        reply.status(201);
        return { url: result.url };
      case "empty_cart":
        throw validationError("cart is empty");
      case "invalid_items":
        throw validationError("one or more cart items failed validation", result.issues);
      case "mixed_currency":
        throw validationError("a single checkout cannot mix products priced in different currencies");
      case "no_connection":
        throw notFound("this site has not connected a Stripe account");
      case "provider_error":
        throw new ApiError("internal", "the payment provider could not create a checkout session");
    }
  });

  // ---- KAN-1246 / ADR-0018 (part 3 addendum): the post-purchase receipt
  // read — no principal, keyed by the cart-checkout record id CartDrawer's
  // own success redirect now carries (`pf_cart_id`, see the create route
  // above). Reads `cart_checkout_records` with the SAME no-principal
  // tenant-context trust model the create route already uses
  // (withTenantContext(pool, { siteId }) with siteId taken straight from
  // the URL — no new public-read RLS policy needed; see the ADR addendum's
  // point 5 for the full reasoning) rather than a new public-read policy,
  // which would stay permissive for any future context-free query against
  // this visitor-PII-bearing table forever. Returns only what a visitor
  // needs to see their own post-purchase message — never buyer_email,
  // amount, or anything else this row carries. ----
  app.get<{ Params: { siteId: string; cartCheckoutRecordId: string } }>(
    "/v1/runtime/sites/:siteId/cart-checkout/:cartCheckoutRecordId/receipt",
    async (request, reply) => {
      reply.header("access-control-allow-origin", "*");
      const { siteId, cartCheckoutRecordId } = request.params;

      const record = await withTenantContext(pool, { siteId }, (client) => getCartCheckoutRecordById(client, siteId, cartCheckoutRecordId));
      if (!record || record.status !== "completed") throw notFound("no completed cart checkout for that id on this site");

      const items = await Promise.all(
        record.items.map(async (line) => {
          const product = await withTenantContext(pool, {}, (client) => getProductPublic(client, line.productId));
          return {
            productId: line.productId,
            title: line.title,
            fulfillmentType: line.fulfillmentType,
            successMessage: product?.successMessage ?? "Thank you for your purchase.",
          };
        }),
      );
      return { items };
    },
  );

  // ---- KAN-1246 / ADR-0018 (part 3 addendum): live stock display for
  // productGrid/productDetail — no principal, relies on the SAME
  // `products_public_read` policy (0014_kan1245_cart_checkout.sql) the
  // cart-checkout runtime route's own product read already uses. This is
  // presentational only (R4's "static-first" tradeoff, same spirit
  // PLAN.md's own R4 discussion already accepts elsewhere) — the actual
  // source of truth at purchase time remains createCartCheckout's own
  // server-side stock revalidation; this endpoint only improves what the
  // visitor sees before they try to buy, so a published page can show
  // "sold out" without waiting for a republish. ----
  app.get<{ Params: { siteId: string; productId: string } }>("/v1/runtime/sites/:siteId/products/:productId/stock", async (request, reply) => {
    reply.header("access-control-allow-origin", "*");
    const { siteId, productId } = request.params;
    const product = await withTenantContext(pool, {}, (client) => getProductPublic(client, productId));
    if (!product || product.siteId !== siteId) throw notFound("product not found");
    return { fulfillmentType: product.fulfillmentType, stockCount: product.stockCount };
  });

  // ---- Dev-only: force webhook retries to run now, the same "dev-only
  // bootstrap, not a product mutation" pattern as /v1/dev/domains/:id/advance
  // — lets e2e and local dev exercise backoff/retry without waiting for
  // real wall-clock time to pass. ----
  app.post<{ Params: { siteId: string } }>("/v1/dev/webhooks/:siteId/retry", async (request) => {
    const retried = await retryDueWebhookDeliveries(pool, request.params.siteId, fetchImpl);
    return { retried };
  });

  // ---- Host-based public routing (Slice 4 / R1): every request that
  // matches no route above falls through here. This is what actually
  // makes "<slug>.<platformHost>" — the free hosting every site already
  // gets — and an `active` custom domain resolve to anything; before this,
  // the only public address for a site was its opaque content-hash bundle
  // URL. Unauthenticated on purpose, same reasoning as /v1/bundles/:hash/*:
  // a published site's address is meant to be public. ----
  app.setNotFoundHandler(async (request, reply) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return reply.status(404).send({ error: { code: "not_found", message: "not found" } });
    }

    const host = (request.headers.host ?? "").split(":")[0] ?? "";
    let siteId: string | null = null;

    if (host !== "" && host.endsWith(`.${platformHost}`)) {
      const slug = host.slice(0, -(platformHost.length + 1));
      const site = await withTenantContext(pool, {}, (client) => getSiteBySlug(client, slug));
      siteId = site?.id ?? null;
    } else if (host !== "") {
      const domain = await withTenantContext(pool, {}, (client) => findActiveCustomDomainByHostname(client, host));
      siteId = domain?.siteId ?? null;
    }

    if (!siteId) {
      return reply.status(404).send({ error: { code: "not_found", message: "not found" } });
    }

    // Slice 8, R7: cancelling stops serving only after the 30-day
    // retention window fully elapses — never sooner, and never blocking
    // export, which doesn't go through this route at all. A grace-period
    // (past_due) account is never affected here; only isRetentionExpired's
    // one condition is.
    const site = await withTenantContext(pool, { siteId }, (client) => getSite(client, siteId as string));
    const subscription = site ? await withTenantContext(pool, {}, (client) => getSubscriptionByAccountId(client, site.ownerId)) : null;
    if (subscription && isRetentionExpired(subscription)) {
      reply.type("text/html; charset=utf-8");
      return reply.status(404).send("<!doctype html><title>Not available</title><p>This site is no longer available.</p>");
    }

    const live = await withTenantContext(pool, { siteId }, (client) => getLivePublish(client, siteId as string));
    if (!live) {
      reply.type("text/html; charset=utf-8");
      return reply.status(404).send("<!doctype html><title>Not published</title><p>This site hasn't been published yet.</p>");
    }

    const wildcardPath = request.url.split("?")[0]?.replace(/^\//, "") ?? "";
    return serveBundleFile(bundleStoreDir, live.contentHash, wildcardPath, reply, request.url);
  });

  return app;
}

export { API_MUTATIONS };
