import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIGHT_COLORS } from "../src/theme/tokens.js";

const { platformRef } = vi.hoisted(() => ({
  platformRef: { OS: "android" as "android" | "ios" },
}));

vi.mock("expo-speech", () => ({
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
  getAvailableVoicesAsync: vi.fn(async () => [
    { identifier: "hi", name: "Lekha", language: "hi-IN" },
  ]),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  useFocusEffect: vi.fn(),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 0, left: 0 }),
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
  KeyboardAvoidingView: (p: {
    behavior?: string;
    keyboardVerticalOffset?: number;
    children?: ReactNode;
  }) =>
    createElement(
      "section",
      {
        "data-kav": "true",
        "data-behavior": p.behavior,
        "data-keyboard-vertical-offset": p.keyboardVerticalOffset,
      },
      p.children,
    ),
  Linking: { openSettings: vi.fn(), openURL: vi.fn(), sendIntent: vi.fn() },
  Platform: platformRef,
  Pressable: (p: { accessibilityLabel?: string; children?: ReactNode }) =>
    createElement("button", { "aria-label": p.accessibilityLabel }, p.children),
  ScrollView: (p: { children?: ReactNode }) =>
    createElement("main", { "data-scroll": "true" }, p.children),
  StyleSheet: { create: <T>(x: T) => x, hairlineWidth: 1 },
  Switch: () => createElement("input", { type: "checkbox", readOnly: true }),
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  TextInput: (p: { accessibilityLabel?: string; value?: string }) =>
    createElement("input", {
      "aria-label": p.accessibilityLabel,
      value: p.value ?? "",
      readOnly: true,
    }),
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
}));

vi.mock("../src/theme/PreferencesContext.js", () => ({
  usePreferences: () => ({
    themePreference: "system",
    setThemePreference: vi.fn(),
    showTransliteration: true,
    setShowTransliteration: vi.fn(),
    hindiTextSize: "normal",
    setHindiTextSize: vi.fn(),
    useVoiceClips: true,
    setUseVoiceClips: vi.fn(),
    theme: {
      mode: "light",
      colors: LIGHT_COLORS,
      fonts: {
        regular: "NotoSansDevanagari-Regular",
        semiBold: "NotoSansDevanagari-SemiBold",
        bold: "NotoSansDevanagari-Bold",
      },
      devanagariLineHeight: (n: number) => Math.round(n * 1.55 * 100) / 100,
    },
  }),
}));

vi.mock("../src/snapshot/SnapshotContext.js", () => ({
  useSnapshot: () => ({
    version: 5,
    entries: [],
    index: { entries: [], byId: new Map(), search: () => [] },
    checkForUpdates: vi.fn(async () => ({ status: "up_to_date" as const })),
    checkForUpdatesIfDue: vi.fn(async () => ({ status: "up_to_date" as const })),
  }),
}));

import { SettingsScreen } from "../src/components/SettingsScreen.js";

describe("SettingsScreen KeyboardAvoidingView wrapper", () => {
  beforeEach(() => {
    platformRef.OS = "android";
  });

  it("wraps ScrollView in KeyboardAvoidingView with platform-appropriate behavior", () => {
    const androidHtml = renderToStaticMarkup(createElement(SettingsScreen, {}));
    const kavStart = androidHtml.indexOf(
      '<section data-kav="true" data-behavior="height" data-keyboard-vertical-offset="47">',
    );
    const kavEnd = androidHtml.lastIndexOf("</section>");
    const scrollStart = androidHtml.indexOf('<main data-scroll="true">');
    const scrollEnd = androidHtml.indexOf("</main>");
    const emailIdx = androidHtml.indexOf('aria-label="Email"');

    expect(kavStart).toBeGreaterThan(-1);
    expect(scrollStart).toBeGreaterThan(kavStart);
    expect(emailIdx).toBeGreaterThan(scrollStart);
    expect(emailIdx).toBeLessThan(scrollEnd);
    expect(scrollEnd).toBeLessThan(kavEnd);

    platformRef.OS = "ios";
    const iosHtml = renderToStaticMarkup(createElement(SettingsScreen, {}));
    expect(iosHtml).toContain(
      '<section data-kav="true" data-behavior="padding" data-keyboard-vertical-offset="47">',
    );
  });
});
