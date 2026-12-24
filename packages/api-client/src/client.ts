import type {
  AccountSummary,
  Asset,
  ConfigureFormInput,
  ConflictDetails,
  CreatePostInput,
  CreateSiteFromTemplateResult,
  CreateSiteResult,
  DomainWithInstruction,
  FormSettings,
  FormWithSettings,
  IssuedApiToken,
  ListPostsQuery,
  ListPostsResult,
  ListProductsQuery,
  ListProductsResult,
  ListSubmissionsQuery,
  ListSubmissionsResult,
  ListWebhookDeliveriesQuery,
  ListWebhookDeliveriesResult,
  PageDocument,
  PageSummary,
  PostDocument,
  ProductDocument,
  CreateProductInput,
  WriteProductInput,
  PreviewResult,
  PublishRecord,
  PublishResult,
  SignupResult,
  SiteMember,
  SiteOutline,
  SiteRole,
  SiteSummary,
  SiteUsage,
  Subscription,
  TemplateSummary,
  ThemeDocument,
  ThemeTokens,
  UpgradePlanResult,
  UploadAssetInput,
  VerifyEmailResult,
  WritePageInput,
  WritePostInput,
  SetAvailabilityInput,
  AvailabilityRule,
  ListBookingsQuery,
  ListBookingsResult,
  Booking,
  ConnectCalendarInput,
  CalendarConnectionStatus,
  EventSignupWidget,
  ListEventSignupsQuery,
  ListEventSignupsResult,
  ConnectStripeInput,
  StripeConnectionStatus,
  ListPaymentsQuery,
  ListPaymentsResult,
  ListSubscriptionsQuery,
  ListSubscriptionsResult,
  ListOrdersQuery,
  ListOrdersResult,
  OrderWithItems,
  MarkOrderItemShippedInput,
  OrderItem,
  OrderExportRow,
} from "./types.js";

export type ApiErrorCode =
  | "validation_error"
  | "not_found"
  | "conflict"
  | "unauthorized"
  | "forbidden"
  | "plan_required"
  | "rate_limited"
  | "internal";

/**
 * Every ApiError the server throws (apps/api/src/errors.ts) lands here with
 * its `code` intact — this is what apps/cli maps onto R13's exit codes
 * (1 user error, 2 conflict, 3 auth, 4 upstream) without string-matching.
 */
export class ApiClientError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }

  /** Narrows `details` when this is the one error shape that carries a typed payload. */
  asConflict(): ConflictDetails | undefined {
    return this.code === "conflict" ? (this.details as ConflictDetails) : undefined;
  }
}

/** Thrown for network failure — no response at all, as opposed to an error response (R13's exit code 4, "upstream"). */
export class ApiUnreachableError extends Error {
  constructor(cause: unknown) {
    super(`could not reach the prefab API: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "ApiUnreachableError";
    this.cause = cause;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  /** A per-site API token (ADR-0001) — set for the CLI and MCP. Omit for the browser editor, which authenticates via cookie. */
  token?: string;
  /**
   * A previously-captured session cookie (see `devLogin`). Node's fetch has
   * no persistent cookie jar the way a browser does, so the CLI must carry
   * this explicitly across process runs (e.g. a local config file) — the
   * browser editor never sets this, relying on `credentials: "include"`
   * instead.
   */
  cookie?: string;
  /** Per-request abort timeout in ms. Default 10s. */
  timeoutMs?: number;
}

export class ApiClient {
  private sessionCookie: string | undefined;

  constructor(private readonly options: ApiClientOptions) {
    this.sessionCookie = options.cookie;
  }

  /**
   * KAN-1206: exposed so a caller can build an absolute URL for a plain
   * `<img>`/`<a>` tag (a template thumbnail, say) — those don't go through
   * `request()`'s fetch wrapper, so they need the same origin prefix by
   * hand. Empty string in the browser editor's dev/same-origin setup
   * (see apps/editor/src/api.ts), an absolute API origin otherwise.
   */
  get baseUrl(): string {
    return this.options.baseUrl;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.options.baseUrl}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...(this.options.token
            ? { authorization: `Bearer ${this.options.token}` }
            : this.sessionCookie
              ? { cookie: this.sessionCookie }
              : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        credentials: this.options.token || this.sessionCookie ? "omit" : "include",
        // A refused connection fails fast on its own; this bound is for a
        // network that silently drops packets instead — R16 requires a
        // blocked network to fail with exit code 4, never hang.
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch (error) {
      throw new ApiUnreachableError(error);
    }

    if (response.status === 204) return undefined as T;

    const payload = await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = payload?.error ?? { code: "internal", message: `request failed with status ${response.status}` };
      throw new ApiClientError(error.code, response.status, error.message, error.details);
    }
    return payload as T;
  }

  /** Only the export-as-CSV endpoint needs a non-JSON response body — everything else in this client is JSON. */
  private async requestText(method: string, path: string): Promise<string> {
    let response: Response;
    try {
      response = await fetch(`${this.options.baseUrl}${path}`, {
        method,
        headers: {
          ...(this.options.token
            ? { authorization: `Bearer ${this.options.token}` }
            : this.sessionCookie
              ? { cookie: this.sessionCookie }
              : {}),
        },
        credentials: this.options.token || this.sessionCookie ? "omit" : "include",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch (error) {
      throw new ApiUnreachableError(error);
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => undefined);
      const error = payload?.error ?? { code: "internal", message: `request failed with status ${response.status}` };
      throw new ApiClientError(error.code, response.status, error.message, error.details);
    }
    return response.text();
  }

  // ---- identity bootstrap ----
  /**
   * Shared by every endpoint that can mint a session cookie (dev/login,
   * signup verification) — bypasses `request()` because it needs the
   * response *headers*, not just the body. `getSessionCookie()` lets a
   * caller (the CLI) persist it across process runs.
   */
  private async authRequest<T>(path: string, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.options.baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch (error) {
      throw new ApiUnreachableError(error);
    }

    const payload = await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = payload?.error ?? { code: "internal", message: `request failed with status ${response.status}` };
      throw new ApiClientError(error.code, response.status, error.message, error.details);
    }

    const setCookie = response.headers.get("set-cookie");
    if (setCookie) this.sessionCookie = setCookie.split(";")[0];

    return payload as T;
  }

  /** Dev-only bootstrap (see apps/api's `/v1/dev/login`) — real signup below replaces this for production users. */
  devLogin(email: string): Promise<{ accountId: string }> {
    return this.authRequest("/v1/dev/login", { email });
  }

  getSessionCookie(): string | undefined {
    return this.sessionCookie;
  }

  // ---- account.signup / account.verifyEmail (Slice 3) ----
  signup(email: string): Promise<SignupResult> {
    return this.request("POST", "/v1/signup", { email });
  }

  /** Verifying mints a session exactly like `devLogin` — see `authRequest`. */
  verifyEmail(email: string, code: string): Promise<VerifyEmailResult> {
    return this.authRequest("/v1/signup/verify", { email, code });
  }

  // ---- account.me / account.logout (audit H6) — not product mutations
  // the CLI/MCP need parity for; see the API route comments. ----
  getAccountMe(): Promise<AccountSummary> {
    return this.request("GET", "/v1/account/me");
  }

  logout(): Promise<{ ok: true }> {
    return this.request("POST", "/v1/logout");
  }

  // ---- template.list / site.createFromTemplate (Slice 3, ADR-0011) ----
  listTemplates(): Promise<TemplateSummary[]> {
    return this.request("GET", "/v1/templates");
  }

  createSiteFromTemplate(templateId: string, input: { slug: string; name: string }): Promise<CreateSiteFromTemplateResult> {
    return this.request("POST", `/v1/templates/${templateId}/use`, input);
  }

  cloneSite(siteId: string, input: { slug: string; name: string }): Promise<{ site: SiteSummary; pages: PageDocument[]; clonedFrom: string }> {
    return this.request("POST", `/v1/sites/${siteId}/clone`, input);
  }

  // ---- domain.add / domain.list / domain.verify / domain.remove (Slice 4) ----
  addDomain(siteId: string, hostname: string): Promise<DomainWithInstruction> {
    return this.request("POST", `/v1/sites/${siteId}/domains`, { hostname });
  }

  listDomains(siteId: string): Promise<DomainWithInstruction[]> {
    return this.request("GET", `/v1/sites/${siteId}/domains`);
  }

  verifyDomain(siteId: string, domainId: string): Promise<DomainWithInstruction> {
    return this.request("POST", `/v1/sites/${siteId}/domains/${domainId}/verify`);
  }

  removeDomain(siteId: string, domainId: string): Promise<{ removed: true }> {
    return this.request("DELETE", `/v1/sites/${siteId}/domains/${domainId}`);
  }

  // ---- site.create / site.list / site.get ----
  createSite(input: { slug: string; name: string }): Promise<CreateSiteResult> {
    return this.request("POST", "/v1/sites", input);
  }

  listSites(): Promise<SiteSummary[]> {
    return this.request("GET", "/v1/sites");
  }

  getSite(siteId: string): Promise<SiteSummary> {
    return this.request("GET", `/v1/sites/${siteId}`);
  }

  // ---- theme.get / theme.update ----
  getTheme(siteId: string): Promise<ThemeDocument> {
    return this.request("GET", `/v1/sites/${siteId}/theme`);
  }

  updateTheme(siteId: string, tokens: ThemeTokens): Promise<ThemeDocument> {
    return this.request("PUT", `/v1/sites/${siteId}/theme`, { tokens });
  }

  // ---- page.create / page.write ----
  createPage(siteId: string, input: { slug: string; title: string }): Promise<PageDocument> {
    return this.request("POST", `/v1/sites/${siteId}/pages`, input);
  }

  listPages(siteId: string): Promise<PageSummary[]> {
    return this.request("GET", `/v1/sites/${siteId}/pages`);
  }

  getPage(siteId: string, pageId: string): Promise<PageDocument> {
    return this.request("GET", `/v1/sites/${siteId}/pages/${pageId}`);
  }

  writePage(siteId: string, pageId: string, input: WritePageInput): Promise<PageDocument> {
    return this.request("PUT", `/v1/sites/${siteId}/pages/${pageId}`, input);
  }

  // ---- post.create / post.list / post.get / post.write (Slice 5) ----
  createPost(siteId: string, input: CreatePostInput): Promise<PostDocument> {
    return this.request("POST", `/v1/sites/${siteId}/posts`, input);
  }

  listPosts(siteId: string, query: ListPostsQuery = {}): Promise<ListPostsResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    if (query.status) params.set("status", query.status);
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/posts${qs ? `?${qs}` : ""}`);
  }

  getPost(siteId: string, postId: string): Promise<PostDocument> {
    return this.request("GET", `/v1/sites/${siteId}/posts/${postId}`);
  }

  writePost(siteId: string, postId: string, input: WritePostInput): Promise<PostDocument> {
    return this.request("PUT", `/v1/sites/${siteId}/posts/${postId}`, input);
  }

  // ---- product.create / product.list / product.get / product.write (KAN-1244) ----
  createProduct(siteId: string, input: CreateProductInput): Promise<ProductDocument> {
    return this.request("POST", `/v1/sites/${siteId}/products`, input);
  }

  listProducts(siteId: string, query: ListProductsQuery = {}): Promise<ListProductsResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    if (query.status) params.set("status", query.status);
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/products${qs ? `?${qs}` : ""}`);
  }

  getProduct(siteId: string, productId: string): Promise<ProductDocument> {
    return this.request("GET", `/v1/sites/${siteId}/products/${productId}`);
  }

  writeProduct(siteId: string, productId: string, input: WriteProductInput): Promise<ProductDocument> {
    return this.request("PUT", `/v1/sites/${siteId}/products/${productId}`, input);
  }

  // ---- asset.upload / asset.list ----
  uploadAsset(siteId: string, input: UploadAssetInput): Promise<Asset> {
    return this.request("POST", `/v1/sites/${siteId}/assets`, input);
  }

  listAssets(siteId: string): Promise<Asset[]> {
    return this.request("GET", `/v1/sites/${siteId}/assets`);
  }

  // ---- token.create ----
  createToken(siteId: string, input: { name: string }): Promise<IssuedApiToken> {
    return this.request("POST", `/v1/sites/${siteId}/tokens`, input);
  }

  // ---- site.outline (R14) ----
  getOutline(siteId: string): Promise<SiteOutline> {
    return this.request("GET", `/v1/sites/${siteId}/outline`);
  }

  // ---- publish.create / publish.rollback ----
  publish(siteId: string): Promise<PublishResult> {
    return this.request("POST", `/v1/sites/${siteId}/publish`);
  }

  rollback(siteId: string, publishId: string): Promise<{ publish: PublishRecord }> {
    return this.request("POST", `/v1/sites/${siteId}/publishes/${publishId}/rollback`);
  }

  listPublishes(siteId: string): Promise<PublishRecord[]> {
    return this.request("GET", `/v1/sites/${siteId}/publishes`);
  }

  // ---- preview (R15) ----
  preview(siteId: string): Promise<PreviewResult> {
    return this.request("POST", `/v1/sites/${siteId}/preview`);
  }

  // ---- form.configure / form.get / submission.list / submission.export / submission.delete (Slice 6) ----
  configureForm(siteId: string, formId: string, input: ConfigureFormInput): Promise<FormSettings> {
    return this.request("PUT", `/v1/sites/${siteId}/forms/${formId}`, input);
  }

  getForm(siteId: string, formId: string): Promise<FormWithSettings> {
    return this.request("GET", `/v1/sites/${siteId}/forms/${formId}`);
  }

  listSubmissions(siteId: string, formId: string, query: ListSubmissionsQuery = {}): Promise<ListSubmissionsResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/forms/${formId}/submissions${qs ? `?${qs}` : ""}`);
  }

  exportSubmissionsCsv(siteId: string, formId: string): Promise<string> {
    return this.requestText("GET", `/v1/sites/${siteId}/forms/${formId}/submissions/export?format=csv`);
  }

  exportContactsCsv(siteId: string): Promise<string> {
    return this.requestText("GET", `/v1/sites/${siteId}/contacts/export?format=csv`);
  }

  exportContactsJson(siteId: string): Promise<Array<{ email: string; firstSeenAt: string; forms: string[] }>> {
    return this.request("GET", `/v1/sites/${siteId}/contacts/export?format=json`);
  }

  exportSubmissionsJson(siteId: string, formId: string): Promise<Array<{ id: string; createdAt: string; notifyStatus: string; values: Record<string, unknown> }>> {
    return this.request("GET", `/v1/sites/${siteId}/forms/${formId}/submissions/export?format=json`);
  }

  getSubmission(siteId: string, formId: string, submissionId: string): Promise<{ id: string; siteId: string; formId: string; values: Record<string, unknown>; ip: string | null; notifyStatus: string; notifyError: string | null; createdAt: string }> {
    return this.request("GET", `/v1/sites/${siteId}/forms/${formId}/submissions/${submissionId}`);
  }

  deleteSubmission(siteId: string, formId: string, submissionId: string): Promise<{ removed: true }> {
    return this.request("DELETE", `/v1/sites/${siteId}/forms/${formId}/submissions/${submissionId}`);
  }

  // ---- webhookDelivery.list (KAN-1264) ----
  listWebhookDeliveries(siteId: string, formId: string, query: ListWebhookDeliveriesQuery = {}): Promise<ListWebhookDeliveriesResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/forms/${formId}/webhook-deliveries${qs ? `?${qs}` : ""}`);
  }

  // ---- eventSignupWidget.get / eventSignup.list / eventSignup.export / eventSignup.delete (KAN-1138) ----
  getEventSignupWidget(siteId: string, widgetId: string): Promise<EventSignupWidget> {
    return this.request("GET", `/v1/sites/${siteId}/event-signups/${widgetId}`);
  }

  listEventSignups(siteId: string, widgetId: string, query: ListEventSignupsQuery = {}): Promise<ListEventSignupsResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/event-signups/${widgetId}/signups${qs ? `?${qs}` : ""}`);
  }

  exportEventSignupsCsv(siteId: string, widgetId: string): Promise<string> {
    return this.requestText("GET", `/v1/sites/${siteId}/event-signups/${widgetId}/signups/export?format=csv`);
  }

  exportEventSignupsJson(
    siteId: string,
    widgetId: string,
  ): Promise<Array<{ id: string; createdAt: string; status: string; position: number | null; values: Record<string, unknown> }>> {
    return this.request("GET", `/v1/sites/${siteId}/event-signups/${widgetId}/signups/export?format=json`);
  }

  deleteEventSignup(siteId: string, widgetId: string, signupId: string): Promise<{ removed: true }> {
    return this.request("DELETE", `/v1/sites/${siteId}/event-signups/${widgetId}/signups/${signupId}`);
  }

  // ---- member.invite / member.list / member.updateRole / member.remove (Slice 8) ----
  inviteMember(siteId: string, input: { email: string; role: Exclude<SiteRole, "owner"> }): Promise<SiteMember> {
    return this.request("POST", `/v1/sites/${siteId}/members`, input);
  }

  listMembers(siteId: string): Promise<SiteMember[]> {
    return this.request("GET", `/v1/sites/${siteId}/members`);
  }

  updateMemberRole(siteId: string, accountId: string, role: Exclude<SiteRole, "owner">): Promise<SiteMember> {
    return this.request("PUT", `/v1/sites/${siteId}/members/${accountId}`, { role });
  }

  removeMember(siteId: string, accountId: string): Promise<{ removed: true }> {
    return this.request("DELETE", `/v1/sites/${siteId}/members/${accountId}`);
  }

  // ---- plan.upgrade / plan.cancel / subscription.get (Slice 8, ADR-0012) ----
  getSiteUsage(siteId: string): Promise<SiteUsage> {
    return this.request("GET", `/v1/sites/${siteId}/usage`);
  }

  getSubscription(): Promise<Subscription> {
    return this.request("GET", "/v1/account/subscription");
  }

  upgradePlan(): Promise<UpgradePlanResult> {
    return this.request("POST", "/v1/account/plan", { plan: "pro" });
  }

  cancelPlan(): Promise<Subscription> {
    return this.request("POST", "/v1/account/plan/cancel");
  }

  // ---- availability.set / availability.get (Slice 9, ADR-0009) ----
  setAvailability(siteId: string, input: SetAvailabilityInput): Promise<AvailabilityRule> {
    return this.request("PUT", `/v1/sites/${siteId}/availability`, input);
  }

  getAvailability(siteId: string): Promise<AvailabilityRule | null> {
    return this.request("GET", `/v1/sites/${siteId}/availability`);
  }

  // ---- booking.list / booking.cancel (Slice 9) ----
  getBooking(siteId: string, bookingId: string): Promise<Booking> {
    return this.request("GET", `/v1/sites/${siteId}/bookings/${bookingId}`);
  }

  deleteBooking(siteId: string, bookingId: string): Promise<{ removed: true }> {
    return this.request("DELETE", `/v1/sites/${siteId}/bookings/${bookingId}`);
  }

  listBookings(siteId: string, query: ListBookingsQuery = {}): Promise<ListBookingsResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    if (query.status !== undefined) params.set("status", query.status);
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/bookings${qs ? `?${qs}` : ""}`);
  }

  cancelBooking(siteId: string, bookingId: string): Promise<Booking> {
    return this.request("POST", `/v1/sites/${siteId}/bookings/${bookingId}/cancel`);
  }

  // ---- calendar.connect / calendar.disconnect / calendar.status (Slice 9) ----
  connectCalendar(siteId: string, input: ConnectCalendarInput): Promise<CalendarConnectionStatus> {
    return this.request("POST", `/v1/sites/${siteId}/calendar`, input);
  }

  disconnectCalendar(siteId: string): Promise<{ removed: true }> {
    return this.request("DELETE", `/v1/sites/${siteId}/calendar`);
  }

  getCalendarStatus(siteId: string): Promise<CalendarConnectionStatus | null> {
    return this.request("GET", `/v1/sites/${siteId}/calendar`);
  }

  // ---- stripe.connect / stripe.disconnect / stripe.status (Slice 10 / KAN-1137, ADR-0005) ----
  connectStripe(siteId: string, input: ConnectStripeInput): Promise<StripeConnectionStatus> {
    return this.request("POST", `/v1/sites/${siteId}/stripe`, input);
  }

  disconnectStripe(siteId: string): Promise<{ removed: true }> {
    return this.request("DELETE", `/v1/sites/${siteId}/stripe`);
  }

  getStripeStatus(siteId: string): Promise<StripeConnectionStatus | null> {
    return this.request("GET", `/v1/sites/${siteId}/stripe`);
  }

  // ---- payment.list (Slice 10 / KAN-1137) ----
  listPayments(siteId: string, blockId: string, query: ListPaymentsQuery = {}): Promise<ListPaymentsResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/payment-blocks/${blockId}/payments${qs ? `?${qs}` : ""}`);
  }

  // ---- subscription.list (KAN-1154 part 2) — mirrors listPayments exactly. ----
  listSubscriptions(siteId: string, blockId: string, query: ListSubscriptionsQuery = {}): Promise<ListSubscriptionsResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/subscription-blocks/${blockId}/subscriptions${qs ? `?${qs}` : ""}`);
  }

  // ---- order.list / order.get / order.export / order.markShipped
  // (KAN-1246 / ADR-0018 part 3 addendum) — an "order" is a
  // cart_checkout_records row once its status moves to 'completed'; see
  // that ADR addendum's point 1. ----
  listOrders(siteId: string, query: ListOrdersQuery = {}): Promise<ListOrdersResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    if (query.status) params.set("status", query.status);
    const qs = params.toString();
    return this.request("GET", `/v1/sites/${siteId}/orders${qs ? `?${qs}` : ""}`);
  }

  getOrder(siteId: string, orderId: string): Promise<OrderWithItems> {
    return this.request("GET", `/v1/sites/${siteId}/orders/${orderId}`);
  }

  exportOrdersCsv(siteId: string): Promise<string> {
    return this.requestText("GET", `/v1/sites/${siteId}/orders/export?format=csv`);
  }

  exportOrdersJson(siteId: string): Promise<OrderExportRow[]> {
    return this.request("GET", `/v1/sites/${siteId}/orders/export?format=json`);
  }

  markOrderItemShipped(siteId: string, orderItemId: string, input: MarkOrderItemShippedInput): Promise<OrderItem> {
    return this.request("POST", `/v1/sites/${siteId}/orders/items/${orderItemId}/ship`, input);
  }

  resolveUrl(path: string): string {
    return `${this.options.baseUrl}${path}`;
  }
}
