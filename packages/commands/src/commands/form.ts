import type { Command } from "../registry.js";
import type {
  ConfigureFormInput,
  FormSettings,
  FormWithSettings,
  ListSubmissionsQuery,
  ListSubmissionsResult,
  ListWebhookDeliveriesQuery,
  ListWebhookDeliveriesResult,
} from "@prefab/api-client";

export const formConfigure: Command<{ siteId: string; formId: string } & ConfigureFormInput, FormSettings> = {
  name: "form.configure",
  mutation: "form.configure",
  description: "Set a Form block's notification email and/or webhook URL (Slice 6) — field definitions live in the block itself, edited via page.write",
  run: (ctx, args) => {
    const { siteId, formId, ...input } = args;
    return ctx.api.configureForm(siteId, formId, input);
  },
};

export const formGet: Command<{ siteId: string; formId: string }, FormWithSettings> = {
  name: "form.get",
  description: "Get a form's published field manifest and its current notification/webhook settings",
  run: (ctx, args) => ctx.api.getForm(args.siteId, args.formId),
};

export const submissionList: Command<{ siteId: string; formId: string } & ListSubmissionsQuery, ListSubmissionsResult> = {
  name: "submission.list",
  description: "List a form's submissions, paginated",
  run: (ctx, args) => {
    const { siteId, formId, ...query } = args;
    return ctx.api.listSubmissions(siteId, formId, query);
  },
};

export const submissionExport: Command<{ siteId: string; formId: string; format?: "csv" | "json" }, string> = {
  name: "submission.export",
  description: "Export a form's submissions as CSV or JSON (default CSV)",
  run: async (ctx, args) => {
    if (args.format === "json") return JSON.stringify(await ctx.api.exportSubmissionsJson(args.siteId, args.formId), null, 2);
    return ctx.api.exportSubmissionsCsv(args.siteId, args.formId);
  },
};

export const contactsExport: Command<{ siteId: string; format?: "csv" | "json" }, string> = {
  name: "contacts.export",
  description:
    "Export the site's newsletter contacts (visitors who ticked a 'consent' checkbox on a form with an email field) as CSV or JSON (default CSV)",
  run: async (ctx, args) => {
    if (args.format === "json") return JSON.stringify(await ctx.api.exportContactsJson(args.siteId), null, 2);
    return ctx.api.exportContactsCsv(args.siteId);
  },
};

export const submissionGet: Command<{ siteId: string; formId: string; submissionId: string }, unknown> = {
  name: "submission.get",
  description: "Export one submission record as JSON — PDPA/GDPR per-record export",
  run: (ctx, args) => ctx.api.getSubmission(args.siteId, args.formId, args.submissionId),
};

export const submissionDelete: Command<{ siteId: string; formId: string; submissionId: string }, { removed: true }> = {
  name: "submission.delete",
  mutation: "submission.delete",
  description: "Delete a single submission — PDPA/GDPR per-record deletion (Slice 6)",
  run: (ctx, args) => ctx.api.deleteSubmission(args.siteId, args.formId, args.submissionId),
};

/**
 * KAN-1264: a read, not a mutation (no `mutation:` entry — see this card's
 * new API route for why ADR-0003 parity does not apply here). Added anyway
 * for consistency with formGet/submissionList, which are also reads
 * exposed via the CLI even though not required.
 */
export const webhookDeliveryList: Command<{ siteId: string; formId: string } & ListWebhookDeliveriesQuery, ListWebhookDeliveriesResult> = {
  name: "webhookDelivery.list",
  description: "List a form's webhook delivery attempts (any status), paginated",
  run: (ctx, args) => {
    const { siteId, formId, ...query } = args;
    return ctx.api.listWebhookDeliveries(siteId, formId, query);
  },
};
