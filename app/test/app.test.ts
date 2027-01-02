import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import fixture from "../assets/snapshot/fixture.json" with { type: "json" };
import { SnapshotProvider, useSnapshot } from "../src/snapshot/SnapshotContext.js";
import { loadBundledSnapshot, parseSnapshotJsonl } from "../src/snapshot/loader.js";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";
import {
  DARK_COLORS,
  DEVANAGARI_LINE_HEIGHT_RATIO,
  LIGHT_COLORS,
  devanagariLineHeight,
  getTheme,
  resolveThemeMode,
  type ThemeColors,
} from "../src/theme/tokens.js";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  },
}));

const REQUIRED_TOKENS: readonly (keyof ThemeColors)[] = [
  "bg",
  "surface",
  "surface2",
  "text",
  "text2",
  "text3",
  "border",
  "fieldBorder",
  "hairline",
  "primary",
  "onPrimary",
  "primarySoft",
  "hindi",
  "hindiSoft",
  "warn",
  "warnSoft",
  "ok",
  "okSoft",
  "danger",
];

describe("theme tokens (section 8.1)", () => {
  it("exposes every section 8.1 token in both light and dark modes", () => {
    const light = getTheme("light");
    const dark = getTheme("dark");
    for (const token of REQUIRED_TOKENS) {
      expect(light.colors[token]).toMatch(/^#[0-9a-f]{6}$/i);
      expect(dark.colors[token]).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(LIGHT_COLORS.fieldBorder).toBe("#8a8178");
    expect(DARK_COLORS.fieldBorder).toBe("#7d736a");
    expect(LIGHT_COLORS.danger).toBe("#b42318");
    expect(DARK_COLORS.danger).toBe("#ff8a80");
  });

  it("computes Devanagari line-height at 1.55 and resolves theme preference", () => {
    expect(DEVANAGARI_LINE_HEIGHT_RATIO).toBe(1.55);
    expect(devanagariLineHeight(28)).toBe(43.4);
    expect(resolveThemeMode("system", "dark")).toBe("dark");
    expect(resolveThemeMode("system", null)).toBe("light");
    expect(resolveThemeMode("light", "dark")).toBe("light");
    expect(resolveThemeMode("dark", "light")).toBe("dark");
  });
});

describe("snapshot loader", () => {
  it("hydrates the bundled fixture and returns expected headwords for English and Hindi queries offline", () => {
    const { version, entries, index } = loadBundledSnapshot();
    expect(version).toBe(fixture.version);
    expect(entries.length).toBeGreaterThanOrEqual(2);
    expect(index.size).toBe(entries.length);

    const enHits = index.search("hospital");
    expect(enHits[0]?.entry.headword).toBe("hospital");
    expect(enHits[0]?.entry.published_revision.payload.senses[0]?.formal_hindi.devanagari).toBe(
      "चिकित्सालय",
    );

    const hiHits = index.search("चिकित्सालय");
    expect(hiHits[0]?.entry.headword).toBe("hospital");

    const waterHits = index.search("जल");
    expect(waterHits[0]?.entry.headword).toBe("water");
  });

  it("rejects malformed snapshot entries", () => {
    expect(() => parseSnapshotJsonl('{"invalid":true}\n')).toThrow(/Invalid snapshot entry/);
  });
});

describe("SnapshotProvider", () => {
  function Probe() {
    const { index } = useSnapshot();
    const top = index.search("hospital")[0]?.entry;
    return createElement(
      "p",
      null,
      `${index.size}|${top?.headword}|${top?.published_revision.payload.senses[0]?.formal_hindi.devanagari}`,
    );
  }

  it("hydrates the bundled fixture for screens rendered inside it", () => {
    const html = renderToStaticMarkup(createElement(SnapshotProvider, null, createElement(Probe)));
    expect(html).toBe("<p>2913|hospital|चिकित्सालय</p>");
  });

  it("refuses to serve a snapshot outside the provider", () => {
    expect(() => renderToStaticMarkup(createElement(Probe))).toThrow(/inside SnapshotProvider/);
  });
});

describe("localStore", () => {
  it("round-trips saved words, recents, and theme preference", async () => {
    const store = createLocalStore(new MemoryStorage());

    expect(await store.getSavedIds()).toEqual([]);
    await store.saveWord("e1");
    await store.saveWord("e2");
    await store.saveWord("e1");
    expect(await store.getSavedIds()).toEqual(["e1", "e2"]);
    expect(await store.isSaved("e1")).toBe(true);

    await store.removeSavedWord("e1");
    expect(await store.getSavedIds()).toEqual(["e2"]);
    expect(await store.isSaved("e1")).toBe(false);

    await store.addRecent("e2");
    await store.addRecent("e1");
    expect(await store.getRecents()).toEqual(["e1", "e2"]);
    await store.clearRecents();
    expect(await store.getRecents()).toEqual([]);

    expect(await store.getThemePreference()).toBe("system");
    await store.setThemePreference("dark");
    expect(await store.getThemePreference()).toBe("dark");
  });
});

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const channel = (offset: number): number => {
    const srgb = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("WCAG 2.1 contrast (F10)", () => {
  const modes = [
    ["light", LIGHT_COLORS],
    ["dark", DARK_COLORS],
  ] as const;
  const allSurfaces = ["bg", "surface", "surface2", "primarySoft", "hindiSoft"] as const;
  const tonalFills = ["surface2", "primarySoft", "hindiSoft"] as const;
  const safeForegrounds = ["text", "text2", "primary", "hindi"] as const;

  for (const [modeName, colors] of modes) {
    it(`meets WCAG AA >= 4.5:1 for primary reader pairs in ${modeName} mode`, () => {
      for (const fg of safeForegrounds) {
        for (const bg of allSurfaces) {
          expect(
            contrastRatio(colors[fg], colors[bg]),
            `${modeName} ${fg} on ${bg}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const bg of ["bg", "surface"] as const) {
        expect(
          contrastRatio(colors.text3, colors[bg]),
          `${modeName} text3 on ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(colors.danger, colors[bg]),
          `${modeName} danger on ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(colors.fieldBorder, colors[bg]),
          `${modeName} fieldBorder on ${bg}`,
        ).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio(colors.onPrimary, colors.primary)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.warn, colors.warnSoft)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.ok, colors.okSoft)).toBeGreaterThanOrEqual(4.5);
    });

    it(`documents text3 failing 4.5:1 on tonal fills in ${modeName} mode`, () => {
      for (const bg of tonalFills) {
        expect(contrastRatio(colors.text3, colors[bg]), `${modeName} text3 on ${bg}`).toBeLessThan(
          4.5,
        );
      }
    });
  }
});
