import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";
import { DARK_COLORS, LIGHT_COLORS } from "../src/theme/tokens.js";

const slots: unknown[] = [];
const cleanups: Array<() => void> = [];
let cursor = 0;
const reset = () => {
  while (cleanups.length) cleanups.pop()?.();
  slots.length = 0;
};
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (init: unknown) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [
        slots[i],
        (n: unknown) =>
          (slots[i] = typeof n === "function" ? (n as (p: unknown) => unknown)(slots[i]) : n),
      ];
    },
    useRef: (init: unknown) => (slots[cursor++] ??= { current: init }) as { current: unknown },
    useEffect: (effect: () => unknown) => {
      const cleanup = effect();
      if (typeof cleanup === "function") cleanups.push(cleanup as () => void);
    },
  };
});

const { pushMock, backMock, shareMock, voicesMock, colorScheme, pressables, switches } = vi.hoisted(
  () => ({
    pushMock: vi.fn(),
    backMock: vi.fn(),
    shareMock: vi.fn(async () => ({ action: "sharedAction" })),
    voicesMock: vi.fn(async () => [{ identifier: "hi", name: "Lekha", language: "hi-IN" }]),
    colorScheme: { current: "light" as "light" | "dark" },
    pressables: [] as Array<{
      label: string;
      text: string;
      selected?: boolean | undefined;
      onPress?: (() => void) | undefined;
    }>,
    switches: [] as Array<{
      label: string;
      value?: boolean | undefined;
      onValueChange?: ((v: boolean) => void) | undefined;
    }>,
  }),
);

vi.mock("expo-speech", () => ({ getAvailableVoicesAsync: voicesMock, speak: vi.fn() }));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: vi.fn(async () => {}),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useFocusEffect: (effect: () => unknown) => effect(),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("react-native", () => {
  const flatBg = (style: unknown): string | undefined => {
    const arr = Array.isArray(style) ? style.flat(Infinity) : [style];
    for (let i = arr.length - 1; i >= 0; i--) {
      const s = arr[i] as { backgroundColor?: string } | undefined;
      if (s?.backgroundColor) return s.backgroundColor;
    }
    return undefined;
  };
  const box = (p: { children?: ReactNode; style?: unknown }) =>
    createElement("div", { "data-bg": flatBg(p.style) }, p.children);
  return {
    AccessibilityInfo: { announceForAccessibility: vi.fn() },
    Alert: { alert: vi.fn() },
    Animated: {
      Value: class {
        v: number;
        constructor(n: number) {
          this.v = n;
        }
        setValue(n: number) {
          this.v = n;
        }
      },
      View: box,
      timing: () => ({ start: () => {} }),
      spring: () => ({ start: () => {} }),
    },
    Linking: { openSettings: vi.fn(async () => {}), sendIntent: vi.fn(async () => {}) },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Platform: { OS: "ios" },
    Share: { share: shareMock },
    StyleSheet: { create: <T>(x: T) => x },
    useColorScheme: () => colorScheme.current,
    View: box,
    ScrollView: box,
    Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
    TextInput: (p: { accessibilityLabel?: string; value?: string }) =>
      createElement("input", {
        "aria-label": p.accessibilityLabel,
        value: p.value,
        readOnly: true,
      }),
    Switch: (p: {
      accessibilityLabel?: string;
      value?: boolean;
      onValueChange?: (v: boolean) => void;
    }) => {
      switches.push({
        label: p.accessibilityLabel ?? "",
        value: p.value,
        onValueChange: p.onValueChange,
      });
      return createElement("input", {
        type: "checkbox",
        "aria-label": p.accessibilityLabel,
        checked: p.value,
        readOnly: true,
      });
    },
    Pressable: (p: {
      children?: ReactNode;
      accessibilityLabel?: string;
      accessibilityState?: { selected?: boolean };
      onPress?: () => void;
    }) => {
      const text = renderToStaticMarkup(createElement("span", null, p.children)).replace(
        /<[^>]+>/g,
        "",
      );
      pressables.push({
        label: p.accessibilityLabel ?? "",
        text,
        selected: p.accessibilityState?.selected,
        onPress: p.onPress,
      });
      return createElement("button", { "aria-label": p.accessibilityLabel || text }, p.children);
    },
  };
});

import { RecentScreen, SavedScreen } from "../src/components/SavedRecentScreen.js";
import { SearchScreen } from "../src/components/SearchScreen.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
import { WordScreen } from "../src/components/WordScreen.js";
import { getReverseSubtitle, pickWordOfTheDay } from "../src/search/searchModel.js";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";
import {
  PreferencesProvider,
  usePreferences,
  type PreferencesValue,
} from "../src/theme/PreferencesContext.js";

const flush = () => new Promise((r) => setTimeout(r, 0));
const entries = loadBundledSnapshot().entries.filter((e) => !e.is_archived);
const wotd = pickWordOfTheDay(entries)!;
const wotdSense = wotd.published_revision.payload.senses[0]!;
const entryWithAll =
  entries.find((e) => {
    const s = e.published_revision.payload.senses[0];
    return s && s.also_heard.length > 0 && s.example.hindi_transliteration_simple.length > 0;
  }) ?? wotd;
const senseWithAll = entryWithAll.published_revision.payload.senses[0]!;

const renderWith = (store: ReturnType<typeof createLocalStore>, el: ReactNode) => {
  cursor = 0;
  pressables.length = 0;
  switches.length = 0;
  return renderToStaticMarkup(
    createElement(
      SnapshotProvider,
      null,
      createElement(PreferencesProvider, { store, children: el }),
    ),
  );
};

describe("PR 15c Theme & show roman transliteration", () => {
  beforeEach(() => {
    reset();
    colorScheme.current = "light";
    shareMock.mockClear();
  });

  it("persists theme preference and showTransliteration in localStore", async () => {
    const backing = new MemoryStorage();
    const store1 = createLocalStore(backing);
    expect(await store1.getThemePreference()).toBe("system");
    expect(await store1.getShowTransliteration()).toBe(true);

    await store1.setThemePreference("dark");
    await store1.setShowTransliteration(false);

    const store2 = createLocalStore(backing);
    expect(await store2.getThemePreference()).toBe("dark");
    expect(await store2.getShowTransliteration()).toBe(false);
  });

  it("switches app theme via Settings and persists across screens", async () => {
    const store = createLocalStore(new MemoryStorage());
    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    const lightHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(lightHtml).toContain("Appearance");
    expect(lightHtml).toContain(`data-bg="${LIGHT_COLORS.bg}"`);
    expect(pressables.find((p) => p.label === "System")?.selected).toBe(true);

    const darkBtn = pressables.find((p) => p.label === "Dark");
    await flush();
    darkBtn?.onPress?.();
    await flush();
    expect(await store.getThemePreference()).toBe("dark");

    const darkSettings = renderWith(store, createElement(SettingsScreen, { store }));
    expect(darkSettings).toContain(`data-bg="${DARK_COLORS.bg}"`);
    expect(pressables.find((p) => p.label === "Dark")?.selected).toBe(true);

    reset();
    renderWith(store, createElement(SearchScreen));
    await flush();
    expect(renderWith(store, createElement(SearchScreen))).toContain(`data-bg="${DARK_COLORS.bg}"`);

    reset();
    renderWith(store, createElement(WordScreen, { entryId: wotd.entry_id, store }));
    await flush();
    expect(
      renderWith(store, createElement(WordScreen, { entryId: wotd.entry_id, store })),
    ).toContain(`data-bg="${DARK_COLORS.bg}"`);

    reset();
    renderWith(store, createElement(SavedScreen, { store }));
    await flush();
    expect(renderWith(store, createElement(SavedScreen, { store }))).toContain(
      `data-bg="${DARK_COLORS.bg}"`,
    );

    reset();
    renderWith(store, createElement(RecentScreen, { store }));
    await flush();
    expect(renderWith(store, createElement(RecentScreen, { store }))).toContain(
      `data-bg="${DARK_COLORS.bg}"`,
    );
  });

  it("hides roman transliteration in Search, Word, Saved, and Recent when toggled off", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(entryWithAll.entry_id);
    await store.addRecent(entryWithAll.entry_id);

    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    renderWith(store, createElement(SettingsScreen, { store }));
    const toggle = switches.find((sw) => sw.label === "Show roman transliteration");
    expect(toggle?.value).toBe(true);
    toggle?.onValueChange?.(false);
    await flush();
    expect(await store.getShowTransliteration()).toBe(false);

    // Search screen (Word of the day)
    reset();
    renderWith(store, createElement(SearchScreen));
    await flush();
    const searchOff = renderWith(store, createElement(SearchScreen));
    expect(searchOff).toContain(wotdSense.formal_hindi.devanagari);
    expect(searchOff).not.toContain(wotdSense.formal_hindi.transliteration_simple);

    // Reverse search subtitle helper
    const reverseQuery = senseWithAll.also_heard[0]!.devanagari;
    expect(getReverseSubtitle(entryWithAll, reverseQuery, true)).toContain(
      senseWithAll.also_heard[0]!.roman,
    );
    expect(getReverseSubtitle(entryWithAll, reverseQuery, false)).not.toContain(
      senseWithAll.also_heard[0]!.roman,
    );
    expect(getReverseSubtitle(entryWithAll, reverseQuery, false)).toContain(
      senseWithAll.also_heard[0]!.devanagari,
    );

    // Word screen + Share text
    reset();
    renderWith(store, createElement(WordScreen, { entryId: entryWithAll.entry_id, store }));
    await flush();
    const wordOff = renderWith(
      store,
      createElement(WordScreen, { entryId: entryWithAll.entry_id, store }),
    );
    expect(wordOff).toContain(senseWithAll.formal_hindi.devanagari);
    expect(wordOff).not.toContain(senseWithAll.formal_hindi.transliteration_simple);
    expect(wordOff).not.toContain(senseWithAll.example.hindi_transliteration_simple);
    expect(wordOff).not.toContain(senseWithAll.also_heard[0]!.roman);
    pressables.find((p) => p.label.startsWith("Share "))?.onPress?.();
    expect(shareMock).toHaveBeenCalledWith({
      message: `${entryWithAll.headword} — ${senseWithAll.formal_hindi.devanagari}`,
    });

    // Saved screen
    reset();
    renderWith(store, createElement(SavedScreen, { store }));
    await flush();
    const savedOff = renderWith(store, createElement(SavedScreen, { store }));
    expect(savedOff).toContain(senseWithAll.formal_hindi.devanagari);
    expect(savedOff).not.toContain(senseWithAll.formal_hindi.transliteration_simple);

    // Recent screen
    reset();
    renderWith(store, createElement(RecentScreen, { store }));
    await flush();
    const recentOff = renderWith(store, createElement(RecentScreen, { store }));
    expect(recentOff).toContain(senseWithAll.formal_hindi.devanagari);
    expect(recentOff).not.toContain(senseWithAll.formal_hindi.transliteration_simple);
  });

  it("reports unhydrated until stored prefs load and keeps a choice made before hydration", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.setThemePreference("dark");
    await store.setShowTransliteration(false);

    let prefs: PreferencesValue | undefined;
    const Probe = () => {
      prefs = usePreferences();
      return null;
    };
    renderWith(store, createElement(Probe));
    expect(prefs?.hydrated).toBe(false);
    prefs?.setThemePreference("light");
    await flush();

    renderWith(store, createElement(Probe));
    expect(prefs?.hydrated).toBe(true);
    expect(prefs?.themePreference).toBe("light");
    expect(prefs?.theme.colors.bg).toBe(LIGHT_COLORS.bg);
    expect(prefs?.showTransliteration).toBe(false);
    expect(await store.getThemePreference()).toBe("light");
  });

  it("finishes hydration with defaults when preference storage fails", async () => {
    const failing = {
      getItem: async () => {
        throw new Error("disk full");
      },
      setItem: async () => {
        throw new Error("disk full");
      },
      removeItem: async () => {},
    };
    const store = createLocalStore(failing);
    colorScheme.current = "dark";

    let prefs: PreferencesValue | undefined;
    const Probe = () => {
      prefs = usePreferences();
      return null;
    };
    renderWith(store, createElement(Probe));
    expect(prefs?.hydrated).toBe(false);
    await flush();

    renderWith(store, createElement(Probe));
    expect(prefs?.hydrated).toBe(true);
    expect(prefs?.themePreference).toBe("system");
    expect(prefs?.theme.colors.bg).toBe(DARK_COLORS.bg);
    expect(prefs?.showTransliteration).toBe(true);

    prefs?.setShowTransliteration(false);
    await flush();
    renderWith(store, createElement(Probe));
    expect(prefs?.showTransliteration).toBe(false);
  });
});
