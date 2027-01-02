import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let fontScale = 1;

const textCalls: Array<{
  text: string;
  maxFontSizeMultiplier?: number | undefined;
  lang?: string | undefined;
  style?: unknown;
}> = [];
const viewCalls: Array<{
  style: unknown;
  text: string;
  directLabels: string[];
}> = [];

function directLabelsOf(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(directLabelsOf);
  if (node && typeof node === "object" && "props" in node) {
    const label = (node as { props?: { accessibilityLabel?: unknown } }).props?.accessibilityLabel;
    return typeof label === "string" ? [label] : [];
  }
  return [];
}

function hasStyleProp(styles: unknown[], key: string, value: unknown): boolean {
  const matches = (item: unknown): boolean => {
    if (!item || typeof item !== "object") return false;
    if (Array.isArray(item)) return item.some(matches);
    return key in item && (item as Record<string, unknown>)[key] === value;
  };
  return styles.some(matches);
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  useFocusEffect: (effect: () => unknown) => effect(),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("expo-speech", () => ({
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
  getAvailableVoicesAsync: async () => [],
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
    announceForAccessibility: vi.fn(),
  },
  Alert: { alert: vi.fn() },
  Animated: {
    Value: class {
      constructor(public value: number) {}
      setValue(v: number) {
        this.value = v;
      }
    },
    View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
    timing: () => ({
      start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }),
    }),
    spring: () => ({ start: () => {} }),
  },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  KeyboardAvoidingView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Linking: { openSettings: async () => {}, sendIntent: async () => {} },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  PixelRatio: { getFontScale: () => fontScale },
  Platform: {
    OS: "android",
    select: (m: { android?: unknown; default?: unknown }) => m.android ?? m.default,
  },
  Pressable: (p: {
    children?: ReactNode;
    style?: unknown;
    accessibilityLabel?: string;
    accessibilityState?: { selected?: boolean };
  }) => {
    viewCalls.push({
      style: p.style,
      text: textOf(p.children),
      directLabels: directLabelsOf(p.children),
    });
    return createElement(
      "button",
      {
        type: "button",
        "aria-label": p.accessibilityLabel,
        "aria-selected": p.accessibilityState?.selected,
      },
      p.children,
    );
  },
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  SectionList: (p: {
    sections: Array<{ title: string; data: unknown[] }>;
    renderSectionHeader?: (info: { section: { title: string; data: unknown[] } }) => ReactNode;
    renderItem?: (info: { item: unknown }) => ReactNode;
  }) =>
    createElement(
      "div",
      null,
      p.sections.map((section, si) =>
        createElement(
          "div",
          { key: si },
          p.renderSectionHeader?.({ section }),
          section.data.map((item, ii) =>
            createElement("div", { key: ii }, p.renderItem?.({ item })),
          ),
        ),
      ),
    ),
  Share: { share: async () => ({ action: "sharedAction" }) },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(s: T): T => s,
    flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s),
  },
  Switch: (p: { value?: boolean; accessibilityLabel?: string }) =>
    createElement("input", { type: "checkbox", checked: Boolean(p.value), readOnly: true }),
  Text: (p: {
    children?: ReactNode;
    maxFontSizeMultiplier?: number;
    accessibilityLanguage?: string;
    style?: unknown;
  }) => {
    textCalls.push({
      text: textOf(p.children),
      maxFontSizeMultiplier: p.maxFontSizeMultiplier,
      lang: p.accessibilityLanguage,
      style: p.style,
    });
    return createElement("span", { lang: p.accessibilityLanguage }, p.children);
  },
  TextInput: (p: { value?: string; placeholder?: string }) =>
    createElement("input", { value: p.value, placeholder: p.placeholder, readOnly: true }),
  View: (p: { children?: ReactNode; style?: unknown }) => {
    viewCalls.push({
      style: p.style,
      text: textOf(p.children),
      directLabels: directLabelsOf(p.children),
    });
    return createElement("div", null, p.children);
  },
}));

import { createSearchIndex } from "@mool/search-core";
import AllWordsScreen from "../src/app/all-words";
import { RecentScreen, SavedScreen } from "../src/components/SavedRecentScreen";
import { SearchScreen } from "../src/components/SearchScreen";
import { SettingsScreen } from "../src/components/SettingsScreen";
import { WordScreen } from "../src/components/WordScreen";
import { MemoryStorage, createLocalStore } from "../src/store/localStore";
import { MAX_FONT_SCALE, getTheme } from "../src/theme/tokens";

const makeEntry = (id: string, headword: string, hindi: string, roman: string) => ({
  entry_id: id,
  headword,
  is_archived: false,
  published_revision: {
    revision_id: `${id}_r1`,
    version: 1,
    created_at: "2026-01-01T00:00:00Z",
    author_handle: "ed",
    reviewer_handle: "rev",
    provenance: [{ source_type: "cstt" as const, source_ref: "CSTT" }],
    payload: {
      senses: [
        {
          sense_id: `${id}_s1`,
          sense_order: 1,
          pos: "noun" as const,
          english_gloss: `gloss for ${headword}`,
          formal_hindi: {
            devanagari: hindi,
            transliteration_simple: roman,
          },
          alt_formal_hindi: [],
          also_heard: [{ devanagari: "अस्पताल", roman: "aspataal", kind: "everyday" as const }],
          example: {
            hindi_devanagari: `${hindi} उदाहरण।`,
            hindi_transliteration_simple: `${roman} udaaharan.`,
            english: `Example for ${headword}.`,
          },
        },
        {
          sense_id: `${id}_s2`,
          sense_order: 2,
          pos: "verb" as const,
          english_gloss: `second sense for ${headword}`,
          formal_hindi: {
            devanagari: hindi,
            transliteration_simple: roman,
          },
          alt_formal_hindi: [],
          also_heard: [],
          example: {
            hindi_devanagari: `${hindi} दूसरा।`,
            hindi_transliteration_simple: `${roman} doosra.`,
            english: `Second example for ${headword}.`,
          },
        },
      ],
    },
  },
});

const ENTRIES = [
  makeEntry("e1", "hospital", "चिकित्सालय", "chikitsaalay"),
  makeEntry("e2", "water", "जल", "jal"),
];
const INDEX = createSearchIndex(ENTRIES as never);

vi.mock("../src/snapshot/SnapshotContext", () => ({
  useSnapshot: () => ({ entries: ENTRIES, index: INDEX }),
}));

let mockHindiScale = 1;
vi.mock("../src/theme/PreferencesContext", () => ({
  usePreferences: () => ({
    theme: getTheme("light"),
    themePreference: "light",
    setThemePreference: vi.fn(),
    showTransliteration: true,
    setShowTransliteration: vi.fn(),
    useVoiceClips: true,
    setUseVoiceClips: vi.fn(),
    hindiTextSize: mockHindiScale === 1.4 ? "extra_large" : "normal",
    setHindiTextSize: vi.fn(),
    hindiScale: mockHindiScale,
    fontScale: 1,
    isLoaded: true,
  }),
}));

describe("Lane 6 Accessibility QA (G18 / F03 / F11 / F15)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 2, 12, 0, 0));
    fontScale = 1;
    mockHindiScale = 1;
    textCalls.length = 0;
    viewCalls.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies maxFontSizeMultiplier ONLY to मू logo tile and A–Z index letters (G18/F03)", () => {
    const store = createLocalStore(new MemoryStorage());
    renderToStaticMarkup(createElement(SearchScreen, { store }));
    const cappedOnSearch = textCalls.filter((t) => t.maxFontSizeMultiplier !== undefined);
    expect(cappedOnSearch.length).toBe(1);
    expect(cappedOnSearch[0]).toMatchObject({
      text: "मू",
      maxFontSizeMultiplier: MAX_FONT_SCALE.fixedChrome,
    });
    expect(textCalls.some((t) => t.lang === "hi-IN" && t.maxFontSizeMultiplier !== undefined)).toBe(
      false,
    );

    textCalls.length = 0;
    renderToStaticMarkup(createElement(AllWordsScreen));
    const cappedOnAllWords = textCalls.filter((t) => t.maxFontSizeMultiplier !== undefined);
    expect(cappedOnAllWords.length).toBeGreaterThan(0);
    expect(cappedOnAllWords.every((t) => /^[A-Z]$/.test(t.text))).toBe(true);
    expect(
      cappedOnAllWords.every((t) => t.maxFontSizeMultiplier === MAX_FONT_SCALE.fixedChrome),
    ).toBe(true);
    expect(textCalls.some((t) => t.lang === "hi-IN" && t.maxFontSizeMultiplier !== undefined)).toBe(
      false,
    );

    textCalls.length = 0;
    renderToStaticMarkup(createElement(WordScreen, { entryId: "e1", store }));
    expect(textCalls.some((t) => t.maxFontSizeMultiplier !== undefined)).toBe(false);

    textCalls.length = 0;
    renderToStaticMarkup(createElement(SavedScreen, { store }));
    renderToStaticMarkup(createElement(RecentScreen, { store }));
    renderToStaticMarkup(createElement(SettingsScreen, { store }));
    expect(textCalls.some((t) => t.maxFontSizeMultiplier !== undefined)).toBe(false);
  });

  it("stacks WordScreen and SearchScreen actions when fontScale * hindiScale >= 1.4 and wraps headers", () => {
    const store = createLocalStore(new MemoryStorage());

    fontScale = 1;
    mockHindiScale = 1;
    viewCalls.length = 0;
    renderToStaticMarkup(createElement(SearchScreen, { store }));
    const appbarView = viewCalls.find((v) => v.text === "मूMoolEnglish ↔ Hindi");
    expect(appbarView).toBeDefined();
    expect(hasStyleProp([appbarView?.style], "flexWrap", "wrap")).toBe(true);
    expect(
      hasStyleProp(
        viewCalls.map((v) => v.style),
        "flexDirection",
        "column",
      ),
    ).toBe(false);

    viewCalls.length = 0;
    renderToStaticMarkup(createElement(WordScreen, { entryId: "e2", store }));
    const topbarView = viewCalls.find(
      (v) =>
        v.directLabels.includes("Back") && v.text.includes("Share") && v.text.includes("Save"),
    );
    expect(topbarView).toBeDefined();
    expect(hasStyleProp([topbarView?.style], "flexWrap", "wrap")).toBe(true);
    expect(
      hasStyleProp(
        viewCalls.map((v) => v.style),
        "flexDirection",
        "column",
      ),
    ).toBe(false);

    const normalSettingsHtml = renderToStaticMarkup(createElement(SettingsScreen, { store }));
    expect(normalSettingsHtml).toContain('aria-label="Extra Large" aria-selected="false"');

    fontScale = 1.0;
    mockHindiScale = 1.4;
    viewCalls.length = 0;
    renderToStaticMarkup(createElement(WordScreen, { entryId: "e2", store }));
    expect(
      hasStyleProp(
        viewCalls.map((v) => v.style),
        "flexDirection",
        "column",
      ),
    ).toBe(true);

    fontScale = 2.0;
    mockHindiScale = 1.4;
    viewCalls.length = 0;
    const searchHtml = renderToStaticMarkup(createElement(SearchScreen, { store }));
    expect(searchHtml).toContain("Open entry");
    expect(searchHtml).toContain("चिकित्सालय");
    expect(
      hasStyleProp(
        viewCalls.map((v) => v.style),
        "flexDirection",
        "column",
      ),
    ).toBe(true);

    viewCalls.length = 0;
    const wordHtml = renderToStaticMarkup(createElement(WordScreen, { entryId: "e2", store }));
    expect(wordHtml).toContain("water");
    expect(wordHtml).toContain("FORMAL HINDI · CSTT STANDARD");
    expect(wordHtml).toContain("जल");
    expect(
      hasStyleProp(
        viewCalls.map((v) => v.style),
        "flexDirection",
        "column",
      ),
    ).toBe(true);

    const settingsHtml = renderToStaticMarkup(createElement(SettingsScreen, { store }));
    expect(settingsHtml).toContain("Settings");
    expect(settingsHtml).toContain('aria-label="Extra Large" aria-selected="true"');

    textCalls.length = 0;
    const allWordsHtml = renderToStaticMarkup(createElement(AllWordsScreen));
    expect(allWordsHtml).toContain("All words, A–Z");
    const headwordCall = textCalls.find((t) => t.text === "hospital");
    expect(hasStyleProp([headwordCall?.style], "minWidth", 0)).toBe(true);
    const hindiCall = textCalls.find((t) => t.lang === "hi-IN" && t.text === "चिकित्सालय");
    expect(hasStyleProp([hindiCall?.style], "flexShrink", 1)).toBe(true);
    expect(hasStyleProp([hindiCall?.style], "maxWidth", "48%")).toBe(true);
  });
});
