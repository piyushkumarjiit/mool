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
vi.mock("react-native", () => ({
  View: (p: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement("div", { "aria-label": p.accessibilityLabel }, p.children),
  ActivityIndicator: () => createElement("progress", null),
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../assets/fonts/NotoSansDevanagari-Bold.ttf", () => ({ default: 1 }));
vi.mock("../assets/fonts/NotoSansDevanagari-Regular.ttf", () => ({ default: 2 }));
vi.mock("../assets/fonts/NotoSansDevanagari-SemiBold.ttf", () => ({ default: 3 }));

import RootLayout from "../src/app/_layout.js";

describe("RootLayout first frame", () => {
  it("shows a loading indicator instead of a blank screen while the snapshot decodes", () => {
    const html = renderToStaticMarkup(createElement(RootLayout));
    expect(html).toBe('<div aria-label="Loading dictionary"><progress></progress></div>');
  });
});
