import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const backMock = vi.fn();
let routeParams: Record<string, string> = {};
let lastInput: { onSubmitEditing?: () => void } | null = null;
let fontScale = 1;
const backListeners: Array<() => boolean> = [];
const pressables: Array<{
  label: string;
  role?: string | undefined;
  onPress?: () => void;
  style?: unknown;
}> = [];
const scrollViewProps: Array<{
  keyboardShouldPersistTaps?: string;
  keyboardDismissMode?: string;
}> = [];
const textProps: Array<{
  role?: string | undefined;
  maxFontSizeMultiplier?: number | undefined;
  text: string;
}> = [];

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useLocalSearchParams: () => routeParams,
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

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: {
    addEventListener: (_event: string, cb: () => boolean) => {
      backListeners.push(cb);
      return { remove: () => {} };
    },
  },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  PixelRatio: { getFontScale: () => fontScale },
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ScrollView: (p: {
    children?: ReactNode;
    keyboardShouldPersistTaps?: string;
    keyboardDismissMode?: string;
  }) => {
    scrollViewProps.push(p);
    return createElement("div", null, p.children);
  },
  Text: (p: {
    children?: ReactNode;
    accessibilityLanguage?: string;
    accessibilityRole?: string;
    maxFontSizeMultiplier?: number;
  }) => {
    textProps.push({
      role: p.accessibilityRole,
      maxFontSizeMultiplier: p.maxFontSizeMultiplier,
      text: textOf(p.children),
    });
    return createElement("span", { lang: p.accessibilityLanguage }, p.children);
  },
  TextInput: (p: { value?: string; placeholder?: string; onSubmitEditing?: () => void }) => {
    lastInput = p;
    return createElement("input", { value: p.value, placeholder: p.placeholder, readOnly: true });
  },
  Pressable: (p: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    onPress?: () => void;
    style?: unknown;
  }) => {
    pressables.push({
      label: p.accessibilityLabel ?? textOf(p.children),
      role: p.accessibilityRole,
      ...(p.onPress ? { onPress: p.onPress } : {}),
      ...(p.style ? { style: p.style } : {}),
    });
    return createElement("button", { "aria-label": p.accessibilityLabel }, p.children);
  },
  SectionList: <T, S extends { title: string; data: T[] }>(p: {
    sections: S[];
    renderSectionHeader: (i: { section: S }) => ReactNode;
    renderItem: (i: { item: T; index: number; section: S }) => ReactNode;
  }) =>
    createElement(
      "div",
      null,
      p.sections.map((section) =>
        createElement(
          "section",
          { key: section.title },
          p.renderSectionHeader({ section }),
          section.data.map((item, index) =>
            createElement("div", { key: index }, p.renderItem({ item, index, section })),
          ),
        ),
      ),
    ),
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T) => s },
  useColorScheme: () => "light",
}));

let stripAlsoHeard = false;
vi.mock("../src/snapshot/loader.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/snapshot/loader.js")>();
  return {
    ...actual,
    loadBundledSnapshot: () => {
      const snapshot = actual.loadBundledSnapshot();
      if (!stripAlsoHeard) return snapshot;
      return {
        ...snapshot,
        entries: snapshot.entries.map((e) => ({
          ...e,
          published_revision: {
            ...e.published_revision,
            payload: {
              ...e.published_revision.payload,
              senses: e.published_revision.payload.senses.map((sense) => ({
                ...sense,
                also_heard: [],
              })),
            },
          },
        })),
      };
    },
  };
});

import AllWordsScreen from "../src/app/all-words.js";
import WordPlaceholderScreen from "../src/app/word/[id].js";
import { SearchScreen } from "../src/components/SearchScreen.js";
import {
  getReverseMatchInfo,
  getReverseSubtitle,
  pickWordOfTheDay,
} from "../src/search/searchModel.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";

const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement(SnapshotProvider, null, node));

describe("Search & browse screens (PR 13)", () => {
  beforeEach(() => {
    pushMock.mockReset();
    backMock.mockReset();
    routeParams = {};
    stripAlsoHeard = false;
    fontScale = 1;
    backListeners.length = 0;
    lastInput = null;
    pressables.length = 0;
    scrollViewProps.length = 0;
    textProps.length = 0;
  });

  it("lets a result tap open the word while the soft keyboard is up", () => {
    // React Native's default keyboardShouldPersistTaps="never" swallows the first
    // tap on a result to dismiss the keyboard, so the word never opens.
    render(createElement(SearchScreen, { initialQuery: "water" }));
    expect(scrollViewProps.length).toBeGreaterThan(0);
    for (const p of scrollViewProps) expect(p.keyboardShouldPersistTaps).toBe("handled");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders M4 idle state with Word of the day and All words A-Z, without Administrative terms", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 10, 12));
    const html = render(createElement(SearchScreen));
    expect(html).toContain("Mool");
    expect(html).toContain("Word of the day");
    expect(html).toContain("require");
    expect(html).toContain("आवश्यकता होना");
    expect(html).toContain("All words, A–Z");
    expect(html).not.toContain("Administrative terms");
  });

  it("renders M4 typing state for English query and opens top match on Return", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "hosp" }));
    expect(html).toContain("hospital");
    expect(html).toContain("चिकित्सालय");
    expect(html).toContain("Return opens ");
    lastInput?.onSubmitEditing?.();
    expect(pushMock).toHaveBeenCalledWith({
      pathname: "/word/[id]",
      params: { id: "41B2F6F99027CAF7D7159D25C5" },
    });
  });

  it("renders M4 reverse Hindi search state for Devanagari queries", () => {
    const hospitalHtml = render(createElement(SearchScreen, { initialQuery: "अस्पताल" }));
    expect(hospitalHtml).toContain("Matches for अस्पताल");
    expect(hospitalHtml).toContain("hospital");
    expect(hospitalHtml).toContain("चिकित्सालय");
    const waterHtml = render(createElement(SearchScreen, { initialQuery: "जल" }));
    expect(waterHtml).toContain("Matches for जल");
    expect(waterHtml).toContain("water");
  });

  it("renders M11 no-result copy and navigates to all-words on Browse all words", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "xylophone" }));
    expect(html).toContain("No entry for “xylophone”");
    expect(html).toContain("Mool covers about 3,000 of the most common English words.");
    pressables.find((p) => p.label.includes("Browse all words"))?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith("/all-words");
  });

  it("renders All words, A-Z sorted alphabetically with section index", () => {
    const html = render(createElement(AllWordsScreen));
    expect(html).toContain("All words, A–Z");
    expect(html).toContain("Jump to H");
    expect(html).toContain("Jump to W");
    expect(html.indexOf("hospital")).toBeLessThan(html.indexOf("water"));
  });

  it("renders the minimal word placeholder route with the headword", () => {
    routeParams = { id: "41B2F6F99027CAF7D7159D25C5" };
    expect(render(createElement(WordPlaceholderScreen))).toContain("hospital");
  });

  it("shows an alternate formal Hindi word as the reverse subtitle when only it matches", () => {
    const water = loadBundledSnapshot().entries.find((e) => e.headword === "water")!;
    const [sense] = water.published_revision.payload.senses;
    const entry = {
      ...water,
      published_revision: {
        ...water.published_revision,
        payload: {
          ...water.published_revision.payload,
          senses: [
            {
              ...sense!,
              also_heard: [],
              alt_formal_hindi: [
                { devanagari: "नीर", transliteration_simple: "neer", gender: "m" as const },
              ],
            },
          ],
        },
      },
    };
    expect(getReverseSubtitle(entry, "नीर")).toBe("नीर neer");
    expect(getReverseSubtitle(entry, "neer")).toBe("नीर neer");
  });

  it("shows the dictionary's own Hindi form for spelling variants and inflected words", () => {
    const market = render(createElement(SearchScreen, { initialQuery: "बाजार" }));
    expect(market).toContain("Matches for बाजार");
    expect(market).toContain('<span lang="hi-IN">बाज़ार</span>');
    const boys = render(createElement(SearchScreen, { initialQuery: "लड़कों" }));
    expect(boys).toContain('<span lang="hi-IN">लड़का</span> ladka');
  });

  it("labels near matches as similar and shows roman Hindi beside English results", () => {
    const typing = render(createElement(SearchScreen, { initialQuery: "चिकि" }));
    expect(typing).toContain("Similar Hindi words");
    expect(typing).not.toContain("Matches for चिकि");
    const mixed = render(createElement(SearchScreen, { initialQuery: "pani" }));
    expect(mixed).toContain("Return opens ");
    expect(mixed).toContain('<span lang="hi-IN">पानी</span> paani');
    const romanPhrase = render(createElement(SearchScreen, { initialQuery: "hona zaroorat" }));
    expect(romanPhrase).toContain("Similar Hindi words");
    expect(romanPhrase).not.toContain("Return opens ");
    const romanExact = render(createElement(SearchScreen, { initialQuery: "aavashyakta" }));
    expect(romanExact).toContain("Matches for aavashyakta");
    expect(romanExact).not.toContain("Similar Hindi words");
  });

  it("shows the no-result state for Hindi that is not in the dictionary", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "छिपकली" }));
    expect(html).toContain("No entry for “छिपकली”");
  });

  it("opens the word on the sense the Hindi search matched", () => {
    render(createElement(SearchScreen, { initialQuery: "पानी" }));
    lastInput?.onSubmitEditing?.();
    const { params } = pushMock.mock.calls[0]![0] as { params: { id: string; sense: string } };
    expect(params.sense).toBe("s1");
    routeParams = { id: params.id, sense: "s2" };
    expect(render(createElement(WordPlaceholderScreen))).toContain("a serving or glass of");
    routeParams = { id: params.id, sense: "nope" };
    expect(render(createElement(WordPlaceholderScreen))).toContain("the clear liquid that falls");
  });

  it("rotates the Word of the day by local date across active entries", () => {
    const entries = loadBundledSnapshot().entries;
    const hospital = entries.find((e) => e.headword === "hospital")!;
    const water = entries.find((e) => e.headword === "water")!;
    expect(pickWordOfTheDay(entries, new Date(2026, 11, 10, 9))?.headword).toBe("require");
    expect(pickWordOfTheDay(entries, new Date(2026, 11, 10, 23))?.headword).toBe("require");
    expect(pickWordOfTheDay(entries, new Date(2026, 11, 11, 9))?.headword).toBe("magazine");
    const archivedWater = { ...water, is_archived: true };
    expect(pickWordOfTheDay([archivedWater, hospital], new Date(2026, 11, 10))?.headword).toBe(
      "hospital",
    );
    expect(pickWordOfTheDay([archivedWater], new Date(2026, 11, 10))).toBeUndefined();
  });

  it("resolves the word route by entry_id only", () => {
    routeParams = { id: "hospital" };
    expect(render(createElement(WordPlaceholderScreen))).toContain("Word not found");
  });

  it("shows the everyday Hindi word under the Word of the day transliteration", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 10, 12));
    const html = render(createElement(SearchScreen));
    expect(html).toContain("aavashyakta hona");
    expect(html).toContain('The formal word for everyday <span lang="hi-IN">ज़रूरत होना</span>.');
  });

  it("omits the everyday line on the Word of the day card when the entry has no also_heard word", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 10, 12));
    stripAlsoHeard = true;
    const html = render(createElement(SearchScreen));
    expect(html).toContain("आवश्यकता होना");
    expect(html).not.toContain("The formal word for everyday");
    expect(html).not.toContain("ज़रूरत होना");
  });

  it("shows the Roman-Hindi and Devanagari search hint on the idle SearchScreen", () => {
    const html = render(createElement(SearchScreen));
    expect(html).toContain("Type English, Hindi in देवनागरी, or Hindi in roman letters.");
  });

  it("labels fuzzy English hits as Closest match and omits the label on exact/prefix hits", () => {
    const fuzzyHtml = render(createElement(SearchScreen, { initialQuery: "hospitl" }));
    expect(fuzzyHtml).toContain("hospital");
    expect(fuzzyHtml).toContain("Closest match");

    const exactHtml = render(createElement(SearchScreen, { initialQuery: "hospital" }));
    expect(exactHtml).toContain("hospital");
    expect(exactHtml).not.toContain("Closest match");
  });

  it("uses at least 44x44 touch targets on SearchScreen and AllWordsScreen icon buttons", () => {
    const has44 = (style: unknown) => {
      const list = (Array.isArray(style) ? style : [style]).filter(Boolean) as Array<{
        minWidth?: number;
        minHeight?: number;
      }>;
      return list.some((st) => (st.minWidth ?? 0) >= 44 && (st.minHeight ?? 0) >= 44);
    };
    render(createElement(SearchScreen, { initialQuery: "water" }));
    expect(has44(pressables.find((p) => p.label === "Back")?.style)).toBe(true);
    expect(has44(pressables.find((p) => p.label === "Clear search")?.style)).toBe(true);

    pressables.length = 0;
    render(createElement(AllWordsScreen));
    expect(has44(pressables.find((p) => p.label === "Back")?.style)).toBe(true);
    expect(has44(pressables.find((p) => p.label === "Jump to H")?.style)).toBe(true);
  });

  it("resolves reverse match register and matched-sense formal Hindi via getReverseMatchInfo", () => {
    const entries = loadBundledSnapshot().entries;
    const market = entries.find((e) => e.headword === "market")!;
    const place = entries.find((e) => e.headword === "place")!;
    const hospital = entries.find((e) => e.headword === "hospital")!;

    expect(
      getReverseMatchInfo(market, {
        kind: "spelling",
        devanagari: "बाज़ार",
        roman: "bazaar",
        senseId: "s1",
      }),
    ).toEqual({
      formalDevanagari: "बाज़ार",
      registerLabel: "Formal",
      matchedDevanagari: "",
      matchedSuffix: "",
    });

    expect(
      getReverseMatchInfo(place, {
        kind: "exact",
        devanagari: "बाज़ार",
        roman: "bazaar",
        senseId: "s2",
      }),
    ).toEqual({
      formalDevanagari: "चौक",
      registerLabel: "Other formal",
      matchedDevanagari: "बाज़ार",
      matchedSuffix: " bazaar",
    });

    expect(
      getReverseMatchInfo(hospital, {
        kind: "exact",
        devanagari: "अस्पताल",
        roman: "aspatal",
        senseId: "s1",
      }),
    ).toEqual({
      formalDevanagari: "चिकित्सालय",
      registerLabel: "Everyday",
      matchedDevanagari: "अस्पताल",
      matchedSuffix: " aspatal",
    });

    const reversePlaceHtml = render(createElement(SearchScreen, { initialQuery: "बाज़ार" }));
    expect(reversePlaceHtml).toContain("Matches for बाज़ार · ");
    expect(reversePlaceHtml).toContain("Other formal");
    expect(reversePlaceHtml).toContain("चौक");
    expect(reversePlaceHtml).not.toContain(
      "Type English, Hindi in देवनागरी, or Hindi in roman letters.",
    );
  });

  it("adds header/button roles, composed row labels, dismisses keyboard on drag, and handles Android Back", () => {
    render(createElement(SearchScreen));
    const headers = textProps.filter((t) => t.role === "header").map((t) => t.text);
    expect(headers).toContain("Word of the day");
    expect(headers).toContain("Browse");
    expect(textProps.find((t) => t.text === "मू")?.maxFontSizeMultiplier).toBe(1.25);
    expect(pressables.find((p) => p.label.includes("All words, A–Z"))?.role).toBe("button");
    expect(pressables.find((p) => p.label.includes("Recent words"))?.role).toBe("button");

    pressables.length = 0;
    scrollViewProps.length = 0;
    render(createElement(SearchScreen, { initialQuery: "बाज़ार" }));
    expect(scrollViewProps[0]?.keyboardDismissMode).toBe("on-drag");
    const marketRow = pressables.find((p) => p.label.startsWith("market, "));
    expect(marketRow?.role).toBe("button");
    expect(marketRow?.label).toBe("market, Formal, बाज़ार");
    expect(backListeners.length).toBeGreaterThan(1);
    expect(backListeners[0]?.()).toBe(false);
    expect(backListeners[backListeners.length - 1]?.()).toBe(true);
  });

  it("stacks WotD actions deterministically at >=1.4x combined font scale", () => {
    fontScale = 2;
    const html = render(createElement(SearchScreen));
    expect(html).toContain("Open entry");
  });
});
