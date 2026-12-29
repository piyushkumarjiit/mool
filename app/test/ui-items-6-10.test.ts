import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";
import { createLocalStore, MemoryStorage, type FeedbackPayload } from "../src/store/localStore.js";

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

const { pushMock, backMock, speakMock, shareMock, alertMock, voicesMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  backMock: vi.fn(),
  speakMock: vi.fn(),
  shareMock: vi.fn<(arg: { message: string }) => Promise<{ action: string }>>(async () => ({
    action: "sharedAction",
  })),
  alertMock: vi.fn(),
  voicesMock: vi.fn(async () => [{ identifier: "hi", name: "Lekha", language: "hi-IN" }]),
}));

const pressables: Array<{ label: string; text: string; onPress?: (() => void) | undefined }> = [];
const inputs: Array<{
  label: string;
  value?: string | undefined;
  onChangeText?: ((t: string) => void) | undefined;
}> = [];

vi.mock("expo-speech", () => ({ speak: speakMock, getAvailableVoicesAsync: voicesMock }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light" },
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
vi.mock("react-native", () => ({
  Alert: { alert: alertMock },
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
  KeyboardAvoidingView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Linking: { openSettings: vi.fn(), openURL: vi.fn(), sendIntent: vi.fn() },
  Modal: (p: { visible?: boolean; children?: ReactNode }) =>
    p.visible ? createElement("div", { "data-modal": "true" }, p.children) : null,
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Platform: { OS: "android" },
  Share: { share: shareMock },
  StyleSheet: { create: <T>(x: T) => x },
  useColorScheme: () => "light",
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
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
  Pressable: (p: { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void }) => {
    const html = renderToStaticMarkup(createElement("span", null, p.children));
    const text = html.replace(/<[^>]+>/g, "");
    pressables.push({ label: p.accessibilityLabel ?? "", text, onPress: p.onPress });
    return createElement("button", { "aria-label": p.accessibilityLabel || text }, p.children);
  },
}));

import { RecentScreen } from "../src/components/SavedRecentScreen.js";
import { SearchScreen } from "../src/components/SearchScreen.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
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

const entries = loadBundledSnapshot().entries.slice(0, 7);

describe("UI ease-of-use items 6-10", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    slots.length = 0;
    pushMock.mockReset();
    backMock.mockReset();
    speakMock.mockReset();
    shareMock.mockReset();
    alertMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("Item 6: RecentScreen shows word count, filters, removes via ✕ button, and clears with confirmation", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.addRecent(entries[0]!.entry_id);
    await store.addRecent(entries[1]!.entry_id);

    renderWith(store, createElement(RecentScreen, { store }));
    await flush();
    const html = renderWith(store, createElement(RecentScreen, { store }));
    expect(html).toContain("2 words");
    expect(html).toContain("Clear");
    expect(inputs.some((i) => i.label === "Filter recent words")).toBe(true);

    // Filter recent words
    inputs.find((i) => i.label === "Filter recent words")?.onChangeText?.(entries[0]!.headword);
    const filtered = renderWith(store, createElement(RecentScreen, { store }));
    expect(filtered).toContain(entries[0]!.headword);
    expect(filtered).not.toContain(entries[1]!.headword);

    // Clear filter and remove via visible ✕ button
    inputs.find((i) => i.label === "Filter recent words")?.onChangeText?.("");
    renderWith(store, createElement(RecentScreen, { store }));
    pressables.find((p) => p.label === `Remove ${entries[1]!.headword} from recent`)?.onPress?.();
    await flush();
    expect(await store.getRecents()).toEqual([entries[0]!.entry_id]);

    // Header Clear button triggers confirmation and clears recents
    renderWith(store, createElement(RecentScreen, { store }));
    pressables.find((p) => p.label === "Clear recent words")?.onPress?.();
    expect(alertMock).toHaveBeenCalledOnce();
    const buttons = alertMock.mock.calls[0]?.[2] as Array<{ text: string; onPress?: () => void }>;
    buttons.find((b) => b.text === "Clear")?.onPress?.();
    await flush();
    expect(await store.getRecents()).toEqual([]);
  });

  it("Item 7 & 9: SearchScreen shows up to 5 recent chips and WOTD quick actions with richer Share", async () => {
    const store = createLocalStore(new MemoryStorage());
    const emptyIdle = renderWith(store, createElement(SearchScreen, { store }));
    expect(emptyIdle).not.toContain("See all");

    for (const e of entries.slice(0, 6)) {
      await store.addRecent(e.entry_id);
    }
    slots.length = 0;
    renderWith(store, createElement(SearchScreen, { store }));
    await flush();
    const html = renderWith(store, createElement(SearchScreen, { store }));

    // Item 9: up to 5 chips + See all
    expect(html).toContain("See all");
    const chipPressables = pressables.filter((p) => p.label.startsWith("Open recent word "));
    expect(chipPressables).toHaveLength(5);
    chipPressables[0]?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith({
      pathname: "/word/[id]",
      params: { id: entries[5]!.entry_id },
    });

    pressables.find((p) => p.label === "See all recent words")?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith("/recent");

    // Item 7: WOTD quick actions
    expect(html).toContain("🔊 Speak");
    expect(html).toContain("☆ Save");
    expect(html).toContain("Share");
    expect(html).toContain("Open ›");

    pressables.find((p) => p.label.startsWith("Speak "))?.onPress?.();
    expect(speakMock).toHaveBeenCalledOnce();

    pressables.find((p) => p.label === "Save word")?.onPress?.();
    await flush();
    const savedHtml = renderWith(store, createElement(SearchScreen, { store }));
    expect(savedHtml).toContain("★ Saved");

    pressables.find((p) => p.label.startsWith("Share "))?.onPress?.();
    expect(shareMock).toHaveBeenCalledOnce();
    const shareArg = shareMock.mock.calls[0]?.[0];
    expect(shareArg?.message).toContain("Example:");
  });

  it("Item 8: Hindi text size scales Devanagari and persists in localStore", async () => {
    const store = createLocalStore(new MemoryStorage());
    expect(await store.getHindiTextSize()).toBe("normal");
    await store.setHindiTextSize("large");
    expect(await store.getHindiTextSize()).toBe("large");

    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    const html = renderWith(store, createElement(SettingsScreen, { store }));
    expect(html).toContain("Hindi text size");
    expect(html).toContain("34px (1.2×)");

    pressables.find((p) => p.label === "Extra Large")?.onPress?.();
    await flush();
    expect(await store.getHindiTextSize()).toBe("extra_large");
    slots.length = 0;
    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    const updated = renderWith(store, createElement(SettingsScreen, { store }));
    expect(updated).toContain("39px (1.4×)");
  });

  it("Item 10: SearchScreen paginates in steps of 20 and SettingsScreen shows Queued feedback", async () => {
    const store = createLocalStore(new MemoryStorage());
    const paged = renderWith(store, createElement(SearchScreen, { initialQuery: "a", store }));
    expect(paged).toContain("Show more (");
    expect(paged).toContain("Showing 20 of ");

    pressables.find((p) => p.label.startsWith("Show more ("))?.onPress?.();
    const expanded = renderWith(store, createElement(SearchScreen, { initialQuery: "a", store }));
    expect(expanded).toContain("Showing 40 of ");

    // SettingsScreen hides Queued feedback when empty
    slots.length = 0;
    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    const noQueue = renderWith(store, createElement(SettingsScreen, { store }));
    expect(noQueue).not.toContain("Queued feedback");

    // Enqueue an item and verify SettingsScreen lists it with Send now and Clear queue
    const payload: FeedbackPayload = {
      v: 1,
      entry_id: "e1",
      headword: "hospital",
      sense_id: "s1",
      reason: "better_word",
      fix: "अस्पताल",
      name: null,
      email: null,
      app: "0.1.0",
      snapshot: 1,
      platform: "android",
      client_ref: "11111111-1111-4111-8111-111111111111",
    };
    await store.enqueueFeedback({ payload, queuedAt: 1_700_000_000_000 });
    slots.length = 0;
    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    const withQueue = renderWith(store, createElement(SettingsScreen, { store }));
    expect(withQueue).toContain("Queued feedback");
    expect(withQueue).toContain("1 pending");
    expect(withQueue).toContain("hospital");
    expect(withQueue).toContain("Send now");
    expect(withQueue).toContain("Clear queue");

    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ id: "fb1" }), { status: 202 }),
    ) as typeof fetch;
    pressables.find((p) => p.label === "Send queued feedback now")?.onPress?.();
    await flush();
    expect(await store.getFeedbackQueue()).toEqual([]);
  });

  it("SearchScreen refreshes recents and WOTD saved state on focus and slices after filtering missing IDs", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.addRecent(entries[0]!.entry_id);
    await store.addRecent(entries[1]!.entry_id);
    await store.addRecent("missing-archived-id");
    await store.addRecent(entries[2]!.entry_id);
    await store.addRecent(entries[3]!.entry_id);
    await store.addRecent(entries[4]!.entry_id);

    runUseEffect = false;
    try {
      focusEffects.length = 0;
      renderWith(store, createElement(SearchScreen, { store }));
      await flush();
      renderWith(store, createElement(SearchScreen, { store }));

      const chipPressables = pressables.filter((p) => p.label.startsWith("Open recent word "));
      expect(chipPressables).toHaveLength(5);

      await store.clearRecents();
      await store.saveWord(entries[0]!.entry_id);
      const latestFocus = focusEffects[focusEffects.length - 1];
      expect(latestFocus).toBeDefined();
      latestFocus?.();
      await flush();
      const refocusedHtml = renderWith(store, createElement(SearchScreen, { store }));
      expect(refocusedHtml).not.toContain("See all");
    } finally {
      runUseEffect = true;
    }
  });

  it("SettingsScreen refreshes Queued feedback when ProblemSheet closes", async () => {
    const store = createLocalStore(new MemoryStorage());
    renderWith(store, createElement(SettingsScreen, { store }));
    await flush();
    expect(renderWith(store, createElement(SettingsScreen, { store }))).not.toContain(
      "Queued feedback",
    );

    pressables.find((p) => (p.label || p.text).startsWith("Report a problem"))?.onPress?.();
    // ProblemSheet is React.lazy; wait (bounded) for its chunk to resolve and the sheet to render.
    for (let i = 0; i < 100 && !pressables.some((p) => p.label === "Close"); i++) {
      renderWith(store, createElement(SettingsScreen, { store }));
      await new Promise((r) => setTimeout(r, 10));
    }
    renderWith(store, createElement(SettingsScreen, { store }));
    expect(pressables.some((p) => p.label === "Close")).toBe(true);

    await store.enqueueFeedback({
      payload: {
        v: 1,
        entry_id: "problem-report",
        headword: "Report a problem",
        sense_id: "problem",
        reason: "other",
        fix: "Audio issue",
        name: null,
        email: null,
        app: "0.1.0",
        snapshot: 1,
        platform: "android",
        client_ref: "22222222-2222-4222-8222-222222222222",
      },
      queuedAt: 1_700_000_000_001,
    });

    pressables.find((p) => p.label === "Close")?.onPress?.();
    await flush();
    const afterClose = renderWith(store, createElement(SettingsScreen, { store }));
    expect(afterClose).toContain("Queued feedback");
    expect(afterClose).toContain("1 pending");
  });
});
