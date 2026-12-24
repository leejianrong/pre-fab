import type { Command } from "../registry.js";
import type { CreateSiteFromTemplateResult, TemplateSummary } from "@prefab/api-client";

export const templateList: Command<Record<string, never>, TemplateSummary[]> = {
  name: "template.list",
  description: "List the templates available to fork a new site from (ADR-0011)",
  run: (ctx) => ctx.api.listTemplates(),
};

export const siteClone: Command<
  { siteId: string; slug: string; name: string },
  { site: unknown; pages: unknown[]; clonedFrom: string }
> = {
  name: "site.clone",
  mutation: "site.clone",
  description: "Duplicate a site's theme and pages into a new site (fresh ids; posts, products, domains and form settings are not copied)",
  run: (ctx, args) => ctx.api.cloneSite(args.siteId, { slug: args.slug, name: args.name }),
};

export const siteCreateFromTemplate: Command<
  { templateId: string; slug: string; name: string },
  CreateSiteFromTemplateResult
> = {
  name: "site.createFromTemplate",
  mutation: "site.createFromTemplate",
  description: "Fork a template into a new site — every page and block gets a fresh id (ADR-0011)",
  run: (ctx, args) => ctx.api.createSiteFromTemplate(args.templateId, { slug: args.slug, name: args.name }),
};
