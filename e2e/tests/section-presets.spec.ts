import { expect, test } from "@playwright/test";
import { authenticatedContext, loginInBrowser, openSiteByName } from "./helpers.js";

/**
 * PRE-81: a ready-made section is one click in the editor, lands as ordinary
 * ULID-addressed blocks, and survives save/reload like anything dragged in.
 */
test("inserting a ready-made section adds its blocks, with fresh ULIDs, in order", async ({ page }) => {
  const { ctx, site } = await authenticatedContext("section-presets");
  const before = await ctx.api.getPage(site.site.id, site.page.id);
  const beforeCount = before.blocks.filter((b) => b.parent === null).length;

  await loginInBrowser(page);
  await openSiteByName(page, site.site.name);

  const picker = page.getByRole("region", { name: /ready-made sections/i });
  await expect(picker).toBeVisible({ timeout: 15_000 });
  await picker.getByRole("button", { name: /three features/i }).click();

  await page.getByRole("button", { name: /^save$/i }).click();
  await expect(page.getByText(/^saved$/i)).toBeVisible({ timeout: 10_000 });

  const saved = await ctx.api.getPage(site.site.id, site.page.id);
  const topLevel = saved.blocks.filter((b) => b.parent === null).sort((a, b) => a.order - b.order);
  expect(topLevel).toHaveLength(beforeCount + 3);

  // The section's three blocks arrive together and in order.
  expect(topLevel.slice(-3).map((b) => b.type)).toEqual(["heading", "richtext", "cardgrid"]);

  // Every block id is a real ULID and unique — nothing positional, nothing Puck-minted.
  const ids = saved.blocks.map((b) => b.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

  // And it survives a full reload.
  await page.reload();
  await openSiteByName(page, site.site.name);
  const reloaded = await ctx.api.getPage(site.site.id, site.page.id);
  expect(reloaded.blocks.filter((b) => b.parent === null)).toHaveLength(beforeCount + 3);
});
