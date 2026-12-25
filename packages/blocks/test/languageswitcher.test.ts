import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  LanguageSwitcher,
  languageSwitcherDefaultProps,
  LanguageSwitcherPropsSchema,
} from "../src/languageswitcher/index.js";

const alternates = [
  { locale: "en", href: "/about/", current: true },
  { locale: "fr", href: "/fr/about/", current: false },
];

describe("LanguageSwitcher block (PRE-74)", () => {
  it("server-renders each language under its own name and marks the current one", () => {
    const html = renderToStaticMarkup(createElement(LanguageSwitcher, { ...languageSwitcherDefaultProps, alternates }));
    expect(html).toContain('href="/fr/about/"');
    expect(html).toContain('lang="fr"');
    expect(html).toMatch(/aria-current="true"[^>]*>|>[^<]*English/);
    expect(html).toContain("aria-label=\"Language\"");
  });

  it("renders nothing visible when a page has no translations", () => {
    const html = renderToStaticMarkup(
      createElement(LanguageSwitcher, { ...languageSwitcherDefaultProps, alternates: [alternates[0]!] }),
    );
    expect(html).not.toContain("<a ");
  });

  it("shows a preview in the editor, where no alternates are supplied", () => {
    const html = renderToStaticMarkup(createElement(LanguageSwitcher, languageSwitcherDefaultProps));
    expect(html).toContain('lang="fr"');
  });

  it("uses theme tokens only (invariant 2) and rejects unknown props", () => {
    const html = renderToStaticMarkup(createElement(LanguageSwitcher, { ...languageSwitcherDefaultProps, alternates }));
    expect(html).toMatch(/var\(--pf-color-/);
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(LanguageSwitcherPropsSchema.safeParse({ align: "end", color: "#fff" }).success).toBe(false);
  });
});
