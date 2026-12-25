/**
 * ADR-0020 stage A: a page's locale is the first segment of its slug
 * (`fr/about` is the French `about`; `fr` alone is the French home). Any
 * other slug is the default locale. No schema: the convention is the model.
 */
export const DEFAULT_LOCALE = "en";

/** BCP-47 primary subtags a slug prefix may name. Kept short and unambiguous; extend deliberately. */
export const LOCALE_CODES = [
  "ar", "de", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pl", "pt", "ru", "sv", "th", "tr", "vi", "zh",
] as const;

export type LocaleCode = (typeof LOCALE_CODES)[number];

/** Splits a page slug into its locale and the locale-free path (`home` for a locale's root). */
export function splitLocaleSlug(slug: string): { locale: string; rest: string } {
  const i = slug.indexOf("/");
  const head = i < 0 ? slug : slug.slice(0, i);
  if ((LOCALE_CODES as readonly string[]).includes(head)) {
    return { locale: head, rest: i < 0 ? "home" : slug.slice(i + 1) };
  }
  return { locale: DEFAULT_LOCALE, rest: slug };
}

/** The slug of `slug`'s translation into `locale` (the default locale has no prefix). */
export function translationSlug(slug: string, locale: string): string {
  const { rest } = splitLocaleSlug(slug);
  if (locale === DEFAULT_LOCALE) return rest;
  return rest === "home" ? locale : `${locale}/${rest}`;
}
