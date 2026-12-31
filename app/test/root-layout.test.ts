import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const splashMock = vi.hoisted(() => ({
  preventAutoHideAsync: vi.fn(async () => true),
  hideAsync: vi.fn(async () => true),
}));

vi.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: splashMock.preventAutoHideAsync,
  hideAsync: splashMock.hideAsync,
}));
vi.mock("expo-font", () => ({ useFonts: () => [true, null] }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-router", () => ({
  Stack: Object.assign((p: { children?: ReactNode }) => createElement("main", null, p.children), {
    Screen: () => null,
  }),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));

vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => "light",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../assets/fonts/NotoSansDevanagari-Bold.ttf", () => ({ default: 1 }));
vi.mock("../assets/fonts/NotoSansDevanagari-Regular.ttf", () => ({ default: 2 }));
vi.mock("../assets/fonts/NotoSansDevanagari-SemiBold.ttf", () => ({ default: 3 }));

import { DARK_COLORS, LIGHT_COLORS } from "../src/theme/tokens.js";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

beforeEach(() => {
  splashMock.hideAsync.mockClear();
});

describe("RootLayout splash screen", () => {
  it("keeps the native splash screen visible on initial render without a bare spinner", async () => {
    vi.resetModules();
    splashMock.preventAutoHideAsync.mockClear();
    const { default: FreshRootLayout } = await import("../src/app/_layout.js");
    expect(splashMock.preventAutoHideAsync).toHaveBeenCalledTimes(1);
    const html = renderToStaticMarkup(createElement(FreshRootLayout));
    expect(html).toBe("");
    expect(splashMock.hideAsync).not.toHaveBeenCalled();
  });

  it("configures expo-splash-screen in app.json with existing icon and theme backgrounds", () => {
    const appJson = JSON.parse(readFileSync(resolve(APP_ROOT, "app.json"), "utf8")) as {
      expo: { plugins: unknown[] };
    };
    const splashPlugin = appJson.expo.plugins.find(
      (
        p,
      ): p is [
        string,
        { image: string; backgroundColor: string; dark: { backgroundColor: string } },
      ] => Array.isArray(p) && p[0] === "expo-splash-screen",
    );
    expect(splashPlugin).toBeDefined();
    expect(splashPlugin![1].image).toBe("./assets/icon.png");
    expect(splashPlugin![1].backgroundColor).toBe(LIGHT_COLORS.bg);
    expect(splashPlugin![1].dark.backgroundColor).toBe(DARK_COLORS.bg);
  });
});
