import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
      effect();
    },
  };
});

vi.mock("expo-speech", () => ({
  getAvailableVoicesAsync: vi.fn(async () => [
    { identifier: "hi", name: "Lekha", language: "hi-IN" },
  ]),
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  useFocusEffect: (effect: () => unknown) => effect(),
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
  Alert: { alert: vi.fn() },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  PixelRatio: { getFontScale: () => 1 },
  Keyboard: { addListener: () => ({ remove: vi.fn() }), dismiss: vi.fn() },
  KeyboardAvoidingView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Linking: { openSettings: vi.fn(), openURL: vi.fn(), sendIntent: vi.fn() },
  Modal: (p: { visible?: boolean; children?: ReactNode }) =>
    p.visible ? createElement("div", null, p.children) : null,
  Platform: { OS: "android" },
  Pressable: (p: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement("button", { "aria-label": p.accessibilityLabel }, p.children),
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  StyleSheet: { create: <T>(x: T) => x },
  Switch: (p: { accessibilityLabel?: string; value?: boolean }) =>
    createElement("input", {
      type: "checkbox",
      "aria-label": p.accessibilityLabel,
      checked: p.value,
      readOnly: true,
    }),
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  TextInput: (p: { accessibilityLabel?: string; value?: string }) =>
    createElement("input", { "aria-label": p.accessibilityLabel, value: p.value, readOnly: true }),
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  useColorScheme: () => "light",
}));

const voiceClipsState = vi.hoisted(() => ({
  clips: {} as Record<string, number>,
  policy: "reviewed" as "all" | "reviewed" | "none",
}));
vi.mock("../src/audio/clipRegistry.js", () => ({
  get BUNDLED_CLIPS() {
    return voiceClipsState.clips;
  },
}));
vi.mock("../src/audio/voiceConfig.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/audio/voiceConfig.js")>();
  return {
    ...actual,
    getVoiceClipPolicy: () => voiceClipsState.policy,
  };
});

import { FeedbackSheet } from "../src/components/FeedbackSheet.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";

describe("voice clips UI controls & pronunciation feedback sheet", () => {
  beforeEach(() => {
    slots.length = 0;
    cursor = 0;
  });

  it("renders Natural voice clips switch in SettingsScreen only when clips and policy are enabled", () => {
    const store = createLocalStore(new MemoryStorage());

    voiceClipsState.clips = {};
    voiceClipsState.policy = "reviewed";
    const emptyHtml = renderToStaticMarkup(
      createElement(SnapshotProvider, null, createElement(SettingsScreen, { store })),
    );
    expect(emptyHtml).not.toContain("Natural voice clips");

    slots.length = 0;
    cursor = 0;
    voiceClipsState.clips = { water: 1 };
    voiceClipsState.policy = "none";
    const nonePolicyHtml = renderToStaticMarkup(
      createElement(SnapshotProvider, null, createElement(SettingsScreen, { store })),
    );
    expect(nonePolicyHtml).not.toContain("Natural voice clips");

    slots.length = 0;
    cursor = 0;
    voiceClipsState.clips = { water: 1 };
    voiceClipsState.policy = "reviewed";
    const enabledHtml = renderToStaticMarkup(
      createElement(SnapshotProvider, null, createElement(SettingsScreen, { store })),
    );
    expect(enabledHtml).toContain("Natural voice clips");
    expect(enabledHtml).toContain("Play recorded Hindi clips when available");
  });

  it("renders Pronunciation reason in FeedbackSheet", () => {
    const html = renderToStaticMarkup(
      createElement(
        SnapshotProvider,
        null,
        createElement(FeedbackSheet, {
          visible: true,
          mode: "fix",
          entryId: "water",
          headword: "water",
          senseId: "s1",
          onClose: vi.fn(),
        }),
      ),
    );
    expect(html).toContain("Pronunciation");
  });
});
