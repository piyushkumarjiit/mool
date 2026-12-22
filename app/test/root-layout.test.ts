import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("expo-font", () => ({ useFonts: () => [true, null] }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-router", () => ({
  Stack: Object.assign((p: { children?: ReactNode }) => createElement("main", null, p.children), {
    Screen: () => null,
  }),
}));
let colorScheme: "light" | "dark" = "light";
let lastViewStyle: Record<string, unknown> | undefined;
let lastIndicatorColor: string | undefined;

vi.mock("react-native", () => ({
  View: (p: {
    children?: ReactNode;
    accessibilityLabel?: string;
    style?: Record<string, unknown>;
  }) => {
    lastViewStyle = p.style;
    return createElement("div", { "aria-label": p.accessibilityLabel }, p.children);
  },
  ActivityIndicator: (p: { color?: string }) => {
    lastIndicatorColor = p.color;
    return createElement("progress", null);
  },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => colorScheme,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../assets/fonts/NotoSansDevanagari-Bold.ttf", () => ({ default: 1 }));
vi.mock("../assets/fonts/NotoSansDevanagari-Regular.ttf", () => ({ default: 2 }));
vi.mock("../assets/fonts/NotoSansDevanagari-SemiBold.ttf", () => ({ default: 3 }));

import RootLayout from "../src/app/_layout.js";
import { DARK_COLORS, LIGHT_COLORS } from "../src/theme/tokens.js";

describe("RootLayout first frame", () => {
  it("shows a loading indicator instead of a blank screen while the snapshot decodes", () => {
    colorScheme = "light";
    const html = renderToStaticMarkup(createElement(RootLayout));
    expect(html).toBe('<div aria-label="Loading dictionary"><progress></progress></div>');
  });

  it("uses LIGHT_COLORS.bg in light mode and DARK_COLORS.bg in dark mode on the loading view", () => {
    colorScheme = "light";
    renderToStaticMarkup(createElement(RootLayout));
    expect(lastViewStyle?.backgroundColor).toBe(LIGHT_COLORS.bg);
    expect(lastIndicatorColor).toBe(LIGHT_COLORS.primary);

    colorScheme = "dark";
    renderToStaticMarkup(createElement(RootLayout));
    expect(lastViewStyle?.backgroundColor).toBe(DARK_COLORS.bg);
    expect(lastIndicatorColor).toBe(DARK_COLORS.primary);
  });
});
