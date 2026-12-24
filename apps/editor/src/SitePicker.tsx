import { useEffect, useState, type CSSProperties } from "react";
import type { SiteSummary, SiteUsage } from "@prefab/api-client";
import { TemplateGallery } from "./TemplateGallery.js";
import { OnboardingWizard } from "./OnboardingWizard.js";
import { AccountMenu } from "./AccountMenu.js";
import { api } from "./api.js";
import { Card, FilledButton, OutlinedButton, TextField } from "./ui/index.js";

export function SitePicker({
  onSiteSelected,
  onLoggedOut,
}: {
  onSiteSelected: (siteId: string, opts?: { firstRun?: boolean }) => void;
  onLoggedOut: () => void;
}) {
  const [sites, setSites] = useState<SiteSummary[] | null>(null);
  // PRE-78: this month's activity per site, fetched best-effort after the list
  // loads; a failed or slow fetch just leaves that site's line out.
  const [usage, setUsage] = useState<Record<string, SiteUsage>>({});
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Opt-in, additive entry point (KAN-1130) — the existing template gallery
  // and blank-site form below are untouched, so nothing that already
  // depends on them (e2e included) changes when the wizard isn't open.
  const [wizardOpen, setWizardOpen] = useState(false);

  useEffect(() => {
    api
      .listSites()
      .then((list) => {
        setSites(list);
        for (const site of list) {
          api
            .getSiteUsage(site.id)
            .then((u) => setUsage((prev) => ({ ...prev, [site.id]: u })))
            .catch(() => undefined);
        }
      })
      .catch((err) => setError(String(err)));
  }, []);

  async function createSite(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await api.createSite({ slug, name });
      onSiteSelected(result.site.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  // PRE-78: duplicate a site (theme + pages, fresh ids) under a new name.
  async function duplicateSite(site: SiteSummary) {
    const copyName = window.prompt("Name for the copy", `${site.name} copy`)?.trim();
    if (!copyName) return;
    const copySlug = `${copyName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 55)}-${Math.random().toString(36).slice(2, 6)}`;
    setError(null);
    try {
      const result = await api.cloneSite(site.id, { slug: copySlug, name: copyName });
      setSites((prev) => [...(prev ?? []), result.site]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const accountBar = (
    <div style={{ display: "flex", justifyContent: "flex-end", padding: "0.75rem 1rem 0" }}>
      <AccountMenu onLoggedOut={onLoggedOut} />
    </div>
  );

  if (wizardOpen) {
    return (
      <>
        {accountBar}
        <div style={{ maxWidth: 480, margin: "4rem auto" }}>
          <OnboardingWizard onSiteCreated={onSiteSelected} onCancel={() => setWizardOpen(false)} />
        </div>
      </>
    );
  }

  return (
    <>
      {accountBar}
      <div style={{ maxWidth: 480, margin: "4rem auto", padding: "0 1rem", display: "grid", gap: "1.5rem" }}>
      <div>
        <h2 className="pf-section-title">Your sites</h2>
        {sites === null ? (
          <p className="pf-supporting-text">Loading…</p>
        ) : sites.length === 0 ? (
          <p className="pf-supporting-text">No sites yet — create one below.</p>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: "0.5rem" }}>
            {sites.map((site) => (
              <li key={site.id} style={{ display: "flex", gap: "0.5rem", alignItems: "stretch" }}>
                <Card interactive onClick={() => onSiteSelected(site.id)} style={{ flex: 1 }}>
                  {site.name} <span style={{ color: "var(--md-sys-color-on-surface-variant)" }}>({site.slug})</span>
                  {usage[site.id] ? (
                    <div className="pf-supporting-text">
                      This month: {usage[site.id]!.submissions.thisMonth} form submissions, {usage[site.id]!.bookings.thisMonth} bookings
                    </div>
                  ) : null}
                </Card>
                <OutlinedButton onClick={() => void duplicateSite(site)}>
                  Duplicate
                </OutlinedButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Card
        interactive
        onClick={() => setWizardOpen(true)}
        style={
          {
            border: "1px dashed var(--md-sys-color-primary)",
            background: "var(--md-sys-color-primary-container)",
            color: "var(--md-sys-color-on-primary-container)",
            "--pf-card-hover-base": "var(--md-sys-color-primary-container)",
          } as CSSProperties
        }
      >
        <strong>Not sure where to start?</strong>
        <div className="pf-supporting-text" style={{ color: "inherit" }}>
          Answer a couple of questions and we'll pick a template and style for you.
        </div>
      </Card>
      <TemplateGallery onSiteCreated={(siteId) => onSiteSelected(siteId, { firstRun: true })} />
      <form onSubmit={createSite} style={{ display: "grid", gap: "0.75rem" }}>
        <h2 className="pf-section-title">Or start blank</h2>
        <TextField label="Slug" value={slug} onChange={setSlug} />
        <TextField label="Name" value={name} onChange={setName} />
        <FilledButton type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create site"}
        </FilledButton>
        {error ? <p className="pf-error-text">{error}</p> : null}
      </form>
      </div>
    </>
  );
}
