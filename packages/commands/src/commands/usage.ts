import type { Command } from "../registry.js";
import type { SiteUsage } from "@prefab/api-client";

export const usageGet: Command<{ siteId: string }, SiteUsage> = {
  name: "usage.get",
  description: "A site's usage: submissions, bookings and event sign-ups this UTC month and in total (PRE-71)",
  run: (ctx, args) => ctx.api.getSiteUsage(args.siteId),
};
