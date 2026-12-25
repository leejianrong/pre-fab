import { describe, expect, it } from "vitest";
import { splitLocaleSlug, translationSlug } from "../src/locale.js";

describe("locale slugs (ADR-0020 stage A)", () => {
  it("reads the locale from the first segment", () => {
    expect(splitLocaleSlug("fr/about")).toEqual({ locale: "fr", rest: "about" });
    expect(splitLocaleSlug("fr")).toEqual({ locale: "fr", rest: "home" });
    expect(splitLocaleSlug("about")).toEqual({ locale: "en", rest: "about" });
    expect(splitLocaleSlug("frames/one")).toEqual({ locale: "en", rest: "frames/one" });
  });

  it("builds a translation's slug", () => {
    expect(translationSlug("about", "fr")).toBe("fr/about");
    expect(translationSlug("home", "de")).toBe("de");
    expect(translationSlug("fr/about", "de")).toBe("de/about");
    expect(translationSlug("fr/about", "en")).toBe("about");
    expect(translationSlug("fr", "en")).toBe("home");
  });
});
