import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackSheetProps } from "../src/components/FeedbackSheet.js";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";

const slots: unknown[] = [];
let cursor = 0;
const capturedSheetProps: FeedbackSheetProps[] = [];

function MockFeedbackSheet(props: FeedbackSheetProps) {
  capturedSheetProps.push(props);
  return createElement("div", { "data-feedback-mode": props.mode });
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    lazy: () => MockFeedbackSheet,
    Suspense: (p: { children?: ReactNode }) => p.children ?? null,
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

const pushMock = vi.fn();
const pressables: Array<{ label: string; onPress?: (() => void) | undefined }> = [];
const textInputs: Array<{ accessibilityLabel?: string; maxLength?: number }> = [];

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn() }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: vi.fn(),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("expo-speech", () => ({
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
  getAvailableVoicesAsync: async () => [],
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: {
    announceForAccessibility: vi.fn(),
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Alert: { alert: vi.fn() },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  PixelRatio: { getFontScale: () => 1 },
  Linking: { openSettings: vi.fn(), sendIntent: vi.fn() },
  Platform: { OS: "android" },
  Share: { share: vi.fn(async () => ({ action: "sharedAction" })) },
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  KeyboardAvoidingView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Switch: () => createElement("input", { type: "checkbox", readOnly: true }),
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  TextInput: (p: {
    value?: string;
    placeholder?: string;
    accessibilityLabel?: string;
    maxLength?: number;
  }) => {
    textInputs.push({
      ...(p.accessibilityLabel ? { accessibilityLabel: p.accessibilityLabel } : {}),
      ...(p.maxLength !== undefined ? { maxLength: p.maxLength } : {}),
    });
    return createElement("input", { value: p.value, placeholder: p.placeholder, readOnly: true });
  },
  Pressable: (p: { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void }) => {
    pressables.push({
      label: p.accessibilityLabel ?? textOf(p.children),
      ...(p.onPress ? { onPress: p.onPress } : {}),
    });
    return createElement("button", { "aria-label": p.accessibilityLabel }, p.children);
  },
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T) => s },
  useColorScheme: () => "light",
}));

vi.mock("../src/snapshot/loader.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/snapshot/loader.js")>();
  return {
    ...actual,
    loadBundledSnapshot: () => {
      const snap = actual.loadBundledSnapshot();
      const base = snap.entries.find((e) => e.headword === "hospital")!;
      const s0 = base.published_revision.payload.senses[0]!;
      const multiSense = {
        ...base,
        published_revision: {
          ...base.published_revision,
          payload: {
            ...base.published_revision.payload,
            senses: [
              {
                ...s0,
                sense_id: "s1",
                sense_order: 1,
                pos: "noun" as const,
                english_gloss: "medical institution",
              },
              {
                ...s0,
                sense_id: "s2",
                sense_order: 2,
                pos: "verb" as const,
                english_gloss: "admit to hospital",
                formal_hindi: {
                  ...s0.formal_hindi,
                  devanagari: "भर्ती करना",
                },
              },
            ],
          },
        },
      };
      return {
        ...snap,
        entries: snap.entries.map((e) => (e.entry_id === base.entry_id ? multiSense : e)),
      };
    },
  };
});

import { SearchScreen } from "../src/components/SearchScreen.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
import { WordScreen } from "../src/components/WordScreen.js";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";
import { PreferencesProvider } from "../src/theme/PreferencesContext.js";

function render(node: ReactNode): string {
  cursor = 0;
  pressables.length = 0;
  textInputs.length = 0;
  return renderToStaticMarkup(
    createElement(PreferencesProvider, {
      store: createLocalStore(new MemoryStorage()),
      children: createElement(SnapshotProvider, { children: node }),
    }),
  );
}

describe("feedback entry points (PR 3)", () => {
  const hospitalId = loadBundledSnapshot().entries.find((e) => e.headword === "hospital")!.entry_id;

  beforeEach(() => {
    slots.length = 0;
    capturedSheetProps.length = 0;
    pushMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("WordScreen renders Suggest a fix card and passes active sense_id after switching senses", () => {
    const store = createLocalStore(new MemoryStorage());
    const html = render(createElement(WordScreen, { entryId: hospitalId, store }));
    expect(html).toContain("Suggest a fix");
    expect(html).toContain("Wrong word, spelling, gender, or example");
    expect(capturedSheetProps).toHaveLength(0);

    // Open FeedbackSheet on sense 1
    pressables.find((p) => p.label.startsWith("Suggest a fix"))?.onPress?.();
    render(createElement(WordScreen, { entryId: hospitalId, store }));
    expect(capturedSheetProps).toHaveLength(1);
    expect(capturedSheetProps[0]).toMatchObject({
      visible: true,
      mode: "fix",
      entryId: hospitalId,
      headword: "hospital",
      senseId: "s1",
      senseLabel: "1. noun",
    });

    // Close sheet, switch to sense 2, reopen sheet
    capturedSheetProps[0]!.onClose();
    pressables.find((p) => p.label.startsWith("Sense 2:"))?.onPress?.();
    render(createElement(WordScreen, { entryId: hospitalId, store }));
    pressables.find((p) => p.label.startsWith("Suggest a fix"))?.onPress?.();
    render(createElement(WordScreen, { entryId: hospitalId, store }));

    const lastProps = capturedSheetProps[capturedSheetProps.length - 1];
    expect(lastProps).toMatchObject({
      visible: true,
      mode: "fix",
      entryId: hospitalId,
      headword: "hospital",
      senseId: "s2",
      senseLabel: "2. verb",
      hindiDisplay: "भर्ती करना",
    });
  });

  it("SearchScreen no-results shows Suggest CTA and opens FeedbackSheet prefilled with trimmed query", () => {
    const html = render(createElement(SearchScreen, { initialQuery: "  stethoscope  " }));
    expect(html).toContain("No entry for “stethoscope”");
    expect(html).toContain("Suggest “stethoscope”");
    expect(html).toContain("Browse all words");
    expect(capturedSheetProps).toHaveLength(0);

    pressables.find((p) => p.label === "Suggest “stethoscope”")?.onPress?.();
    render(createElement(SearchScreen, { initialQuery: "  stethoscope  " }));
    expect(capturedSheetProps).toHaveLength(1);
    expect(capturedSheetProps[0]).toMatchObject({
      visible: true,
      mode: "new_word",
      initialHeadword: "stethoscope",
    });

    pressables.find((p) => p.label === "Browse all words")?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith("/all-words");
  });

  it("SettingsScreen Email input enforces maxLength=254", () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SettingsScreen, { store }));
    const emailInput = textInputs.find((i) => i.accessibilityLabel === "Email");
    expect(emailInput?.maxLength).toBe(254);
  });
});
