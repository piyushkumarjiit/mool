import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetHindiTtsCache,
  setDefaultClipPlayer,
  type ClipPlayer,
} from "../src/audio/pronunciation.js";
import { pickWordOfTheDay } from "../src/search/searchModel.js";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";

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
    useRef: (init: unknown) => (slots[cursor++] ??= { current: init }) as { current: unknown },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: (effect: () => unknown) => {
      const cleanup = effect();
      if (typeof cleanup === "function") cleanups.push(cleanup as () => void);
    },
  };
});

const { speakMock, stopMock, voicesMock, cleanups, sendIntentMock, openSettingsMock } = vi.hoisted(
  () => ({
    speakMock: vi.fn(),
    stopMock: vi.fn(async () => {}),
    voicesMock: vi.fn<() => Promise<Array<{ identifier: string; name: string; language: string }>>>(
      async () => [],
    ),
    cleanups: [] as Array<() => void>,
    sendIntentMock: vi.fn(async () => {}),
    openSettingsMock: vi.fn(async () => {}),
  }),
);

const voiceClipsState = vi.hoisted(() => ({
  clips: {} as Record<string, number>,
  policy: "reviewed" as "all" | "reviewed" | "none",
}));

vi.mock("../src/audio/clipRegistry.js", () => ({
  get BUNDLED_CLIPS() {
    return voiceClipsState.clips;
  },
  resolveBundledClip: (keys: readonly string[], clips: Readonly<Record<string, number>>) => {
    for (const key of keys) {
      const asset = clips[key];
      if (asset !== undefined) return asset;
    }
    return null;
  },
}));
vi.mock("../src/audio/voiceConfig.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/audio/voiceConfig.js")>();
  return {
    ...actual,
    getVoiceClipPolicy: () => voiceClipsState.policy,
  };
});

const pressables: Array<{ label: string; onPress?: (() => void) | undefined }> = [];

vi.mock("expo-speech", () => ({
  speak: speakMock,
  stop: stopMock,
  getAvailableVoicesAsync: voicesMock,
}));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  useFocusEffect: (effect: () => unknown) => {
    const cleanup = effect();
    if (typeof cleanup === "function") cleanups.push(cleanup as () => void);
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("expo-file-system", () => import("./fakeFileSystem.js"));
vi.mock("expo-secure-store", () => import("./fakeSecureStore.js"));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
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
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  TextInput: (p: { value?: string }) =>
    createElement("input", { value: p.value ?? "", readOnly: true }),
  Pressable: (p: { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void }) => {
    pressables.push({ label: p.accessibilityLabel ?? "", onPress: p.onPress });
    return createElement("button", { "aria-label": p.accessibilityLabel }, p.children);
  },
  Linking: { sendIntent: sendIntentMock, openSettings: openSettingsMock },
  Platform: { OS: "android" },
  Share: { share: vi.fn(async () => ({ action: "sharedAction" })) },
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T) => s },
  useColorScheme: () => "light",
}));

import { SearchScreen } from "../src/components/SearchScreen.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";
import { PreferencesProvider } from "../src/theme/PreferencesContext.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function runCleanups() {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
}

function renderSearch(store: ReturnType<typeof createLocalStore>): string {
  runCleanups();
  cursor = 0;
  pressables.length = 0;
  return renderToStaticMarkup(
    createElement(
      SnapshotProvider,
      null,
      createElement(PreferencesProvider, {
        store,
        children: createElement(SearchScreen, { store }),
      }),
    ),
  );
}

describe("Word of the Day Speak path", () => {
  beforeEach(() => {
    resetHindiTtsCache();
    slots.length = 0;
    cursor = 0;
    pressables.length = 0;
    speakMock.mockReset();
    stopMock.mockReset();
    sendIntentMock.mockReset();
    openSettingsMock.mockReset();
    voicesMock.mockReset();
    voicesMock.mockResolvedValue([]);
    voiceClipsState.clips = {};
    voiceClipsState.policy = "reviewed";
    setDefaultClipPlayer(null);
  });

  afterEach(() => {
    runCleanups();
    setDefaultClipPlayer(null);
    vi.useRealTimers();
  });

  it("hides the WOTD Speak button when no Hindi voice or bundled clip is available", async () => {
    voicesMock.mockResolvedValue([{ identifier: "en", name: "Sam", language: "en-US" }]);
    const store = createLocalStore(new MemoryStorage());
    renderSearch(store);
    await flush();
    const html = renderSearch(store);
    expect(html).not.toContain("🔊 Speak");
    expect(pressables.some((p) => p.label.startsWith("Speak "))).toBe(false);
  });

  it("re-probes an empty voice list and shows WOTD Speak when a Hindi voice appears", async () => {
    vi.useFakeTimers();
    voicesMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ identifier: "hi", name: "Lekha", language: "hi-IN" }]);
    const store = createLocalStore(new MemoryStorage());
    renderSearch(store);
    await vi.advanceTimersByTimeAsync(0);
    expect(voicesMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(voicesMock).toHaveBeenCalledTimes(2);
    const html = renderSearch(store);
    expect(pressables.some((p) => p.label.startsWith("Speak "))).toBe(true);
    expect(html).toContain("Speak");
    const speakBtn = pressables.find((p) => p.label.startsWith("Speak "));
    expect(speakBtn).toBeDefined();
    speakBtn?.onPress?.();
    expect(speakMock).toHaveBeenCalledOnce();
    const wotd = pickWordOfTheDay(loadBundledSnapshot().entries)!;
    const expectedText = wotd.published_revision.payload.senses[0]!.formal_hindi.devanagari;
    expect(speakMock).toHaveBeenCalledWith(
      expectedText,
      expect.objectContaining({ language: "hi-IN" }),
    );
  });

  it("plays an eligible bundled voice clip via playPronunciation even when TTS is unavailable", async () => {
    const wotd = pickWordOfTheDay(loadBundledSnapshot().entries)!;
    const sense = wotd.published_revision.payload.senses[0]!;
    voiceClipsState.clips = { [`${wotd.entry_id}:${sense.sense_id}`]: 42 };
    voiceClipsState.policy = "all";
    const playMock = vi.fn<ClipPlayer["play"]>(async () => true);
    setDefaultClipPlayer({ play: playMock });

    const store = createLocalStore(new MemoryStorage());
    renderSearch(store);
    await flush();
    const html = renderSearch(store);
    expect(pressables.some((p) => p.label.startsWith("Speak "))).toBe(true);
    expect(html).toContain("Speak");
    pressables.find((p) => p.label.startsWith("Speak "))?.onPress?.();
    await flush();
    expect(playMock).toHaveBeenCalledWith(42);
    expect(speakMock).not.toHaveBeenCalled();
  });

  it("shows Set up Hindi voice button when unavailable and toggles Speak/Stop on re-tap", async () => {
    voicesMock.mockResolvedValue([{ identifier: "en", name: "Sam", language: "en-US" }]);
    const store = createLocalStore(new MemoryStorage());
    renderSearch(store);
    await flush();
    const unavailableHtml = renderSearch(store);
    expect(unavailableHtml).toContain("Voice");
    const setupBtn = pressables.find((p) => p.label === "Set up Hindi voice");
    expect(setupBtn).toBeDefined();
    setupBtn?.onPress?.();
    await flush();
    expect(sendIntentMock).toHaveBeenCalledWith("com.android.settings.TTS_SETTINGS");

    resetHindiTtsCache();
    slots.length = 0;
    voicesMock.mockResolvedValue([{ identifier: "hi", name: "Lekha", language: "hi-IN" }]);
    renderSearch(store);
    await flush();
    renderSearch(store);
    pressables.find((p) => p.label.startsWith("Speak "))?.onPress?.();
    const playingHtml = renderSearch(store);
    expect(playingHtml).toContain("Stop");
    pressables.find((p) => p.label.startsWith("Speak "))?.onPress?.();
    await flush();
    expect(stopMock).toHaveBeenCalled();
  });
});
