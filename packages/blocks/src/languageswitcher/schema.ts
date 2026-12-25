import { z } from "zod";
import type { BlockTypeDefinition } from "@prefab/schema";

/**
 * PRE-74 / ADR-0020 stage A. The list of languages is not a prop: publish
 * works it out from the page slugs (`fr/about` is the French `about`) and
 * hands it to the component as `alternates`, so the switcher can never go
 * stale against the pages that exist.
 */
export const LanguageSwitcherPropsSchema = z
  .object({
    align: z.enum(["start", "center", "end"]).default("end"),
  })
  .strict();

export type LanguageSwitcherProps = z.infer<typeof LanguageSwitcherPropsSchema>;

export const LANGUAGESWITCHER_BLOCK_TYPE = "languageswitcher";
export const LANGUAGESWITCHER_BLOCK_VERSION = 1;

export const languageSwitcherDefaultProps: LanguageSwitcherProps = { align: "end" };

export const languageSwitcherBlockDefinition: BlockTypeDefinition<LanguageSwitcherProps> = {
  type: LANGUAGESWITCHER_BLOCK_TYPE,
  version: LANGUAGESWITCHER_BLOCK_VERSION,
  propsSchema: LanguageSwitcherPropsSchema,
  defaultProps: languageSwitcherDefaultProps,
  migrations: {},
};
