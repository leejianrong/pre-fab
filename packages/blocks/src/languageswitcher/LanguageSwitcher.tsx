import type { CSSProperties } from "react";
import { cssVar } from "../theme-css.js";
import { ResponsiveStyle, type BlockRenderProps } from "../responsive.js";
import type { LanguageSwitcherProps } from "./schema.js";

export interface LanguageAlternate {
  locale: string;
  href: string;
  current: boolean;
}

/** Shown in the editor canvas, where publish hasn't supplied the real list. */
const PREVIEW: LanguageAlternate[] = [
  { locale: "en", href: "#", current: true },
  { locale: "fr", href: "#", current: false },
];

/** A language's own name ("français"); falls back to the code if the runtime lacks the locale. */
export function languageName(locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale;
  } catch {
    return locale;
  }
}

const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end" } as const;

export function LanguageSwitcher(props: LanguageSwitcherProps & BlockRenderProps & { alternates?: LanguageAlternate[] }) {
  const { align, blockId, responsive, alternates } = props;
  const items = alternates && alternates.length > 0 ? alternates : alternates ? [] : PREVIEW;

  const navStyle: CSSProperties = {
    display: "flex",
    justifyContent: JUSTIFY[align],
    padding: `${cssVar("spacing", "xs")} ${cssVar("spacing", "element")}`,
    color: cssVar("color", "foreground"),
    fontSize: cssVar("fontSize", "sm"),
  };
  const listStyle: CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    gap: cssVar("spacing", "sm"),
    margin: 0,
    padding: 0,
    listStyle: "none",
  };

  return (
    <nav
      className="pf-block pf-languageswitcher"
      aria-label="Language"
      style={navStyle}
      data-pf-block-type="languageswitcher"
      data-pf-block-id={blockId}
    >
      <ResponsiveStyle blockId={blockId ?? ""} responsive={responsive ?? {}} />
      {items.length > 1 ? (
        <ul style={listStyle}>
          {items.map((item) => (
            <li key={item.locale}>
              <a
                href={item.href}
                lang={item.locale}
                hrefLang={item.locale}
                aria-current={item.current ? "true" : undefined}
                style={{
                  color: cssVar("color", item.current ? "primary" : "foreground"),
                  fontWeight: item.current ? 700 : 400,
                  textDecoration: item.current ? "none" : "underline",
                }}
              >
                {languageName(item.locale)}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </nav>
  );
}
