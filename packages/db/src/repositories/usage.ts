import type { PoolClient } from "pg";

export interface SiteUsage {
  /** Start of the UTC calendar month the `thisMonth` counts cover (ISO). */
  periodStart: string;
  submissions: { thisMonth: number; total: number };
  bookings: { thisMonth: number; total: number };
  eventSignups: { thisMonth: number; total: number };
}

async function counts(client: PoolClient, table: "submissions" | "bookings" | "event_signups", siteId: string, since: Date) {
  const result = await client.query<{ total: string; this_month: string }>(
    `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE created_at >= $2) AS this_month FROM ${table} WHERE site_id = $1`,
    [siteId, since],
  );
  return { thisMonth: Number(result.rows[0]!.this_month), total: Number(result.rows[0]!.total) };
}

/** Counts read straight from the tenant tables — no separate metering store. Bandwidth is not metered: there is no source for it in the platform yet (see PRE-71). */
export async function getSiteUsage(client: PoolClient, siteId: string, now: Date = new Date()): Promise<SiteUsage> {
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [submissions, bookings, eventSignups] = await Promise.all([
    counts(client, "submissions", siteId, periodStart),
    counts(client, "bookings", siteId, periodStart),
    counts(client, "event_signups", siteId, periodStart),
  ]);
  return { periodStart: periodStart.toISOString(), submissions, bookings, eventSignups };
}
