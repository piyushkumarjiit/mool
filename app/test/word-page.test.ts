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
    useEffect: (effect: () => unknown) => {
      effect();
    },
  };
});

const { pushMock, setStringMock, impactMock, announceMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  setStringMock: vi.fn<(text: string) => Promise<boolean>>(async () => true),
  impactMock: vi.fn(async () => {}),
  announceMock: vi.fn(),
}));
const pressables: Array<{ label: string; onPress?: (() => void) | undefined }> = [];
let routeParams: Record<string, string> = {};
let lastInput: { onSubmitEditing?: () => void } | null = null;
let extraMultiSense = false;

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn() }),
  useLocalSearchParams: () => routeParams,
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: setStringMock }));
vi.mock("expo-haptics", () => ({
  impactAsync: impactMock,
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: announceMock },
  View: (p: { children?: ReactNode; accessibilityLiveRegion?: string }) =>
    createElement("div", { "aria-live": p.accessibilityLiveRegion }, p.children),
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Text: (p: { children?: ReactNode; accessibilityLanguage?: string; accessibilityRole?: string }) =>
    createElement("span", { lang: p.accessibilityLanguage, role: p.accessibilityRole }, p.children),
  TextInput: (p: { value?: string; onSubmitEditing?: () => void }) => {
    lastInput = p;
    return createElement("input", { value: p.value, readOnly: true });
  },
  Pressable: (p: { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void }) => {
    pressables.push({ label: p.accessibilityLabel ?? "", onPress: p.onPress });
    return createElement("button", { "aria-label": p.accessibilityLabel }, p.children);
  },
  Share: { share: vi.fn(async () => ({ action: "sharedAction" })) },
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T) => s },
  useColorScheme: () => "light",
}));

vi.mock("../src/snapshot/loader.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/snapshot/loader.js")>();
  return {
    ...actual,
    loadBundledSnapshot: () => {
      const snap = actual.loadBundledSnapshot();
      if (!extraMultiSense) return snap;
      const base = snap.entries[0]!,
        s0 = base.published_revision.payload.senses[0]!;
      const senses = [
        {
          ...s0,
          sense_id: "s1",
          sense_order: 1,
          pos: "noun" as const,
          english_gloss: "Financial institution",
          formal_hindi: {
            devanagari: "अधिकोष",
            transliteration_simple: "adhikosh",
            gender: "m" as const,
          },
        },
        {
          ...s0,
          sense_id: "s2",
          sense_order: 2,
          pos: "verb" as const,
          english_gloss: "To rely on",
          formal_hindi: {
            devanagari: "भरोसा करना",
            transliteration_simple: "bharosa karna",
            gender: null,
          },
        },
      ];
      return {
        ...snap,
        entries: [
          ...snap.entries,
          {
            ...base,
            entry_id: ID_MULTI,
            headword: "bank",
            headword_norm: "bank",
            published_revision: {
              ...base.published_revision,
              payload: { schema_version: 1 as const, headword: "bank", senses },
            },
          },
        ],
      };
    },
  };
});

import WordRoute from "../src/app/word/[id].js";
import { SearchScreen } from "../src/components/SearchScreen.js";
import { WordScreen } from "../src/components/WordScreen.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";

const ID_HOSP = "01J00000000000000000000001";
const ID_MULTI = "01J00000000000000000000099";
const render = (node: ReactNode) => {
  cursor = 0;
  pressables.length = 0;
  return renderToStaticMarkup(createElement(SnapshotProvider, null, node));
};
const press = (lbl: string) => pressables.find((p) => p.label === lbl)?.onPress?.();
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("Word page (PR 14)", () => {
  beforeEach(() => {
    slots.length = 0;
    cursor = 0;
    vi.clearAllMocks();
    routeParams = {};
    lastInput = null;
    extraMultiSense = false;
  });

  it("renders single-sense and multi-sense entries, switching content on sense chips", async () => {
    render(createElement(WordScreen, { entryId: ID_HOSP }));
    await flush();
    const html = render(createElement(WordScreen, { entryId: ID_HOSP }));
    for (const s of [
      "hospital",
      "चिकित्सालय",
      "chikitsaalay",
      "अस्पताल",
      "Formal Hindi is standard written",
      'lang="hi-IN"',
      'role="header"',
    ]) {
      expect(html).toContain(s);
    }
    expect(html).not.toContain("Sense 1:");
    expect(
      ["Back", "Share hospital", "Save word", "Copy चिकित्सालय"].every((l) =>
        pressables.some((p) => p.label === l),
      ),
    ).toBe(true);

    slots.length = 0;
    extraMultiSense = true;
    const html1 = render(createElement(WordScreen, { entryId: ID_MULTI }));
    expect(html1).toContain("अधिकोष");
    expect(html1).not.toContain("भरोसा करना");
    press("Sense 2: verb");
    const html2 = render(createElement(WordScreen, { entryId: ID_MULTI }));
    expect(html2).toContain("To rely on");
    expect(html2).toContain("भरोसा करना");
  });

  it("copies with haptic/toast, toggles saved state, dismisses tip, and opens from search", async () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    press("Copy चिकित्सालय");
    await flush();
    expect(setStringMock).toHaveBeenCalledWith("चिकित्सालय");
    expect(impactMock).toHaveBeenCalledWith("light");
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store }))).toContain(
      "Copied चिकित्सालय",
    );

    press("Save word");
    await flush();
    expect(await store.isSaved(ID_HOSP)).toBe(true);
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store }))).toContain("Saved ★");

    press("Remove from saved");
    await flush();
    expect(await store.isSaved(ID_HOSP)).toBe(false);

    press("Dismiss tip");
    await flush();
    expect(await store.hasSeenLegendTip()).toBe(true);
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store }))).not.toContain(
      "Formal Hindi is standard written",
    );

    slots.length = 0;
    render(createElement(SearchScreen, { initialQuery: "water" }));
    lastInput?.onSubmitEditing?.();
    expect(pushMock).toHaveBeenCalledWith({
      pathname: "/word/[id]",
      params: { id: "01J00000000000000000000003" },
    });
    slots.length = 0;
    routeParams = { id: (pushMock.mock.calls[0]?.[0] as { params: { id: string } }).params.id };
    const wordHtml = render(createElement(WordRoute));
    expect(wordHtml).toContain("water");
    expect(wordHtml).toContain("जल");
  });

  it("keeps the legend tip hidden for returning users and shows it for new users only after load", async () => {
    const seenStore = createLocalStore(new MemoryStorage());
    await seenStore.markLegendTipSeen();
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store: seenStore }))).not.toContain(
      "Formal Hindi is standard written",
    );
    await flush();
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store: seenStore }))).not.toContain(
      "Formal Hindi is standard written",
    );

    slots.length = 0;
    const newStore = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store: newStore }));
    await flush();
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store: newStore }))).toContain(
      "Formal Hindi is standard written",
    );
  });

  it("keeps a Save tapped before the saved-state read resolves", async () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    press("Save word");
    await flush();
    expect(await store.isSaved(ID_HOSP)).toBe(true);
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store }))).toContain("Saved ★");
  });

  it("announces a successful copy and gives no confirmation when the clipboard write fails", async () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    press("Copy चिकित्सालय");
    await flush();
    expect(announceMock).toHaveBeenCalledWith("Copied चिकित्सालय");

    slots.length = 0;
    vi.clearAllMocks();
    setStringMock.mockRejectedValueOnce(new Error("clipboard unavailable"));
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    press("Copy चिकित्सालय");
    await flush();
    expect(setStringMock).toHaveBeenCalledWith("चिकित्सालय");
    expect(impactMock).not.toHaveBeenCalled();
    expect(announceMock).not.toHaveBeenCalled();
    expect(render(createElement(WordScreen, { entryId: ID_HOSP, store }))).not.toContain("Copied");
  });
});
