import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStorage, createLocalStore } from "../src/store/localStore.js";
import { LIGHT_COLORS, getTheme } from "../src/theme/tokens.js";

const slots: unknown[] = [];
const cleanups: Array<() => void> = [];
let cursor = 0;
const resetHooks = () => {
  while (cleanups.length) cleanups.pop()?.();
  slots.length = 0;
};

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
    lazy: (factory: () => Promise<{ default: (p: Record<string, unknown>) => ReactNode }>) => {
      let Comp: ((p: Record<string, unknown>) => ReactNode) | null = null;
      const promise = factory().then((m) => {
        Comp = m.default;
      });
      return (props: Record<string, unknown>) => {
        if (!Comp) throw promise;
        return Comp(props);
      };
    },
    useEffect: (effect: () => unknown, deps?: unknown[]) => {
      const i = cursor++;
      const prevDeps = slots[i] as unknown[] | undefined;
      const changed =
        !deps ||
        !prevDeps ||
        deps.length !== prevDeps.length ||
        deps.some((d, idx) => !Object.is(d, prevDeps[idx]));
      slots[i] = deps;
      if (changed) {
        const cleanup = effect();
        if (typeof cleanup === "function") cleanups.push(cleanup as () => void);
      }
    },
  };
});

const { pressables, inputs, postedPayloads, fetchMock } = vi.hoisted(() => ({
  pressables: [] as Array<{
    label: string;
    disabled?: boolean | undefined;
    onPress?: (() => void) | undefined;
  }>,
  inputs: [] as Array<{
    label: string;
    value?: string | undefined;
    placeholder?: string | undefined;
    maxLength?: number | undefined;
    onChangeText?: ((text: string) => void) | undefined;
  }>,
  postedPayloads: [] as Array<Record<string, unknown>>,
  fetchMock: vi.fn<typeof fetch>(),
}));

vi.mock("react-native", () => {
  const textOf = (node: ReactNode): string => {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(" ");
    if (typeof node === "object" && "props" in node) {
      return textOf((node as { props?: { children?: ReactNode } }).props?.children);
    }
    return "";
  };
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    Alert: { alert: () => {} },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Image: (p: { accessibilityLabel?: string }) =>
      createElement("img", { alt: p.accessibilityLabel ?? "" }),
    PixelRatio: { getFontScale: () => 1 },
    Keyboard: {
      addListener: () => ({ remove: () => {} }),
      dismiss: () => {},
    },
    KeyboardAvoidingView: (p: { children?: ReactNode }) =>
      createElement("div", { "data-kav": "true" }, p.children),
    Linking: { openURL: () => Promise.resolve() },
    Modal: (p: { visible?: boolean; children?: ReactNode }) =>
      p.visible ? createElement("div", { "data-modal": "true" }, p.children) : null,
    Platform: { OS: "android" },
    Pressable: (p: {
      accessibilityLabel?: string;
      disabled?: boolean;
      onPress?: () => void;
      children?: ReactNode;
    }) => {
      const text = textOf(p.children).trim();
      pressables.push({
        label: p.accessibilityLabel ?? text,
        disabled: p.disabled,
        onPress: p.onPress,
      });
      return createElement(
        "button",
        { "aria-label": p.accessibilityLabel ?? text, disabled: p.disabled },
        p.children,
      );
    },
    ScrollView: (p: { children?: ReactNode }) =>
      createElement("div", { "data-scroll": "true" }, p.children),
    StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles },
    Switch: (p: { accessibilityLabel?: string; value?: boolean }) =>
      createElement("input", {
        type: "checkbox",
        "aria-label": p.accessibilityLabel,
        checked: p.value,
        readOnly: true,
      }),
    Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
    TextInput: (p: {
      accessibilityLabel?: string;
      value?: string;
      placeholder?: string;
      maxLength?: number;
      onChangeText?: (text: string) => void;
    }) => {
      inputs.push({
        label: p.accessibilityLabel ?? "",
        value: p.value,
        placeholder: p.placeholder,
        maxLength: p.maxLength,
        onChangeText: p.onChangeText,
      });
      return createElement("input", {
        "aria-label": p.accessibilityLabel,
        placeholder: p.placeholder,
        value: p.value ?? "",
        readOnly: true,
      });
    },
    View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 16, left: 0 }),
}));

vi.mock("expo-router", () => ({
  useFocusEffect: (cb: () => void) => cb(),
  useRouter: () => ({ push: () => {} }),
}));

vi.mock("expo-speech", () => ({
  getAvailableVoicesAsync: () => Promise.resolve([]),
  stop: vi.fn(async () => {}),
}));

vi.mock("../src/theme/PreferencesContext.js", () => ({
  usePreferences: () => ({
    theme: { ...getTheme("light"), colors: LIGHT_COLORS },
    themePreference: "light",
    showTransliteration: true,
    hydrated: true,
    setThemePreference: () => {},
    setShowTransliteration: () => {},
  }),
}));

vi.mock("../src/snapshot/SnapshotContext.js", () => ({
  useSnapshot: () => ({
    version: 42,
    entries: [],
    checkForUpdates: async () => ({ status: "up-to-date" }),
  }),
}));

vi.mock("../src/review/reviewerAuth.js", () => ({
  DEFAULT_RELAY_URL: "https://relay.test",
  consumeAccessEndedNoticePending: () => false,
  loadReviewerSession: async () => null,
  signOutReviewer: async () => {},
  verifyReviewerSession: async () => ({ ok: true }),
}));

import {
  ProblemSheet,
  SUPPORT_EMAIL,
  type ProblemSheetProps,
} from "../src/components/ProblemSheet.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
import { flushFeedbackQueue } from "../src/feedback/feedbackApi.js";

const renderProblemSheet = (props: ProblemSheetProps): string => {
  cursor = 0;
  pressables.length = 0;
  inputs.length = 0;
  return renderToStaticMarkup(createElement(ProblemSheet, props));
};

const renderSettings = (
  store: ReturnType<typeof createLocalStore>,
  relayOpts?: { fetchFn?: typeof fetch },
): string => {
  cursor = 0;
  pressables.length = 0;
  inputs.length = 0;
  return renderToStaticMarkup(createElement(SettingsScreen, { store, relayOpts }));
};

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

describe("ProblemSheet and SettingsScreen Report a problem", () => {
  beforeEach(() => {
    resetHooks();
    postedPayloads.length = 0;
    fetchMock.mockReset();
  });

  it("opens ProblemSheet from the Report a problem row above Privacy policy in SettingsScreen", async () => {
    const store = createLocalStore(new MemoryStorage());
    const closedHtml = renderSettings(store);
    expect(closedHtml.indexOf("Report a problem")).toBeGreaterThan(-1);
    expect(closedHtml.indexOf("Report a problem")).toBeLessThan(
      closedHtml.indexOf("Privacy policy"),
    );
    expect(closedHtml).not.toContain('data-modal="true"');

    const row = pressables.find((p) => p.label.startsWith("Report a problem"));
    expect(row).toBeDefined();
    row?.onPress?.();

    renderSettings(store);
    await flushMicrotasks();
    const openHtml = renderSettings(store);
    expect(openHtml).toContain('data-modal="true"');
    expect(openHtml).toContain("This will be sent");
  });

  it("shows every non-empty posted value on screen first and sends no name or email even with a saved profile", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.setProfile({ name: "Asha Sharma", email: "asha@example.com" });

    fetchMock.mockImplementation(async (_url, init) => {
      postedPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: "feedback:9" }), { status: 202 });
    });

    const props: ProblemSheetProps = {
      visible: true,
      onClose: () => {},
      snapshotVersion: 42,
      clientOpts: { store, fetchFn: fetchMock, relayUrl: "https://relay.test" },
    };

    renderProblemSheet(props);
    inputs.find((i) => i.label === "What went wrong")?.onChangeText?.("Search freezes on Hindi");

    const previewHtml = renderProblemSheet(props);
    expect(previewHtml).toContain("This will be sent");

    pressables.find((p) => p.label === "Send report")?.onPress?.();
    await flushMicrotasks();

    expect(postedPayloads).toHaveLength(1);
    const posted = postedPayloads[0]!;
    expect(posted.name).toBeNull();
    expect(posted.email).toBeNull();
    expect(posted.entry_id).toBeNull();
    expect(posted.sense_id).toBeNull();
    expect(posted.reason).toBe("app_problem");
    expect(posted.headword).toBe("Mool app");

    for (const [key, val] of Object.entries(posted)) {
      if (key === "v") continue;
      if (val != null && String(val).length > 0) {
        expect(previewHtml).toContain(String(val));
      }
    }

    const sentHtml = renderProblemSheet(props);
    expect(sentHtml).toContain("Report sent");
  });

  it("blocks empty or whitespace-only text without calling fetch", async () => {
    const store = createLocalStore(new MemoryStorage());
    fetchMock.mockImplementation(async () => new Response("{}", { status: 202 }));

    const props: ProblemSheetProps = {
      visible: true,
      onClose: () => {},
      clientOpts: { store, fetchFn: fetchMock, relayUrl: "https://relay.test" },
    };

    renderProblemSheet(props);
    inputs.find((i) => i.label === "What went wrong")?.onChangeText?.("   ");
    renderProblemSheet(props);
    pressables.find((p) => p.label === "Send report")?.onPress?.();
    await flushMicrotasks();

    expect(fetchMock).not.toHaveBeenCalled();
    const errHtml = renderProblemSheet(props);
    expect(errHtml).toContain("Please describe what went wrong.");
  });

  it("queues offline reports locally and sends them once when flushed online", async () => {
    const store = createLocalStore(new MemoryStorage());
    let online = false;
    fetchMock.mockImplementation(async (_url, init) => {
      if (!online) throw new TypeError("Network request failed");
      postedPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: "feedback:10" }), { status: 202 });
    });

    const props: ProblemSheetProps = {
      visible: true,
      onClose: () => {},
      snapshotVersion: 42,
      clientOpts: { store, fetchFn: fetchMock, relayUrl: "https://relay.test" },
    };

    renderProblemSheet(props);
    inputs.find((i) => i.label === "What went wrong")?.onChangeText?.("Offline bug report");
    renderProblemSheet(props);
    pressables.find((p) => p.label === "Send report")?.onPress?.();
    await flushMicrotasks();

    const offlineHtml = renderProblemSheet(props);
    expect(offlineHtml).toContain("Saved for later");
    expect(await store.getFeedbackQueue()).toHaveLength(1);

    online = true;
    const flushed = await flushFeedbackQueue({
      store,
      fetchFn: fetchMock,
      relayUrl: "https://relay.test",
    });
    expect(flushed).toEqual({ sent: 1, dropped: 0, remaining: 0 });
    expect(postedPayloads).toHaveLength(1);
    expect(postedPayloads[0]?.fix).toBe("Offline bug report");
  });

  it("renders the hint without 'write to ...' when SUPPORT_EMAIL is empty, and includes it when set", () => {
    expect(SUPPORT_EMAIL).toBe("");

    const withoutEmailHtml = renderProblemSheet({
      visible: true,
      onClose: () => {},
    });
    expect(withoutEmailHtml).toContain(
      "Please don&#x27;t include names, phone numbers or other private details. We can&#x27;t reply here.",
    );
    expect(withoutEmailHtml).not.toContain("write to ");

    resetHooks();
    const withEmailHtml = renderProblemSheet({
      visible: true,
      onClose: () => {},
      supportEmail: "support@example.com",
    });
    expect(withEmailHtml).toContain(
      "Please don&#x27;t include names, phone numbers or other private details. We can&#x27;t reply here; write to support@example.com for a reply.",
    );
  });

  it("shows non-offline saved copy when saving for later after a server error", async () => {
    const store = createLocalStore(new MemoryStorage());
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 }),
    );

    const props: ProblemSheetProps = {
      visible: true,
      onClose: () => {},
      snapshotVersion: 42,
      clientOpts: { store, fetchFn: fetchMock, relayUrl: "https://relay.test" },
    };

    renderProblemSheet(props);
    inputs.find((i) => i.label === "What went wrong")?.onChangeText?.("Server error test");
    renderProblemSheet(props);
    pressables.find((p) => p.label === "Send report")?.onPress?.();
    await flushMicrotasks();

    const errHtml = renderProblemSheet(props);
    expect(errHtml).toContain("Save to send later");

    pressables.find((p) => p.label === "Save to send later")?.onPress?.();
    await flushMicrotasks();

    const savedHtml = renderProblemSheet(props);
    expect(savedHtml).toContain("Saved for later");
    expect(savedHtml).toContain("Saved · Queued");
    expect(savedHtml).toContain("Saved to send later.");
    expect(savedHtml).not.toContain("Offline · Queued");
    expect(savedHtml).not.toContain("You’re offline right now.");
    expect(await store.getFeedbackQueue()).toHaveLength(1);
  });

  it("blocks messages over 500 characters via shared validation without calling fetch", async () => {
    const store = createLocalStore(new MemoryStorage());
    fetchMock.mockImplementation(async () => new Response("{}", { status: 202 }));

    const props: ProblemSheetProps = {
      visible: true,
      onClose: () => {},
      clientOpts: { store, fetchFn: fetchMock, relayUrl: "https://relay.test" },
    };

    renderProblemSheet(props);
    inputs.find((i) => i.label === "What went wrong")?.onChangeText?.("a".repeat(501));
    renderProblemSheet(props);
    pressables.find((p) => p.label === "Send report")?.onPress?.();
    await flushMicrotasks();

    expect(fetchMock).not.toHaveBeenCalled();
    const errHtml = renderProblemSheet(props);
    expect(errHtml).toContain("Details must be 500 characters or fewer.");
  });
});
