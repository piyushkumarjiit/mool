import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";

const focusEffects: Array<() => unknown> = [];
let runUseEffect = true;
const slots: unknown[] = [];
let cursor = 0;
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
    useEffect: (effect: () => unknown) => {
      if (runUseEffect) effect();
    },
  };
});

const { pushMock, backMock, alertMock, voicesMock, flushQueueMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  backMock: vi.fn(),
  alertMock: vi.fn(),
  voicesMock: vi.fn(async () => [{ identifier: "hi", name: "Lekha", language: "hi-IN" }]),
  flushQueueMock: vi.fn(async () => ({ sent: 1, dropped: 0, remaining: 0 })),
}));

const pressables: Array<{
  label: string;
  text: string;
  disabled?: boolean | undefined;
  onPress?: (() => void) | undefined;
}> = [];
const inputs: Array<{
  label: string;
  value?: string | undefined;
  onChangeText?: ((t: string) => void) | undefined;
}> = [];

vi.mock("expo-speech", () => ({
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
  getAvailableVoicesAsync: voicesMock,
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => {}) }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("expo-updates", () => ({
  checkForUpdateAsync: vi.fn(async () => ({ isAvailable: false })),
  fetchUpdateAsync: vi.fn(async () => {}),
  reloadAsync: vi.fn(async () => {}),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useFocusEffect: (effect: () => unknown) => {
    focusEffects.push(effect);
    return effect();
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("expo-file-system", () => import("./fakeFileSystem.js"));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../src/feedback/feedbackApi.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/feedback/feedbackApi.js")>();
  return {
    ...actual,
    flushFeedbackQueue: flushQueueMock,
  };
});
vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Alert: { alert: alertMock },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  PixelRatio: { getFontScale: () => 1 },
  Animated: {
    Value: class {
      setValue() {}
    },
    View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
    spring: () => ({ start: () => {} }),
    timing: () => ({
      start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }),
    }),
  },
  Keyboard: {
    addListener: () => ({ remove: () => {} }),
    dismiss: () => {},
  },
  Linking: { openSettings: vi.fn(), openURL: vi.fn(), sendIntent: vi.fn() },
  Modal: (p: { visible?: boolean; children?: ReactNode }) =>
    p.visible ? createElement("div", { "data-modal": "true" }, p.children) : null,
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Platform: { OS: "android" },
  Share: { share: vi.fn(async () => ({ action: "sharedAction" })) },
  StyleSheet: {
    create: <T>(x: T) => x,
    flatten: (style: unknown): Record<string, unknown> => {
      if (!style) return {};
      if (Array.isArray(style)) {
        return Object.assign({}, ...style.map((s) => (s && typeof s === "object" ? s : {})));
      }
      return typeof style === "object" ? (style as Record<string, unknown>) : {};
    },
  },
  useColorScheme: () => "light",
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  KeyboardAvoidingView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Text: (p: { children?: ReactNode; style?: unknown; accessibilityLanguage?: string }) => {
    const flat = Array.isArray(p.style)
      ? Object.assign({}, ...p.style.filter((x) => x && typeof x === "object"))
      : p.style && typeof p.style === "object"
        ? (p.style as Record<string, unknown>)
        : {};
    return createElement(
      "span",
      {
        "data-font-size": flat.fontSize !== undefined ? String(flat.fontSize) : undefined,
        "data-lang": p.accessibilityLanguage,
      },
      p.children,
    );
  },
  Switch: (p: { accessibilityLabel?: string; value?: boolean }) =>
    createElement("input", {
      type: "checkbox",
      "aria-label": p.accessibilityLabel,
      checked: p.value,
      readOnly: true,
    }),
  TextInput: (p: {
    accessibilityLabel?: string;
    value?: string;
    onChangeText?: (t: string) => void;
  }) => {
    inputs.push({
      label: p.accessibilityLabel ?? "",
      value: p.value,
      onChangeText: p.onChangeText,
    });
    return createElement("input", {
      "aria-label": p.accessibilityLabel,
      value: p.value,
      readOnly: true,
    });
  },
  Pressable: (p: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    const html = renderToStaticMarkup(createElement("span", null, p.children));
    const text = html.replace(/<[^>]+>/g, "");
    pressables.push({
      label: p.accessibilityLabel ?? "",
      text,
      disabled: p.disabled,
      onPress: p.onPress,
    });
    return createElement(
      "button",
      { "aria-label": p.accessibilityLabel || text, disabled: p.disabled },
      p.children,
    );
  },
}));

import { SearchScreen } from "../src/components/SearchScreen.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
import { WordScreen } from "../src/components/WordScreen.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";
import { PreferencesProvider } from "../src/theme/PreferencesContext.js";

const flush = () => new Promise((r) => setTimeout(r, 0));

const renderWith = (store: ReturnType<typeof createLocalStore>, el: ReactNode) => {
  cursor = 0;
  pressables.length = 0;
  inputs.length = 0;
  return renderToStaticMarkup(
    createElement(
      SnapshotProvider,
      null,
      createElement(PreferencesProvider, { store, children: el }),
    ),
  );
};

const entries = loadBundledSnapshot().entries;

describe("UI ease-of-use items 8 and 10", () => {
  beforeEach(() => {
    runUseEffect = true;
    slots.length = 0;
    focusEffects.length = 0;
    pushMock.mockReset();
    backMock.mockReset();
    alertMock.mockReset();
    flushQueueMock.mockClear();
  });

  it("Item 8: SettingsScreen Hindi text size control updates live preview and persists", async () => {
    const store = createLocalStore(new MemoryStorage());

    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    runUseEffect = false;
    const initial = renderWith(store, createElement(SettingsScreen, { store }));
    expect(initial).toContain("Hindi text size");
    expect(initial).toContain("चिकित्सालय");
    expect(initial).toContain("28px (1.0×)");

    pressables.find((p) => p.label === "Large")?.onPress?.();
    await flush();
    const largeHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(largeHtml).toContain("34px (1.2×)");
    expect(await store.getHindiTextSize()).toBe("large");

    pressables.find((p) => p.label === "Extra Large")?.onPress?.();
    await flush();
    const xlHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(xlHtml).toContain("39px (1.4×)");
    expect(await store.getHindiTextSize()).toBe("extra_large");
  });

  it("Item 8: WordScreen scales Devanagari script only, leaving English headword unscaled", async () => {
    const entry = entries[0]!;
    const devanagari = entry.published_revision.payload.senses[0]!.formal_hindi.devanagari;

    const normalStore = createLocalStore(new MemoryStorage());
    renderWith(
      normalStore,
      createElement(WordScreen, { entryId: entry.entry_id, store: normalStore }),
    );
    await flush();
    const normalHtml = renderWith(
      normalStore,
      createElement(WordScreen, { entryId: entry.entry_id, store: normalStore }),
    );
    expect(normalHtml).toContain(`data-font-size="28" data-lang="hi-IN">${devanagari}`);
    expect(normalHtml).toContain(`data-font-size="28">${entry.headword}`);

    slots.length = 0;
    const xlStore = createLocalStore(new MemoryStorage());
    await xlStore.setHindiTextSize("extra_large");
    renderWith(xlStore, createElement(WordScreen, { entryId: entry.entry_id, store: xlStore }));
    await flush();
    const xlHtml = renderWith(
      xlStore,
      createElement(WordScreen, { entryId: entry.entry_id, store: xlStore }),
    );
    expect(xlHtml).toContain(`data-font-size="39" data-lang="hi-IN">${devanagari}`);
    expect(xlHtml).toContain(`data-font-size="28">${entry.headword}`);
  });

  it("Item 10: SearchScreen paginates results in steps of 20 with Show more", async () => {
    const store = createLocalStore(new MemoryStorage());
    renderWith(store, createElement(SearchScreen, { initialQuery: "a", store }));
    await flush();
    const firstPage = renderWith(store, createElement(SearchScreen, { initialQuery: "a", store }));
    expect(firstPage).toContain("Showing 20 of ");
    const showMoreBtn = pressables.find((p) => p.label.startsWith("Show more ("));
    expect(showMoreBtn).toBeDefined();

    showMoreBtn?.onPress?.();
    const secondPage = renderWith(store, createElement(SearchScreen, { initialQuery: "a", store }));
    expect(secondPage).toContain("Showing 40 of ");

    // Typing a new query resets pagination back to 20
    inputs.find((i) => i.label === "Search English or Hindi")?.onChangeText?.("e");
    const resetPage = renderWith(store, createElement(SearchScreen, { initialQuery: "a", store }));
    expect(resetPage).toContain("Showing 20 of ");
  });

  it("Item 10: SettingsScreen hides Queued feedback when empty, shows items when non-empty, and supports Send now / Clear queue", async () => {
    const store = createLocalStore(new MemoryStorage());
    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    const emptyHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(emptyHtml).not.toContain("Queued feedback");

    slots.length = 0;
    await store.enqueueFeedback({
      queuedAt: Date.now(),
      payload: {
        v: 1,
        client_ref: "ref-1",
        entry_id: "ent-1",
        headword: "hospital",
        sense_id: "s1",
        reason: "spelling",
        fix: null,
        name: null,
        email: null,
        app: "0.1.0",
        snapshot: 1,
        platform: "android",
      },
    });

    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    const queuedHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(queuedHtml).toContain("Queued feedback");
    expect(queuedHtml).toContain("1 item waiting for connection");
    expect(queuedHtml).toContain("hospital");
    expect(queuedHtml).toContain("Spelling fix");
    expect(queuedHtml).toContain("Pending");

    // Test Send now
    pressables.find((p) => p.label === "Send queued feedback now")?.onPress?.();
    await flush();
    expect(flushQueueMock).toHaveBeenCalledTimes(1);

    // Test Clear queue confirmation
    pressables.find((p) => p.label === "Clear queued feedback")?.onPress?.();
    expect(alertMock).toHaveBeenCalledTimes(1);
    const buttons = alertMock.mock.calls[0]?.[2] as Array<{ text: string; onPress?: () => void }>;
    buttons.find((b) => b.text === "Clear")?.onPress?.();
    await flush();
    expect(await store.getFeedbackQueue()).toEqual([]);
  });

  it("Item 8: SearchScreen scales recent chip Devanagari text with Hindi text size", async () => {
    const store = createLocalStore(new MemoryStorage());
    const entries = loadBundledSnapshot().entries.filter((e) => !e.is_archived);
    const entry = entries[0]!;
    const devanagari = entry.published_revision.payload.senses[0]!.formal_hindi.devanagari;
    await store.addRecent(entry.entry_id);
    await store.setHindiTextSize("extra_large");

    renderWith(store, createElement(SearchScreen, { store }));
    await flush();
    const html = renderWith(store, createElement(SearchScreen, { store }));
    expect(html).toContain(`data-font-size="21" data-lang="hi-IN">${devanagari}`);
  });

  it("Item 10: SettingsScreen guards Clear queue while sending and clears queueStatus on focus", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.enqueueFeedback({
      queuedAt: Date.now(),
      payload: {
        v: 1,
        client_ref: "ref-2",
        entry_id: "ent-1",
        headword: "hospital",
        sense_id: "s1",
        reason: "spelling",
        fix: null,
        name: null,
        email: null,
        app: "0.1.0",
        snapshot: 1,
        platform: "android",
      },
    });

    let resolveFlush!: (v: { sent: number; dropped: number; remaining: number }) => void;
    flushQueueMock.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveFlush = r;
        }),
    );

    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    renderWith(store, createElement(SettingsScreen, { store }));

    pressables.find((p) => p.label === "Send queued feedback now")?.onPress?.();
    const sendingHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(sendingHtml).toContain("Sending…");
    const clearWhileSending = pressables.find((p) => p.label === "Clear queued feedback");
    expect(clearWhileSending?.disabled).toBe(true);
    clearWhileSending?.onPress?.();
    expect(alertMock).not.toHaveBeenCalled();

    resolveFlush({ sent: 0, dropped: 0, remaining: 1 });
    await flush();
    const offlineHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(offlineHtml).toContain("Still offline — couldn’t send queued feedback.");

    focusEffects.at(-1)?.();
    await flush();
    const refocusedHtml = renderWith(store, createElement(SettingsScreen, { store }));
    expect(refocusedHtml).not.toContain("Still offline — couldn’t send queued feedback.");
  });
});
