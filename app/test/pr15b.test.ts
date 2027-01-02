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
    useRef: (init: unknown) => (slots[cursor++] ??= { current: init }) as { current: unknown },
    useEffect: (effect: () => unknown) => effect(),
  };
});

type PanConfig = { onPanResponderRelease?: (e: unknown, g: { dx: number; dy: number }) => void };
const { pushMock, backMock, impactMock, timingDone, pans, pressables, inputs } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  backMock: vi.fn(),
  impactMock: vi.fn(async () => {}),
  timingDone: [] as Array<(r: { finished: boolean }) => void>,
  pans: [] as PanConfig[],
  pressables: [] as Array<{
    label: string;
    text: string;
    role?: string | undefined;
    onPress?: (() => void) | undefined;
    onAccessibilityAction?: ((e: { nativeEvent: { actionName: string } }) => void) | undefined;
  }>,
  inputs: [] as Array<{ label: string; onChangeText?: ((t: string) => void) | undefined }>,
}));

vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: impactMock,
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useFocusEffect: (effect: () => unknown) => effect(),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("react-native", () => {
  const box = (p: { children?: ReactNode }) => createElement("div", null, p.children);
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
    Animated: {
      Value: class {
        v: number;
        constructor(n: number) {
          this.v = n;
        }
        setValue(n: number) {
          this.v = n;
        }
      },
      View: box,
      timing: () => ({
        start: (cb?: (r: { finished: boolean }) => void) => cb && timingDone.push(cb),
      }),
      spring: () => ({ start: () => {} }),
    },
    PanResponder: { create: (cfg: PanConfig) => (pans.push(cfg), { panHandlers: {} }) },
    StyleSheet: { create: <T>(x: T) => x },
    useColorScheme: () => "light",
    View: box,
    ScrollView: box,
    Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
    TextInput: (p: {
      accessibilityLabel?: string;
      value?: string;
      onChangeText?: (t: string) => void;
    }) => (
      inputs.push({ label: p.accessibilityLabel ?? "", onChangeText: p.onChangeText }),
      createElement("input", { "aria-label": p.accessibilityLabel, value: p.value, readOnly: true })
    ),
    Pressable: (p: {
      children?: ReactNode;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      onPress?: () => void;
      onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void;
    }) => {
      const text = renderToStaticMarkup(createElement("span", null, p.children)).replace(
        /<[^>]+>/g,
        "",
      );
      pressables.push({
        label: p.accessibilityLabel ?? "",
        text,
        role: p.accessibilityRole,
        onPress: p.onPress,
        onAccessibilityAction: p.onAccessibilityAction,
      });
      return createElement(
        "button",
        { "aria-label": p.accessibilityLabel || text, "data-role": p.accessibilityRole },
        p.children,
      );
    },
  };
});

import { RecentScreen, SavedScreen } from "../src/components/SavedRecentScreen.js";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";

const flush = () => new Promise((r) => setTimeout(r, 0));
const [e0, e1] = loadBundledSnapshot().entries.filter((e) => !e.is_archived);
const render = (el: ReactNode) => {
  cursor = 0;
  pans.length = 0;
  pressables.length = 0;
  inputs.length = 0;
  return renderToStaticMarkup(createElement(SnapshotProvider, null, el));
};

describe("PR 15b Saved, Recent, and N3 gestures", () => {
  const origFetch = globalThis.fetch;
  const fetchSpy = vi.fn();

  beforeEach(() => {
    slots.length = 0;
    timingDone.length = 0;
    fetchSpy.mockReset();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    pushMock.mockReset();
  });
  afterEach(() => (globalThis.fetch = origFetch));

  it("Saved shows M10 empty/offline state, filters, and sorts A–Z", async () => {
    const store = createLocalStore(new MemoryStorage());
    const empty = render(createElement(SavedScreen, { store }));
    expect(empty).toContain("No saved words yet");
    expect(empty).toContain("works offline");

    const ordered = [e0!, e1!].sort((a, b) => b.headword.localeCompare(a.headword));
    await store.saveWord(ordered[1]!.entry_id);
    await store.saveWord(ordered[0]!.entry_id);
    slots.length = 0;
    render(createElement(SavedScreen, { store }));
    await flush();
    const html = render(createElement(SavedScreen, { store }));
    expect(html.indexOf(ordered[0]!.headword)).toBeLessThan(html.indexOf(ordered[1]!.headword));

    pressables.find((p) => p.text === "A–Z")?.onPress?.();
    const az = render(createElement(SavedScreen, { store }));
    expect(az.indexOf(ordered[1]!.headword)).toBeLessThan(az.indexOf(ordered[0]!.headword));

    inputs.find((i) => i.label === "Filter saved words")?.onChangeText?.("zzz-no-match");
    expect(render(createElement(SavedScreen, { store }))).toContain("No saved words match");
  });

  it("defers swipe removal past release, allows swiping next row, and Undo restores", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(e1!.entry_id);
    await store.saveWord(e0!.entry_id);
    render(createElement(SavedScreen, { store }));
    await flush();
    render(createElement(SavedScreen, { store }));

    pans[0]!.onPanResponderRelease?.({}, { dx: -100, dy: 0 });
    expect(await store.getSavedIds()).toEqual([e0!.entry_id, e1!.entry_id]);
    timingDone.shift()?.({ finished: true });
    await flush();
    expect(await store.getSavedIds()).toEqual([e1!.entry_id]);

    expect(render(createElement(SavedScreen, { store }))).toContain(`Removed “${e0!.headword}”`);
    pans[0]!.onPanResponderRelease?.({}, { dx: -120, dy: 0 });
    timingDone.shift()?.({ finished: true });
    await flush();
    expect(await store.getSavedIds()).toEqual([]);

    render(createElement(SavedScreen, { store }));
    pressables.find((p) => p.label.startsWith("Undo remove"))?.onPress?.();
    await flush();
    expect(await store.getSavedIds()).toEqual([e1!.entry_id]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Undo keeps words saved elsewhere after the list was loaded", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(e0!.entry_id);
    render(createElement(SavedScreen, { store }));
    await flush();
    render(createElement(SavedScreen, { store }));

    await store.saveWord(e1!.entry_id);
    pans[0]!.onPanResponderRelease?.({}, { dx: -100, dy: 0 });
    timingDone.shift()?.({ finished: true });
    await flush();
    expect(await store.getSavedIds()).toEqual([e1!.entry_id]);

    render(createElement(SavedScreen, { store }));
    pressables.find((p) => p.label.startsWith("Undo remove"))?.onPress?.();
    await flush();
    expect(await store.getSavedIds()).toEqual([e0!.entry_id, e1!.entry_id]);
  });

  it("Recent respects keepHistory pause state and supports remove + Undo", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.setKeepHistory(false);
    render(createElement(RecentScreen, { store }));
    await flush();
    expect(render(createElement(RecentScreen, { store }))).toContain("Search history is paused");

    await store.setKeepHistory(true);
    await store.addRecent(e0!.entry_id);
    slots.length = 0;
    render(createElement(RecentScreen, { store }));
    await flush();
    render(createElement(RecentScreen, { store }));
    pressables[2]?.onAccessibilityAction?.({ nativeEvent: { actionName: "remove" } });
    await flush();
    expect(await store.getRecents()).toEqual([]);

    render(createElement(RecentScreen, { store }));
    pressables.find((p) => p.label.startsWith("Undo remove"))?.onPress?.();
    await flush();
    expect(await store.getRecents()).toEqual([e0!.entry_id]);
  });

  it("Saved shows word count in subtitle, filtered count, and tab/button roles", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(e0!.entry_id);
    await store.saveWord(e1!.entry_id);
    render(createElement(SavedScreen, { store }));
    await flush();
    const html = render(createElement(SavedScreen, { store }));
    expect(html).toContain("Saved on this phone · works offline · 2 words");
    expect(pressables.some((p) => p.text === "Recent" && p.role === "tab")).toBe(true);
    expect(pressables.some((p) => p.text === "A–Z" && p.role === "tab")).toBe(true);
    expect(pressables.some((p) => p.label.startsWith(e0!.headword) && p.role === "button")).toBe(
      true,
    );

    inputs.find((i) => i.label === "Filter saved words")?.onChangeText?.(e0!.headword);
    const filteredHtml = render(createElement(SavedScreen, { store }));
    expect(filteredHtml).toContain("Showing 1 of 2");
  });

  it("triggers light haptics on remove and undo in Saved", async () => {
    impactMock.mockClear();
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(e0!.entry_id);
    render(createElement(SavedScreen, { store }));
    await flush();
    render(createElement(SavedScreen, { store }));

    pans[0]!.onPanResponderRelease?.({}, { dx: -120, dy: 0 });
    timingDone.shift()?.({ finished: true });
    await flush();
    expect(impactMock).toHaveBeenCalledTimes(1);

    render(createElement(SavedScreen, { store }));
    pressables.find((p) => p.label.startsWith("Undo remove"))?.onPress?.();
    await flush();
    expect(impactMock).toHaveBeenCalledTimes(2);
  });
});
