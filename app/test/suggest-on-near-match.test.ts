import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSearchIndex } from "@mool/search-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackSheetProps } from "../src/components/FeedbackSheet.js";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";

const slots: unknown[] = [];
let cursor = 0;
const capturedSheetProps: FeedbackSheetProps[] = [];

function MockFeedbackSheet(props: FeedbackSheetProps) {
  capturedSheetProps.push(props);
  return createElement("div", { "data-feedback-mode": props.mode });
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    lazy: () => MockFeedbackSheet,
    Suspense: (p: { children?: ReactNode }) => p.children ?? null,
    useState: (init: unknown) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [
        slots[i],
        (n: unknown) =>
          (slots[i] = typeof n === "function" ? (n as (p: unknown) => unknown)(slots[i]) : n),
      ];
    },
    useEffect: (effect: () => unknown) => {
      effect();
    },
  };
});

const pushMock = vi.fn();
const pressables: Array<{ label: string; onPress?: (() => void) | undefined }> = [];

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn() }),
  useLocalSearchParams: () => ({}),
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
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  PixelRatio: { getFontScale: () => 1 },
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Text: (p: { children?: ReactNode; accessibilityLanguage?: string }) =>
    createElement("span", { lang: p.accessibilityLanguage }, p.children),
  TextInput: (p: { value?: string; placeholder?: string }) =>
    createElement("input", { value: p.value, placeholder: p.placeholder, readOnly: true }),
  Pressable: (p: { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void }) => {
    pressables.push({
      label: p.accessibilityLabel ?? textOf(p.children),
      ...(p.onPress ? { onPress: p.onPress } : {}),
    });
    return createElement("button", { "aria-label": p.accessibilityLabel }, p.children);
  },
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T) => s },
  useColorScheme: () => "light",
}));

vi.mock("../src/snapshot/loader.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/snapshot/loader.js")>();
  return {
    ...actual,
    loadBundledSnapshot: () => {
      const snap = actual.loadBundledSnapshot();
      const base = snap.entries.find((e) => e.headword === "water")!;
      const miniEntry = {
        ...base,
        entry_id: "01MINI00000000000000000000",
        headword: "mini",
        headword_norm: "mini",
        published_revision: {
          ...base.published_revision,
          payload: {
            ...base.published_revision.payload,
            headword: "mini",
            senses: [
              {
                ...base.published_revision.payload.senses[0]!,
                english_gloss: "very small",
                also_heard: [],
                alt_formal_hindi: [],
              },
            ],
          },
        },
      };
      const cafeEntry = {
        ...base,
        entry_id: "01CAFE00000000000000000000",
        headword: "café",
        headword_norm: "cafe",
        published_revision: {
          ...base.published_revision,
          payload: {
            ...base.published_revision.payload,
            headword: "café",
            senses: [
              {
                ...base.published_revision.payload.senses[0]!,
                english_gloss: "coffeehouse",
                also_heard: [],
                alt_formal_hindi: [],
              },
            ],
          },
        },
      };
      const entries = [...snap.entries, miniEntry, cafeEntry];
      return {
        ...snap,
        entries,
        index: createSearchIndex(entries),
      };
    },
  };
});

import { SearchScreen } from "../src/components/SearchScreen.js";
import { hasExactMatch } from "../src/search/searchModel.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";
import { PreferencesProvider } from "../src/theme/PreferencesContext.js";

function render(node: ReactNode): string {
  cursor = 0;
  pressables.length = 0;
  return renderToStaticMarkup(
    createElement(PreferencesProvider, {
      store: createLocalStore(new MemoryStorage()),
      children: createElement(SnapshotProvider, { children: node }),
    }),
  );
}

describe("SearchScreen suggest row on near matches", () => {
  beforeEach(() => {
    slots.length = 0;
    capturedSheetProps.length = 0;
    pushMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows quiet suggest row for near English match (mohini -> mini) and opens FeedbackSheet prefilled", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "  mohini  " }));
    expect(html).toContain("mini");
    expect(html).toContain("Can’t find it? ");
    expect(html).toContain("Suggest “mohini”");
    expect(html.indexOf("mini")).toBeLessThan(html.indexOf("Can’t find it?"));
    expect(capturedSheetProps).toHaveLength(0);

    const suggestBtn = pressables.find((p) => p.label === "Can’t find it? Suggest “mohini”");
    expect(suggestBtn).toBeDefined();
    suggestBtn?.onPress?.();

    render(createElement(SearchScreen, { initialQuery: "  mohini  " }));
    expect(capturedSheetProps).toHaveLength(1);
    expect(capturedSheetProps[0]).toMatchObject({
      visible: true,
      mode: "new_word",
      initialHeadword: "mohini",
    });
  });

  it("shows quiet suggest row while typing a prefix (wat -> water)", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "wat" }));
    expect(html).toContain("water");
    expect(html).toContain("Can’t find it? ");
    expect(html).toContain("Suggest “wat”");
    expect(html.indexOf("water")).toBeLessThan(html.indexOf("Can’t find it?"));
  });

  it("hides quiet suggest row for an exact diacritic-folded English headword (cafe -> café)", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "cafe" }));
    expect(html).toContain("café");
    expect(html).not.toContain("Can’t find it?");
  });

  it("hides quiet suggest row for an exact English headword regardless of case and whitespace", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "  WATER  " }));
    expect(html).toContain("water");
    expect(html).not.toContain("Can’t find it?");
  });

  it("hides quiet suggest row for an exact Hindi match in Devanagari", () => {
    const devanagariHtml = render(createElement(SearchScreen, { initialQuery: "पानी" }));
    expect(devanagariHtml).toContain("water");
    expect(devanagariHtml).not.toContain("Can’t find it?");
  });

  it("hides quiet suggest row for an exact Hindi match in roman letters", () => {
    const romanHtml = render(createElement(SearchScreen, { initialQuery: "PAANI" }));
    expect(romanHtml).toContain("water");
    expect(romanHtml).not.toContain("Can’t find it?");
  });

  it("shows quiet suggest row for merely similar Hindi words in Devanagari", () => {
    const devHtml = render(createElement(SearchScreen, { initialQuery: "चिकि" }));
    expect(devHtml).toContain("Similar Hindi words");
    expect(devHtml).toContain("Can’t find it? ");
    expect(devHtml).toContain("Suggest “चिकि”");
  });

  it("shows quiet suggest row for merely similar Hindi words in roman letters", () => {
    const romanHtml = render(createElement(SearchScreen, { initialQuery: "pani" }));
    expect(romanHtml).toContain("water");
    expect(romanHtml).toContain("Can’t find it? ");
    expect(romanHtml).toContain("Suggest “pani”");
  });

  it("keeps the no-result screen unchanged without the quiet row", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "xylophone" }));
    expect(html).toContain("No entry for “xylophone”");
    expect(html).toContain("Suggest “xylophone”");
    expect(html).not.toContain("Can’t find it?");
  });

  it("hasExactMatch returns false for empty hits", () => {
    expect(hasExactMatch([])).toBe(false);
  });
});
