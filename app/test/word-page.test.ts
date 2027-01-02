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

const {
  pushMock,
  setStringMock,
  impactMock,
  announceMock,
  speakMock,
  stopMock,
  voicesMock,
  sendIntentMock,
  openSettingsMock,
} = vi.hoisted(() => ({
  pushMock: vi.fn(),
  setStringMock: vi.fn<(text: string) => Promise<boolean>>(async () => true),
  impactMock: vi.fn(async () => {}),
  announceMock: vi.fn(),
  speakMock: vi.fn(),
  stopMock: vi.fn(async () => {}),
  voicesMock: vi.fn(async () => [
    { identifier: "hi-in", name: "Lekha", quality: "Default", language: "hi-IN" },
  ]),
  sendIntentMock: vi.fn(async () => {}),
  openSettingsMock: vi.fn(async () => {}),
}));
const pressables: Array<{ label: string; onPress?: (() => void) | undefined; style?: unknown }> =
  [];
let routeParams: Record<string, string> = {};
let lastInput: { onSubmitEditing?: () => void } | null = null;
let extraMultiSense = false;
let fontScale = 1;

const flatStyle = (st: unknown): Record<string, unknown> =>
  Array.isArray(st)
    ? Object.assign({}, ...st.map(flatStyle))
    : st && typeof st === "object"
      ? (st as Record<string, unknown>)
      : {};

vi.mock("expo-speech", () => ({
  speak: speakMock,
  stop: stopMock,
  getAvailableVoicesAsync: voicesMock,
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn() }),
  useLocalSearchParams: () => routeParams,
  useFocusEffect: (effect: () => unknown) => effect(),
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
  AccessibilityInfo: {
    announceForAccessibility: announceMock,
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  Linking: { sendIntent: sendIntentMock, openSettings: openSettingsMock },
  PixelRatio: { getFontScale: () => fontScale },
  Platform: { OS: "android" },
  View: (p: { children?: ReactNode; accessibilityLiveRegion?: string; style?: unknown }) => {
    const st = flatStyle(p.style);
    return createElement(
      "div",
      {
        "aria-live": p.accessibilityLiveRegion,
        "data-flex-dir": typeof st.flexDirection === "string" ? st.flexDirection : undefined,
        "data-max-width": typeof st.maxWidth === "number" ? String(st.maxWidth) : undefined,
      },
      p.children,
    );
  },
  ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Text: (p: { children?: ReactNode; accessibilityLanguage?: string; accessibilityRole?: string }) =>
    createElement("span", { lang: p.accessibilityLanguage, role: p.accessibilityRole }, p.children),
  TextInput: (p: { value?: string; onSubmitEditing?: () => void }) => {
    lastInput = p;
    return createElement("input", { value: p.value, readOnly: true });
  },
  Pressable: (p: {
    children?: ReactNode;
    accessibilityLabel?: string;
    onPress?: () => void;
    style?: unknown;
  }) => {
    pressables.push({ label: p.accessibilityLabel ?? "", onPress: p.onPress, style: p.style });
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
      const base = snap.entries.find((e) => e.headword === "hospital")!,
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
          alt_formal_hindi: [
            { devanagari: "बैंक", transliteration_simple: "baink", gender: "m" as const },
          ],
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
              author_handle: null,
              reviewer_handle: null,
              provenance: [
                {
                  source_type: "cstt" as const,
                  source_ref: "cstt:shabd:bank#s1",
                  licence_spdx: "LicenseRef-CSTT-Permission",
                },
              ],
              payload: { schema_version: 1 as const, headword: "bank", senses },
            },
          },
        ],
      };
    },
  };
});

import WordRoute from "../src/app/word/[id].js";
import { resetHindiTtsCache } from "../src/audio/pronunciation.js";
import { SearchScreen } from "../src/components/SearchScreen.js";
import { WordScreen } from "../src/components/WordScreen.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";

const ID_HOSP = "41B2F6F99027CAF7D7159D25C5";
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
    resetHindiTtsCache();
    vi.clearAllMocks();
    voicesMock.mockResolvedValue([
      { identifier: "hi-in", name: "Lekha", quality: "Default", language: "hi-IN" },
    ]);
    routeParams = {};
    lastInput = null;
    extraMultiSense = false;
    fontScale = 1;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders single-sense and multi-sense entries, switching content on sense chips", async () => {
    render(createElement(WordScreen, { entryId: ID_HOSP }));
    await flush();
    const html = render(createElement(WordScreen, { entryId: ID_HOSP }));
    for (const s of [
      "hospital",
      "चिकित्सालय",
      "chikitsalay",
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
    const savedHtml = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(pressables.some((p) => p.label === "Remove from saved")).toBe(true);
    expect(savedHtml).toContain("Saved");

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
      params: { id: "480FF632F521F28DC1F356E363" },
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
    const savedHtml = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(pressables.some((p) => p.label === "Remove from saved")).toBe(true);
    expect(savedHtml).toContain("Saved");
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

  it("renders 44px Play <word> buttons for formal, alt formal, and example, and speaks hi-IN", async () => {
    extraMultiSense = true;
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    await flush();
    render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    const exampleText = "उसे चिकित्सालय में भर्ती कराया गया।";
    const expectedLabels = ["Play अधिकोष", "Play बैंक", `Play ${exampleText}`];
    for (const label of expectedLabels) {
      const btn = pressables.find((p) => p.label === label);
      expect(btn).toBeDefined();
      const styles = (Array.isArray(btn?.style) ? btn.style : [btn?.style]).filter(
        Boolean,
      ) as Array<{
        minWidth?: number;
        minHeight?: number;
      }>;
      expect(styles.some((st) => (st.minWidth ?? 0) >= 44 && (st.minHeight ?? 0) >= 44)).toBe(true);
    }
    press("Play अधिकोष");
    await flush();
    press("Play बैंक");
    await flush();
    press(`Play ${exampleText}`);
    await flush();
    expect(speakMock).toHaveBeenNthCalledWith(
      1,
      "अधिकोष",
      expect.objectContaining({ language: "hi-IN" }),
    );
    expect(speakMock).toHaveBeenNthCalledWith(
      2,
      "बैंक",
      expect.objectContaining({ language: "hi-IN" }),
    );
    expect(speakMock).toHaveBeenNthCalledWith(
      3,
      exampleText,
      expect.objectContaining({ language: "hi-IN" }),
    );
  });

  it("hides Play buttons without showing the Settings-owned Hindi voice notice", async () => {
    voicesMock.mockResolvedValue([
      { identifier: "en", name: "Sam", quality: "Default", language: "en-US" },
    ]);
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    await flush();
    const html = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(html).not.toContain("Hindi voice: not installed — open phone settings");
    expect(pressables.some((p) => p.label.startsWith("Play "))).toBe(false);
    expect(await store.hasSeenHindiVoiceNotice()).toBe(false);
  });

  it("treats a voice lookup error as unknown: no notice, not marked, no Play buttons", async () => {
    vi.useFakeTimers();
    voicesMock.mockRejectedValue(new Error("TTS engine unavailable"));
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    await vi.advanceTimersByTimeAsync(5000);
    const html = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(html).not.toContain("Hindi voice: not installed");
    expect(pressables.some((p) => p.label.startsWith("Play "))).toBe(false);
    expect(await store.hasSeenHindiVoiceNotice()).toBe(false);
  });

  it("re-probes an empty voice list and shows Play buttons when the Hindi voice appears", async () => {
    vi.useFakeTimers();
    voicesMock.mockResolvedValueOnce([]);
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    await vi.advanceTimersByTimeAsync(0);
    expect(voicesMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(voicesMock).toHaveBeenCalledTimes(2);
    const html = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(html).not.toContain("Hindi voice: not installed");
    expect(pressables.some((p) => p.label === "Play चिकित्सालय")).toBe(true);
    expect(await store.hasSeenHindiVoiceNotice()).toBe(false);
  });

  it("omits any provenance or contributor footer and shows CSTT eyebrow only on CSTT-attested senses", async () => {
    const store = createLocalStore(new MemoryStorage());
    const hospHtml = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(hospHtml).toContain("FORMAL HINDI");
    expect(hospHtml).not.toContain("CSTT STANDARD");
    for (const forbidden of [
      "Contributor",
      "Reviewed by",
      "Edited by",
      "Source:",
      "Referenced:",
      "CC-BY-SA-4.0",
    ]) {
      expect(hospHtml).not.toContain(forbidden);
    }

    slots.length = 0;
    extraMultiSense = true;
    const s1Html = render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    expect(s1Html).toContain("FORMAL HINDI · CSTT STANDARD");
    expect(s1Html).not.toContain("Contributor");
    expect(s1Html).not.toContain("Referenced:");

    press("Sense 2: verb");
    const s2Html = render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    expect(s2Html).toContain("FORMAL HINDI");
    expect(s2Html).not.toContain("CSTT STANDARD");
  });

  it("resets senseIdx to 0 when navigating from a multi-sense entry on sense 2 to another entry", () => {
    const store = createLocalStore(new MemoryStorage());
    extraMultiSense = true;
    render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    press("Sense 2: verb");
    expect(render(createElement(WordScreen, { entryId: ID_MULTI, store }))).toContain("भरोसा करना");
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    const nextHtml = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(nextHtml).toContain("Suggest a fix for hospital, sense 1");
    expect(nextHtml).not.toContain("Suggest a fix for hospital, sense 2");
  });

  it("resets senseIdx when initialSenseId changes for the same entryId", () => {
    const store = createLocalStore(new MemoryStorage());
    extraMultiSense = true;
    const s1Html = render(
      createElement(WordScreen, { entryId: ID_MULTI, initialSenseId: "s1", store }),
    );
    expect(s1Html).toContain("Suggest a fix for bank, sense 1");
    render(createElement(WordScreen, { entryId: ID_MULTI, initialSenseId: "s2", store }));
    const s2Html = render(
      createElement(WordScreen, { entryId: ID_MULTI, initialSenseId: "s2", store }),
    );
    expect(s2Html).toContain("Suggest a fix for bank, sense 2");
    expect(s2Html).toContain("भरोसा करना");
  });

  it("renders 44px Play and Copy buttons on Also heard rows and speaks/copies their Devanagari", async () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    await flush();
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    const playBtn = pressables.find((p) => p.label === "Play अस्पताल");
    const copyBtn = pressables.find((p) => p.label === "Copy अस्पताल");
    expect(playBtn).toBeDefined();
    expect(copyBtn).toBeDefined();
    for (const btn of [playBtn, copyBtn]) {
      const styles = (Array.isArray(btn?.style) ? btn.style : [btn?.style]).filter(
        Boolean,
      ) as Array<{ minWidth?: number; minHeight?: number }>;
      expect(styles.some((st) => (st.minWidth ?? 0) >= 44 && (st.minHeight ?? 0) >= 44)).toBe(true);
    }
    press("Play अस्पताल");
    expect(speakMock).toHaveBeenCalledWith(
      "अस्पताल",
      expect.objectContaining({ language: "hi-IN" }),
    );
    press("Copy अस्पताल");
    await flush();
    expect(setStringMock).toHaveBeenCalledWith("अस्पताल");
  });

  it("uses renamed register headings with header roles and wraps content in ContentColumn", async () => {
    extraMultiSense = true;
    const store = createLocalStore(new MemoryStorage());
    const html = render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    expect(html).toContain('data-max-width="640"');
    expect(html).toContain('role="header">FORMAL HINDI · CSTT STANDARD</span>');
    expect(html).toContain('role="header">Other formal words</span>');
    expect(html).toContain('role="header">Example</span>');
    expect(html).not.toContain(">Also formal<");

    slots.length = 0;
    const hospHtml = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(hospHtml).toContain('role="header">Everyday Hindi</span>');
    expect(hospHtml).not.toContain(">Also heard<");
  });

  it("shows Set up Hindi voice only on the primary slot when unavailable and opens settings", async () => {
    voicesMock.mockResolvedValue([
      { identifier: "en", name: "Sam", quality: "Default", language: "en-US" },
    ]);
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    await flush();
    render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    const setupButtons = pressables.filter((p) => p.label === "Set up Hindi voice");
    expect(setupButtons).toHaveLength(1);
    press("Set up Hindi voice");
    await flush();
    expect(sendIntentMock).toHaveBeenCalledWith("com.android.settings.TTS_SETTINGS");
  });

  it("toggles play/stop on re-tap", async () => {
    extraMultiSense = true;
    const store = createLocalStore(new MemoryStorage());
    render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    await flush();
    render(createElement(WordScreen, { entryId: ID_MULTI, store }));

    press("Play अधिकोष");
    const playingHtml = render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    expect(pressables.some((p) => p.label === "Stop अधिकोष")).toBe(true);
    expect(playingHtml).toContain('aria-label="Stop अधिकोष"');

    press("Stop अधिकोष");
    await flush();
    expect(stopMock).toHaveBeenCalledTimes(1);
    render(createElement(WordScreen, { entryId: ID_MULTI, store }));
    expect(pressables.some((p) => p.label === "Play अधिकोष")).toBe(true);
  });

  it("stacks action rows deterministically when OS fontScale >= 1.4", () => {
    fontScale = 2;
    const store = createLocalStore(new MemoryStorage());
    const html = render(createElement(WordScreen, { entryId: ID_HOSP, store }));
    expect(html).toContain('data-flex-dir="column"');
  });
});
