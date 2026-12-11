import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    useEffect: (effect: () => unknown) => {
      effect();
    },
  };
});

const { pushMock, backMock, openSettingsMock, voicesMock, alertMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  backMock: vi.fn(),
  openSettingsMock: vi.fn(async () => {}),
  voicesMock: vi.fn(async () => [{ identifier: "hi", name: "Lekha", language: "hi-IN" }]),
  alertMock: vi.fn(),
}));
const pressables: Array<{ label: string; text: string; onPress?: (() => void) | undefined }> = [];
const inputs: Array<{
  label: string;
  value?: string | undefined;
  onChangeText?: ((t: string) => void) | undefined;
  textContentType?: string | undefined;
  autoComplete?: string | undefined;
}> = [];

vi.mock("expo-speech", () => ({ getAvailableVoicesAsync: voicesMock }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: pushMock, back: backMock }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("react-native", () => ({
  Alert: { alert: alertMock },
  Linking: { openSettings: openSettingsMock },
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
    textContentType?: string;
    autoComplete?: string;
  }) => {
    inputs.push({
      label: p.accessibilityLabel ?? "",
      value: p.value,
      onChangeText: p.onChangeText,
      textContentType: p.textContentType,
      autoComplete: p.autoComplete,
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

import { SettingsScreen } from "../src/components/SettingsScreen.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";

const flush = () => new Promise((r) => setTimeout(r, 0));
const render = (el: ReactNode) => {
  cursor = 0;
  pressables.length = 0;
  inputs.length = 0;
  return renderToStaticMarkup(createElement(SnapshotProvider, null, el));
};

describe("PR 15 Settings & About", () => {
  const origFetch = globalThis.fetch;
  const fetchSpy = vi.fn();

  beforeEach(() => {
    slots.length = 0;
    fetchSpy.mockReset();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    voicesMock.mockResolvedValue([{ identifier: "hi", name: "Lekha", language: "hi-IN" }]);
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("shows Hindi voice notice once in Settings, keeps profile on phone, and never calls fetch", async () => {
    voicesMock.mockResolvedValue([{ identifier: "en", name: "Sam", language: "en-US" }]);
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SettingsScreen, { store }));
    await flush();
    const html1 = render(createElement(SettingsScreen, { store }));
    expect(html1).toContain("Hindi voice: not installed — open phone settings");
    expect(html1).toContain("Offline dictionary ready.");
    expect(html1).not.toContain("Clear profile");

    inputs.find((i) => i.label === "Name")?.onChangeText?.("Ravi K.");
    render(createElement(SettingsScreen, { store }));
    inputs.find((i) => i.label === "Email")?.onChangeText?.("ravi@example.com");
    const htmlWithProfile = render(createElement(SettingsScreen, { store }));
    expect(htmlWithProfile).toContain("Clear profile");
    expect(inputs.find((i) => i.label === "Name")?.textContentType).toBe("name");
    expect(inputs.find((i) => i.label === "Email")?.textContentType).toBe("emailAddress");
    await flush();
    expect(await store.getProfile()).toEqual({ name: "Ravi K.", email: "ravi@example.com" });

    pressables.find((p) => p.text === "Clear profile")?.onPress?.();
    await flush();
    expect(await store.getProfile()).toEqual({ name: "", email: "" });
    expect(fetchSpy).not.toHaveBeenCalled();

    slots.length = 0;
    render(createElement(SettingsScreen, { store }));
    await flush();
    expect(render(createElement(SettingsScreen, { store }))).not.toContain(
      "Hindi voice: not installed — open phone settings",
    );
  });
});
