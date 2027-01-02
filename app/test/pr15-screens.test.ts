import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../assets/snapshot/fixture.json" with { type: "json" };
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

const {
  pushMock,
  backMock,
  openSettingsMock,
  openUrlMock,
  sendIntentMock,
  platform,
  voicesMock,
  alertMock,
} = vi.hoisted(() => ({
  pushMock: vi.fn(),
  backMock: vi.fn(),
  openSettingsMock: vi.fn(async () => {}),
  openUrlMock: vi.fn(async () => true),
  sendIntentMock: vi.fn<(action: string) => Promise<void>>(async () => {}),
  platform: { OS: "android" as "android" | "ios" },
  voicesMock: vi.fn(async () => [{ identifier: "hi", name: "Lekha", language: "hi-IN" }]),
  alertMock: vi.fn(),
}));
const pressables: Array<{
  label: string;
  text: string;
  role?: string | undefined;
  onPress?: (() => void) | undefined;
}> = [];
const inputs: Array<{
  label: string;
  value?: string | undefined;
  onChangeText?: ((t: string) => void) | undefined;
  textContentType?: string | undefined;
  autoComplete?: string | undefined;
}> = [];

vi.mock("expo-speech", () => ({
  getAvailableVoicesAsync: voicesMock,
  stop: vi.fn(async () => {}),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useFocusEffect: (effect: () => unknown) => effect(),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("expo-file-system", () => import("./fakeFileSystem.js"));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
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
  Linking: { openSettings: openSettingsMock, openURL: openUrlMock, sendIntent: sendIntentMock },
  Platform: platform,
  StyleSheet: { create: <T>(x: T) => x },
  useColorScheme: () => "light",
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  KeyboardAvoidingView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Text: (p: { children?: ReactNode; accessibilityRole?: string }) =>
    createElement("span", { "data-role": p.accessibilityRole }, p.children),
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
  Pressable: (p: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    onPress?: () => void;
  }) => {
    const html = renderToStaticMarkup(createElement("span", null, p.children));
    const text = html.replace(/<[^>]+>/g, "");
    pressables.push({
      label: p.accessibilityLabel ?? "",
      text,
      role: p.accessibilityRole,
      onPress: p.onPress,
    });
    return createElement(
      "button",
      { "aria-label": p.accessibilityLabel || text, "data-role": p.accessibilityRole },
      p.children,
    );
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
    platform.OS = "android";
    openSettingsMock.mockClear();
    openUrlMock.mockClear();
    sendIntentMock.mockReset();
    sendIntentMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.useRealTimers();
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

  it("shows and marks the Hindi voice notice only after the re-probe is also empty", async () => {
    vi.useFakeTimers();
    voicesMock.mockResolvedValue([]);
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SettingsScreen, { store }));
    await vi.advanceTimersByTimeAsync(0);
    expect(await store.hasSeenHindiVoiceNotice()).toBe(false);
    expect(render(createElement(SettingsScreen, { store }))).not.toContain(
      "Hindi voice: not installed",
    );
    await vi.advanceTimersByTimeAsync(2000);
    const html = render(createElement(SettingsScreen, { store }));
    expect(html).toContain("Hindi voice: not installed — open phone settings");
    expect(await store.hasSeenHindiVoiceNotice()).toBe(true);
  });

  it("treats a voice lookup error as unknown: no notice and not marked", async () => {
    voicesMock.mockRejectedValue(new Error("tts unavailable"));
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SettingsScreen, { store }));
    await flush();
    const html = render(createElement(SettingsScreen, { store }));
    expect(html).not.toContain("Hindi voice: not installed");
    expect(await store.hasSeenHindiVoiceNotice()).toBe(false);
  });

  it("opens Android text-to-speech settings, falling back to app settings", async () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SettingsScreen, { store }));
    pressables.find((p) => p.text.startsWith("Hindi voice"))?.onPress?.();
    await flush();
    expect(sendIntentMock).toHaveBeenCalledWith("com.android.settings.TTS_SETTINGS");
    expect(openSettingsMock).not.toHaveBeenCalled();

    sendIntentMock.mockRejectedValueOnce(new Error("no activity"));
    pressables.find((p) => p.text.startsWith("Hindi voice"))?.onPress?.();
    await flush();
    expect(openSettingsMock).toHaveBeenCalledTimes(1);
  });

  it("on iOS opens Settings and names the Spoken Content path in the notice", async () => {
    platform.OS = "ios";
    voicesMock.mockResolvedValue([{ identifier: "en", name: "Sam", language: "en-US" }]);
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SettingsScreen, { store }));
    await flush();
    const html = render(createElement(SettingsScreen, { store }));
    expect(html).toContain("Settings › Accessibility › Spoken Content");
    pressables.find((p) => p.text.startsWith("Hindi voice: not installed"))?.onPress?.();
    await flush();
    expect(sendIntentMock).not.toHaveBeenCalled();
    expect(openSettingsMock).toHaveBeenCalledTimes(1);
  });

  it("saves each valid profile field and drops a replaced value the user made invalid", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.setProfile({ name: "Ravi", email: "old@example.com" });
    render(createElement(SettingsScreen, { store }));
    await flush();
    render(createElement(SettingsScreen, { store }));
    await flush();
    inputs.find((i) => i.label === "Email")?.onChangeText?.("new@x");
    const html = render(createElement(SettingsScreen, { store }));
    expect(html).toContain("Enter a valid email address or leave it blank.");
    await flush();
    expect(await store.getProfile()).toEqual({ name: "Ravi", email: "" });

    inputs.find((i) => i.label === "Name")?.onChangeText?.("Asha");
    render(createElement(SettingsScreen, { store }));
    await flush();
    expect(await store.getProfile()).toEqual({ name: "Asha", email: "" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Check for updates row runs real check on demand and shows the result", async () => {
    const store = createLocalStore(new MemoryStorage());
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 304 }));
    render(createElement(SettingsScreen, { store }));
    pressables.find((p) => p.text.startsWith("Check for updates"))?.onPress?.();
    await flush();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(render(createElement(SettingsScreen, { store }))).toContain(
      `Up to date (version ${fixture.version}).`,
    );

    fetchSpy.mockRejectedValueOnce(new TypeError("Network request failed"));
    pressables.find((p) => p.text.startsWith("Check for updates"))?.onPress?.();
    await flush();
    expect(render(createElement(SettingsScreen, { store }))).toContain(
      "Offline — couldn’t check for updates.",
    );
  });

  it("toggles inline About Mool & attribution panel with CSTT, IIT Bombay, and Wiktionary credits", () => {
    const store = createLocalStore(new MemoryStorage());
    const collapsed = render(createElement(SettingsScreen, { store }));
    expect(collapsed).toContain("About Mool &amp; attribution");
    expect(collapsed).toContain("Licences");
    expect(collapsed).toContain("CC BY-SA 4.0 · Apache-2.0");
    expect(collapsed).not.toContain("Mool by Caldvik");
    expect(collapsed).not.toContain("Commission for Scientific and Technical Terminology");
    expect(collapsed).not.toContain("Initial entries are AI-drafted");
    expect(pressables.some((p) => p.text.startsWith("Licences"))).toBe(true);

    pressables.find((p) => p.text.startsWith("About Mool"))?.onPress?.();
    const expanded = render(createElement(SettingsScreen, { store }));
    expect(expanded).toContain("Mool by Caldvik");
    expect(expanded).toContain("Initial entries are AI-drafted");
    expect(expanded).toContain("Commission for Scientific and Technical Terminology (CSTT)");
    expect(expanded).toContain("Center for Indian Language Technology (CFILT), IIT Bombay");
    expect(expanded).toContain("Wiktionary / Kaikki.org");
    expect(expanded).toContain("Neither institution endorses Mool’s entries.");

    pressables.find((p) => p.text.startsWith("About Mool"))?.onPress?.();
    const recollapsed = render(createElement(SettingsScreen, { store }));
    expect(recollapsed).not.toContain("Commission for Scientific and Technical Terminology");
  });

  it("toggles inline Licences panel with Apache-2.0 / NOTICE info and opens licence URLs", () => {
    const store = createLocalStore(new MemoryStorage());
    const collapsed = render(createElement(SettingsScreen, { store }));
    expect(collapsed).not.toContain("View CC BY-SA 4.0 licence");
    expect(collapsed).not.toContain("NOTICE in the repository");

    pressables.find((p) => p.text.startsWith("Licences"))?.onPress?.();
    const expanded = render(createElement(SettingsScreen, { store }));
    expect(expanded).toContain("Apache License, Version 2.0");
    expect(expanded).toContain("NOTICE in the repository");
    expect(expanded).toContain("View CC BY-SA 4.0 licence");
    expect(expanded).toContain("View Apache-2.0 licence");

    pressables.find((p) => p.text === "View CC BY-SA 4.0 licence")?.onPress?.();
    expect(openUrlMock).toHaveBeenCalledWith("https://creativecommons.org/licenses/by-sa/4.0/");

    pressables.find((p) => p.text === "View Apache-2.0 licence")?.onPress?.();
    expect(openUrlMock).toHaveBeenCalledWith("https://www.apache.org/licenses/LICENSE-2.0");
  });

  it("displays dynamic app version, opens Privacy policy URL, and omits Fill from my phone", () => {
    const store = createLocalStore(new MemoryStorage());
    const html = render(createElement(SettingsScreen, { store }));
    expect(html).toContain("v0.1.0 · open source");
    expect(html).not.toContain("Fill from my phone");
    expect(html).toContain("Privacy policy");

    pressables.find((p) => p.text.startsWith("Privacy policy"))?.onPress?.();
    expect(openUrlMock).toHaveBeenCalledWith("https://caldvik.com/products/mool/privacy");
  });

  it("exposes header roles, tab roles, and CSTT attestation explanation in Settings", async () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SettingsScreen, { store }));
    await flush();
    const html = render(createElement(SettingsScreen, { store }));
    for (const heading of [
      "Settings",
      "Appearance",
      "Reading",
      "Dictionary",
      "History &amp; saved words",
      "Your profile (optional)",
      "About",
    ]) {
      expect(html).toContain(`data-role="header">${heading}</span>`);
    }
    for (const tab of ["System", "Light", "Dark", "Normal", "Large", "Extra Large"]) {
      expect(html).toContain(`aria-label="${tab}" data-role="tab"`);
      expect(pressables.find((p) => p.label === tab)?.role).toBe("tab");
    }

    pressables.find((p) => p.text.startsWith("About Mool"))?.onPress?.();
    const expanded = render(createElement(SettingsScreen, { store }));
    expect(expanded).toContain(
      "Words marked CSTT standard are attested by the Commission for Scientific and Technical Terminology.",
    );
  });
});
