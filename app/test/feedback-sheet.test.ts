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

type KeyboardListener = () => void;

const {
  keyboardListeners,
  keyboardDismissMock,
  modalPropsHistory,
  kavPropsHistory,
  scrollViewPropsHistory,
  viewStyles,
  pressables,
  inputs,
  switches,
  submitFeedbackMock,
  saveFeedbackForLaterMock,
  redirectHistory,
} = vi.hoisted(() => ({
  keyboardListeners: new Map<string, Set<() => void>>(),
  keyboardDismissMock: vi.fn(),
  modalPropsHistory: [] as Array<{
    visible?: boolean | undefined;
    onRequestClose?: (() => void) | undefined;
  }>,
  kavPropsHistory: [] as Array<{ behavior?: string | undefined }>,
  scrollViewPropsHistory: [] as Array<{ keyboardShouldPersistTaps?: string | undefined }>,
  viewStyles: [] as Array<unknown>,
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
  switches: [] as Array<{
    label: string;
    value?: boolean | undefined;
    onValueChange?: ((v: boolean) => void) | undefined;
  }>,
  submitFeedbackMock: vi.fn(),
  saveFeedbackForLaterMock: vi.fn(),
  redirectHistory: [] as Array<{ href: string }>,
}));

const emitKeyboard = (eventName: string) => {
  const listeners = keyboardListeners.get(eventName);
  if (!listeners) return;
  for (const cb of listeners) cb();
};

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
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Image: (p: { accessibilityLabel?: string }) =>
      createElement("img", { alt: p.accessibilityLabel ?? "" }),
    PixelRatio: { getFontScale: () => 1 },
    Keyboard: {
      addListener: (eventName: string, cb: KeyboardListener) => {
        let set = keyboardListeners.get(eventName);
        if (!set) {
          set = new Set();
          keyboardListeners.set(eventName, set);
        }
        set.add(cb);
        return {
          remove: () => {
            set?.delete(cb);
          },
        };
      },
      dismiss: keyboardDismissMock,
    },
    KeyboardAvoidingView: (p: { behavior?: string; style?: unknown; children?: ReactNode }) => {
      kavPropsHistory.push({ behavior: p.behavior });
      return createElement("div", { "data-kav": p.behavior }, p.children);
    },
    Modal: (p: { visible?: boolean; onRequestClose?: () => void; children?: ReactNode }) => {
      modalPropsHistory.push({ visible: p.visible, onRequestClose: p.onRequestClose });
      return p.visible ? createElement("div", { "data-modal": "true" }, p.children) : null;
    },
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
    ScrollView: (p: { keyboardShouldPersistTaps?: string; children?: ReactNode }) => {
      scrollViewPropsHistory.push({ keyboardShouldPersistTaps: p.keyboardShouldPersistTaps });
      return createElement("div", { "data-scroll": "true" }, p.children);
    },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(styles: T) => styles,
      absoluteFillObject: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    },
    Switch: (p: {
      accessibilityLabel?: string;
      value?: boolean;
      onValueChange?: (v: boolean) => void;
    }) => {
      switches.push({
        label: p.accessibilityLabel ?? "",
        value: p.value,
        onValueChange: p.onValueChange,
      });
      return createElement("input", {
        type: "checkbox",
        "aria-label": p.accessibilityLabel,
        checked: p.value,
        readOnly: true,
      });
    },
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
    View: (p: { style?: unknown; children?: ReactNode }) => {
      viewStyles.push(p.style);
      return createElement("div", null, p.children);
    },
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 16, left: 0 }),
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
  useSnapshot: () => ({ version: 42 }),
}));

vi.mock("../src/feedback/feedbackApi.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/feedback/feedbackApi.js")>();
  return {
    ...actual,
    submitFeedback: submitFeedbackMock,
    saveFeedbackForLater: saveFeedbackForLaterMock,
  };
});

vi.mock("expo-router", () => ({
  Redirect: (p: { href: string }) => {
    redirectHistory.push({ href: p.href });
    return createElement("div", { "data-redirect": p.href });
  },
}));

import FeedbackTestRoute, { isTestRouteEnabled } from "../src/app/feedback-test.js";
import { FeedbackSheet, type FeedbackSheetProps } from "../src/components/FeedbackSheet.js";

const renderSheet = (props: FeedbackSheetProps): string => {
  cursor = 0;
  modalPropsHistory.length = 0;
  kavPropsHistory.length = 0;
  scrollViewPropsHistory.length = 0;
  viewStyles.length = 0;
  pressables.length = 0;
  inputs.length = 0;
  switches.length = 0;
  return renderToStaticMarkup(createElement(FeedbackSheet, props));
};

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

const findPressable = (label: string) => {
  const match = pressables.find((p) => p.label === label);
  if (!match) throw new Error(`Missing pressable: ${label}`);
  return match;
};

const findInput = (label: string) => {
  const match = inputs.find((i) => i.label === label);
  if (!match) throw new Error(`Missing input: ${label}`);
  return match;
};

describe("FeedbackSheet", () => {
  beforeEach(() => {
    resetHooks();
    keyboardListeners.clear();
    keyboardDismissMock.mockClear();
    submitFeedbackMock.mockReset();
    saveFeedbackForLaterMock.mockReset();
    redirectHistory.length = 0;
  });

  it("uses KeyboardAvoidingView, ScrollView(handled), and safe-area padded footer", () => {
    const store = createLocalStore(new MemoryStorage());
    const html = renderSheet({
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      senseLabel: "Sense 1 (noun)",
      hindiDisplay: "चिकित्सालय",
      onClose: () => {},
      clientOpts: { store },
    });

    expect(kavPropsHistory.at(-1)?.behavior).toBe("height");
    expect(scrollViewPropsHistory.at(-1)?.keyboardShouldPersistTaps).toBe("handled");
    expect(html).toContain("Suggest a fix");
    expect(html).toContain("hospital");
    expect(html).toContain("Sense 1 (noun)");
    expect(html).toContain("चिकित्सालय");
    expect(html).toContain("Send feedback");

    const flatStyles = viewStyles.flat(Infinity).filter(Boolean) as Array<Record<string, unknown>>;
    expect(flatStyles.some((s) => s.paddingBottom === 24)).toBe(true);
  });

  it("renders all 6 reason chips and requires details when reason is other", async () => {
    const store = createLocalStore(new MemoryStorage());
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    const html = renderSheet(props);
    for (const label of [
      "Wrong Hindi word",
      "Spelling fix",
      "Gender fix",
      "Example sentence",
      "Better everyday word",
      "Other feedback",
    ]) {
      expect(html).toContain(label);
    }

    findPressable("Other feedback").onPress?.();
    const otherHtml = renderSheet(props);
    expect(otherHtml).toContain("Details (required)");

    await findPressable("Send feedback").onPress?.();
    const errHtml = renderSheet(props);
    expect(errHtml).toContain("Please describe what needs fixing.");
    expect(submitFeedbackMock).not.toHaveBeenCalled();
  });

  it("shows gender quick-pick pills when Gender fix is selected and populates fix", () => {
    const store = createLocalStore(new MemoryStorage());
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "water",
      headword: "water",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    renderSheet(props);
    findPressable("Gender fix").onPress?.();
    const genderHtml = renderSheet(props);
    expect(genderHtml).toContain("Masculine");
    expect(genderHtml).toContain("Feminine");
    expect(genderHtml).toContain("Both (m/f)");

    findPressable("Both (m/f)").onPress?.();
    renderSheet(props);
    expect(findInput("Suggested fix").value).toBe("m/f");
  });

  it("supports mode=new_word with Word and Hindi / note fields", async () => {
    const store = createLocalStore(new MemoryStorage());
    submitFeedbackMock.mockResolvedValue({
      ok: true,
      status: "sent",
      id: "feedback:1",
      clientRef: "ref-1",
    });

    const props: FeedbackSheetProps = {
      visible: true,
      mode: "new_word",
      initialHeadword: "stethoscope",
      onClose: () => {},
      clientOpts: { store },
    };

    const html = renderSheet(props);
    expect(html).toContain("Suggest a new word");
    expect(findInput("Word").value).toBe("stethoscope");

    findInput("Hindi / note").onChangeText?.("आला");
    renderSheet(props);
    await findPressable("Send feedback").onPress?.();

    expect(submitFeedbackMock).toHaveBeenCalledWith(
      expect.objectContaining({
        entry_id: null,
        sense_id: null,
        headword: "stethoscope",
        reason: "new_word",
        fix: "आला",
        snapshot: 42,
      }),
      expect.objectContaining({ store }),
    );
    const sentHtml = renderSheet(props);
    expect(sentHtml).toContain("Feedback sent");
    expect(sentHtml).toContain("Received");
  });

  it("uses language-neutral copy on the suggest-a-word sheet", () => {
    const store = createLocalStore(new MemoryStorage());
    const html = renderSheet({
      visible: true,
      mode: "new_word",
      initialHeadword: "छिपकली",
      onClose: () => {},
      clientOpts: { store },
    });
    expect(html).toContain("Requesting a word to add to Mool");
    expect(html).not.toContain("Requesting an English word");
    expect(html).toContain(">Word<");
    expect(html).not.toContain("English word");
  });

  it("loads saved profile and respects the Send anonymously toggle", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.setProfile({ name: "Asha Verma", email: "asha@example.com" });
    submitFeedbackMock.mockResolvedValue({
      ok: true,
      status: "sent",
      id: "feedback:2",
      clientRef: "ref-2",
    });

    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    renderSheet(props);
    await flushMicrotasks();
    const loadedHtml = renderSheet(props);
    expect(loadedHtml).toContain("Asha Verma · asha@example.com");

    const anonSwitch = switches.find((s) => s.label === "Send anonymously");
    expect(anonSwitch).toBeDefined();
    anonSwitch?.onValueChange?.(true);

    const anonHtml = renderSheet(props);
    expect(anonHtml).toContain("Sending anonymously");

    await findPressable("Send feedback").onPress?.();
    expect(submitFeedbackMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: null,
        email: null,
      }),
      expect.anything(),
    );
  });

  it("rejects domain-like inline name client-side before calling submitFeedback", async () => {
    const store = createLocalStore(new MemoryStorage());
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    renderSheet(props);
    findPressable("Add name or email").onPress?.();
    renderSheet(props);
    findInput("Name").onChangeText?.("asha.in");
    renderSheet(props);
    await findPressable("Send feedback").onPress?.();

    const errHtml = renderSheet(props);
    expect(errHtml).toContain("Name must be 50 characters or fewer and cannot contain links.");
    expect(submitFeedbackMock).not.toHaveBeenCalled();
  });

  it("renders offline-queued, 429 rate-limited, and 503 server-error states while preserving input", async () => {
    const store = createLocalStore(new MemoryStorage());
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    renderSheet(props);
    findInput("Suggested fix").onChangeText?.("chikitsaalay");
    renderSheet(props);

    // 429 rate limited
    submitFeedbackMock.mockResolvedValueOnce({
      ok: false,
      kind: "rate_limited",
      retryAfterSec: 45,
      clientRef: "ref-429",
      message: "Too many feedback submissions right now. Please try again later.",
    });
    await findPressable("Send feedback").onPress?.();
    const rateHtml = renderSheet(props);
    expect(rateHtml).toContain("Too many suggestions right now.");
    expect(rateHtml).toContain("45s");
    expect(findInput("Suggested fix").value).toBe("chikitsaalay");

    // 503 server error -> shows Try again + Save to send later
    submitFeedbackMock.mockResolvedValueOnce({
      ok: false,
      kind: "server_error",
      clientRef: "ref-503",
      message: "The feedback server is temporarily unavailable. Please try again.",
    });
    await findPressable("Send feedback").onPress?.();
    const serverHtml = renderSheet(props);
    expect(serverHtml).toContain("Couldn’t send feedback right now.");
    expect(serverHtml).toContain("Try again");
    expect(serverHtml).toContain("Save to send later");

    // Save to send later -> transitions to offline-queued state
    saveFeedbackForLaterMock.mockResolvedValueOnce({ client_ref: "ref-saved" });
    await findPressable("Save to send later").onPress?.();
    expect(saveFeedbackForLaterMock).toHaveBeenCalledTimes(1);
    const savedHtml = renderSheet(props);
    expect(savedHtml).toContain("Saved for later");
    expect(savedHtml).toContain("Offline · Queued");
  });

  it("renders offline outcome directly when submitFeedback returns offline", async () => {
    const store = createLocalStore(new MemoryStorage());
    submitFeedbackMock.mockResolvedValueOnce({
      ok: false,
      kind: "offline",
      queued: true,
      clientRef: "ref-off",
      message: "You’re offline. We saved your feedback and will send it automatically.",
    });

    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    renderSheet(props);
    await findPressable("Send feedback").onPress?.();
    const offlineHtml = renderSheet(props);
    expect(offlineHtml).toContain("Saved for later");
    expect(offlineHtml).toContain("Offline · Queued");
    expect(offlineHtml).toContain("Done");
  });

  it("dismisses keyboard before closing on Android Back press", () => {
    const store = createLocalStore(new MemoryStorage());
    const onClose = vi.fn();
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose,
      clientOpts: { store },
    };

    renderSheet(props);
    emitKeyboard("keyboardDidShow");
    renderSheet(props);
    modalPropsHistory.at(-1)?.onRequestClose?.();
    expect(keyboardDismissMock).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    emitKeyboard("keyboardDidHide");
    renderSheet(props);
    modalPropsHistory.at(-1)?.onRequestClose?.();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reuses one client_ref across retries and Save to send later, and rotates on reopen", async () => {
    const store = createLocalStore(new MemoryStorage());
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    renderSheet(props);
    submitFeedbackMock.mockResolvedValueOnce({
      ok: false,
      kind: "in_progress",
      clientRef: "ignored",
      message: "Already processing.",
    });
    await findPressable("Send feedback").onPress?.();
    const firstRef = submitFeedbackMock.mock.calls[0]?.[0]?.client_ref as string;
    expect(firstRef).toMatch(/^[0-9a-f-]{36}$/i);

    renderSheet(props);
    submitFeedbackMock.mockResolvedValueOnce({
      ok: false,
      kind: "server_error",
      clientRef: "ignored",
      message: "Server error.",
    });
    await findPressable("Try again").onPress?.();
    expect(submitFeedbackMock.mock.calls[1]?.[0]?.client_ref).toBe(firstRef);

    renderSheet(props);
    saveFeedbackForLaterMock.mockResolvedValueOnce({ client_ref: firstRef });
    await findPressable("Save to send later").onPress?.();
    expect(saveFeedbackForLaterMock.mock.calls[0]?.[0]?.client_ref).toBe(firstRef);

    renderSheet({ ...props, visible: false });
    renderSheet(props);
    submitFeedbackMock.mockResolvedValueOnce({
      ok: true,
      status: "sent",
      id: "feedback:3",
      clientRef: "new",
    });
    await findPressable("Send feedback").onPress?.();
    const nextRef = submitFeedbackMock.mock.calls[2]?.[0]?.client_ref as string;
    expect(nextRef).toMatch(/^[0-9a-f-]{36}$/i);
    expect(nextRef).not.toBe(firstRef);
  });

  it("clears submitting on rejection and ignores stale responses after reopen", async () => {
    const store = createLocalStore(new MemoryStorage());
    const onSubmitted = vi.fn();
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      onSubmitted,
      clientOpts: { store },
    };

    renderSheet(props);
    submitFeedbackMock.mockRejectedValueOnce(new Error("storage failed"));
    await findPressable("Send feedback").onPress?.();
    const errHtml = renderSheet(props);
    expect(errHtml).toContain("Could not save or send your feedback.");
    expect(findPressable("Send feedback").disabled).toBe(false);

    let resolveInFlight!: (v: unknown) => void;
    submitFeedbackMock.mockReturnValueOnce(
      new Promise((r) => {
        resolveInFlight = r;
      }),
    );
    const pending = findPressable("Send feedback").onPress?.();
    renderSheet({ ...props, visible: false });
    const reopenedHtml = renderSheet({
      ...props,
      entryId: "water",
      headword: "water",
    });
    expect(reopenedHtml).toContain("Suggest a fix");

    resolveInFlight({ ok: true, status: "sent", id: "feedback:stale", clientRef: "ref" });
    await pending;
    const afterResolveHtml = renderSheet({
      ...props,
      entryId: "water",
      headword: "water",
    });
    expect(afterResolveHtml).not.toContain("Feedback sent");
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it("resets inline contact on reopen even if getProfile fails and updates subtitle when typed", async () => {
    const storage = new MemoryStorage();
    const store = createLocalStore(storage);
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose: () => {},
      clientOpts: { store },
    };

    renderSheet(props);
    await flushMicrotasks();
    renderSheet(props);
    findPressable("Add name or email").onPress?.();
    renderSheet(props);
    findInput("Name").onChangeText?.("Rohan");
    const typedHtml = renderSheet(props);
    expect(typedHtml).toContain("Sending as Rohan");

    vi.spyOn(store, "getProfile").mockRejectedValueOnce(new Error("read failed"));
    renderSheet({ ...props, visible: false });
    renderSheet(props);
    await flushMicrotasks();
    const reopenedHtml = renderSheet(props);
    expect(reopenedHtml).toContain("Not set in Settings · sending anonymously");

    submitFeedbackMock.mockResolvedValueOnce({
      ok: true,
      status: "sent",
      id: "feedback:4",
      clientRef: "ref-4",
    });
    await findPressable("Send feedback").onPress?.();
    expect(submitFeedbackMock.mock.calls[0]?.[0]).toMatchObject({
      name: null,
      email: null,
    });
  });

  it("closes on one tap from Close button and scrim even when keyboard is open", () => {
    const store = createLocalStore(new MemoryStorage());
    const onClose = vi.fn();
    const props: FeedbackSheetProps = {
      visible: true,
      mode: "fix",
      entryId: "hospital",
      headword: "hospital",
      senseId: "s1",
      onClose,
      clientOpts: { store },
    };

    renderSheet(props);
    emitKeyboard("keyboardDidShow");
    renderSheet(props);
    findPressable("Close").onPress?.();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(keyboardDismissMock).not.toHaveBeenCalled();

    findPressable("Dismiss feedback").onPress?.();
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(keyboardDismissMock).not.toHaveBeenCalled();
  });

  it("gates feedback-test route behind EXPO_PUBLIC_ENABLE_TEST_ROUTES or local mock relay", () => {
    const prevFlag = process.env.EXPO_PUBLIC_ENABLE_TEST_ROUTES;
    const prevRelay = process.env.EXPO_PUBLIC_RELAY_URL;
    try {
      delete process.env.EXPO_PUBLIC_ENABLE_TEST_ROUTES;
      delete process.env.EXPO_PUBLIC_RELAY_URL;
      expect(isTestRouteEnabled()).toBe(false);
      cursor = 0;
      modalPropsHistory.length = 0;
      const offHtml = renderToStaticMarkup(createElement(FeedbackTestRoute));
      expect(redirectHistory).toEqual([{ href: "/" }]);
      expect(offHtml).not.toContain("Feedback Sheet Test Harness");
      expect(offHtml).not.toContain("Open fix sheet");
      expect(modalPropsHistory).toHaveLength(0);

      expect(isTestRouteEnabled(undefined, "https://relay.mool.org")).toBe(false);
      expect(isTestRouteEnabled(undefined, "https://10.0.2.2.example.com")).toBe(false);
      process.env.EXPO_PUBLIC_RELAY_URL = "https://relay.mool.org";
      redirectHistory.length = 0;
      cursor = 0;
      const prodHtml = renderToStaticMarkup(createElement(FeedbackTestRoute));
      expect(redirectHistory).toEqual([{ href: "/" }]);
      expect(prodHtml).not.toContain("Feedback Sheet Test Harness");

      for (const host of ["10.0.2.2", "localhost", "127.0.0.1"]) {
        process.env.EXPO_PUBLIC_RELAY_URL = `http://${host}:8787`;
        expect(isTestRouteEnabled()).toBe(true);
        redirectHistory.length = 0;
        cursor = 0;
        const localHtml = renderToStaticMarkup(createElement(FeedbackTestRoute));
        expect(redirectHistory).toEqual([]);
        expect(localHtml).toContain("Feedback Sheet Test Harness");
      }

      delete process.env.EXPO_PUBLIC_RELAY_URL;
      process.env.EXPO_PUBLIC_ENABLE_TEST_ROUTES = "1";
      expect(isTestRouteEnabled()).toBe(true);
      redirectHistory.length = 0;
      cursor = 0;
      const onHtml = renderToStaticMarkup(createElement(FeedbackTestRoute));
      expect(redirectHistory).toEqual([]);
      expect(onHtml).toContain("Feedback Sheet Test Harness");
      expect(onHtml).toContain("Open fix sheet");
    } finally {
      if (prevFlag === undefined) delete process.env.EXPO_PUBLIC_ENABLE_TEST_ROUTES;
      else process.env.EXPO_PUBLIC_ENABLE_TEST_ROUTES = prevFlag;
      if (prevRelay === undefined) delete process.env.EXPO_PUBLIC_RELAY_URL;
      else process.env.EXPO_PUBLIC_RELAY_URL = prevRelay;
    }
  });
});
