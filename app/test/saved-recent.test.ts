// Behaviour of the Saved tab and Recent screen (spec §2.1 screens 8–10: Opus saved.html,
// saved-empty.html, recent.html; §8 N3 "Saved filter, sort, swipe, and Undo"; M10 empty states).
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

type Gesture = { dx: number; dy: number; moveX: number; x0: number };
type PanConfig = { onPanResponderRelease?: (e: unknown, g: Gesture) => void };
const { pushMock, backMock, alertMock, panConfigs } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  backMock: vi.fn(),
  alertMock: vi.fn(),
  panConfigs: [] as PanConfig[],
}));
type Press = {
  label: string;
  text: string;
  onPress?: (() => void) | undefined;
  onAccessibilityAction?: ((e: { nativeEvent: { actionName: string } }) => void) | undefined;
};
const pressables: Press[] = [];
const inputs: Array<{ label: string; onChangeText?: ((t: string) => void) | undefined }> = [];

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useFocusEffect: (cb: () => unknown) => {
    cb();
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("react-native", () => {
  const div = (p: { children?: ReactNode }) => createElement("div", null, p.children);
  return {
    Alert: { alert: alertMock },
    Animated: {
      Value: class {
        setValue() {}
      },
      View: div,
      spring: () => ({ start: () => {} }),
    },
    PanResponder: {
      create: (cfg: PanConfig) => {
        panConfigs.push(cfg);
        return { panHandlers: {} };
      },
    },
    StyleSheet: { create: <T>(x: T) => x },
    useColorScheme: () => "light",
    View: div,
    ScrollView: div,
    Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
    TextInput: (p: {
      accessibilityLabel?: string;
      placeholder?: string;
      onChangeText?: (t: string) => void;
    }) => {
      inputs.push({ label: p.accessibilityLabel ?? "", onChangeText: p.onChangeText });
      return createElement("input", {
        "aria-label": p.accessibilityLabel,
        placeholder: p.placeholder,
      });
    },
    Pressable: (
      p: Omit<Press, "label" | "text"> & { children?: ReactNode; accessibilityLabel?: string },
    ) => {
      const html = renderToStaticMarkup(createElement("span", null, p.children));
      pressables.push({
        label: p.accessibilityLabel ?? "",
        text: html.replace(/<[^>]+>/g, ""),
        onPress: p.onPress,
        onAccessibilityAction: p.onAccessibilityAction,
      });
      return createElement("button", null, p.children);
    },
  };
});

import { RecentScreen } from "../src/components/RecentScreen.js";
import { SavedScreen } from "../src/components/SavedScreen.js";
import { SnapshotProvider } from "../src/snapshot/SnapshotContext.js";

// Bundled fixture entries (app/assets/snapshot/fixture.json).
const HOSPITAL = "01J00000000000000000000001";
const WATER = "01J00000000000000000000003";

const flush = () => new Promise((r) => setTimeout(r, 0));
const render = (el: ReactNode) => {
  cursor = 0;
  pressables.length = 0;
  inputs.length = 0;
  panConfigs.length = 0;
  return renderToStaticMarkup(createElement(SnapshotProvider, null, el));
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const row = (headword: string) => pressables.find((p) => p.label.startsWith(`${headword},`));

beforeEach(() => {
  slots.length = 0;
  pushMock.mockClear();
  alertMock.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("Saved tab", () => {
  it("shows the M10 empty state with a Search a word action when nothing is saved", async () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SavedScreen, { store }));
    await flush();
    const html = text(render(createElement(SavedScreen, { store })));
    expect(html).toContain("No saved words yet");
    expect(html).toContain("Saved words stay on this phone and work offline.");
    expect(html).not.toContain("Saved words placeholder");
    pressables.find((p) => p.text === "Search a word")?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith("/");
  });

  it("lists saved words A–Z by default, Newest on request, and filters them", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(HOSPITAL);
    await store.saveWord(WATER); // newest
    render(createElement(SavedScreen, { store }));
    await flush();
    let html = text(render(createElement(SavedScreen, { store })));
    expect(html.indexOf("hospital")).toBeGreaterThan(-1);
    expect(html.indexOf("hospital")).toBeLessThan(html.indexOf("water"));
    expect(html).toContain("Saved words stay on this phone.");

    pressables.find((p) => p.label === "Sort Newest")?.onPress?.();
    html = text(render(createElement(SavedScreen, { store })));
    expect(html.indexOf("water")).toBeLessThan(html.indexOf("hospital"));

    inputs.find((i) => i.label === "Filter saved words")?.onChangeText?.("hosp");
    html = text(render(createElement(SavedScreen, { store })));
    expect(html).toContain("hospital");
    expect(html).not.toContain("water");

    inputs.find((i) => i.label === "Filter saved words")?.onChangeText?.("zzz");
    html = text(render(createElement(SavedScreen, { store })));
    expect(html).toContain("No saved words match");
  });

  it("swipe left removes a word, shows Undo, and Undo restores it to the same place", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(HOSPITAL);
    await store.saveWord(WATER);
    render(createElement(SavedScreen, { store }));
    await flush();
    render(createElement(SavedScreen, { store }));
    await flush();
    // Rows render A–Z (hospital, water), one PanResponder per row in that order.
    panConfigs[1]?.onPanResponderRelease?.({}, { dx: -120, dy: 0, moveX: 200, x0: 320 });
    await flush();
    expect(await store.getSavedIds()).toEqual([HOSPITAL]);
    let html = text(render(createElement(SavedScreen, { store })));
    expect(html).toContain("Removed “water”");
    expect(row("water")).toBeUndefined();

    pressables.find((p) => p.label === "Undo")?.onPress?.();
    await flush();
    expect(await store.getSavedIds()).toEqual([WATER, HOSPITAL]);
    html = text(render(createElement(SavedScreen, { store })));
    expect(html).not.toContain("Removed “water”");
    expect(row("water")).toBeDefined();
  });

  it("a short swipe does not remove; the screen-reader Remove action does", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(HOSPITAL);
    render(createElement(SavedScreen, { store }));
    await flush();
    render(createElement(SavedScreen, { store }));
    panConfigs[0]?.onPanResponderRelease?.({}, { dx: -30, dy: 0, moveX: 290, x0: 320 });
    await flush();
    expect(await store.getSavedIds()).toEqual([HOSPITAL]);

    row("hospital")?.onAccessibilityAction?.({ nativeEvent: { actionName: "remove" } });
    await flush();
    expect(await store.getSavedIds()).toEqual([]);
  });

  it("a full left swipe removes even when PanResponder's accumulated dx is stale", async () => {
    // Web regression: Chrome can deliver the previous swipe's last touchmove late, so
    // react-native-web's PanResponder adds +133 px into dx for the whole next drag. The finger
    // still travelled 120 px left of where the drag was granted (moveX − x0), so it must remove.
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(HOSPITAL);
    render(createElement(SavedScreen, { store }));
    await flush();
    render(createElement(SavedScreen, { store }));
    panConfigs[0]?.onPanResponderRelease?.({}, { dx: 13, dy: 0, moveX: 203, x0: 323 });
    await flush();
    expect(await store.getSavedIds()).toEqual([]);
  });

  it("the Undo snackbar goes away after 5 seconds and the removal stays", async () => {
    vi.useFakeTimers();
    const store = createLocalStore(new MemoryStorage());
    await store.saveWord(HOSPITAL);
    render(createElement(SavedScreen, { store }));
    await vi.advanceTimersByTimeAsync(0);
    render(createElement(SavedScreen, { store }));
    row("hospital")?.onAccessibilityAction?.({ nativeEvent: { actionName: "remove" } });
    expect(text(render(createElement(SavedScreen, { store })))).toContain("Removed “hospital”");
    await vi.advanceTimersByTimeAsync(4900);
    expect(text(render(createElement(SavedScreen, { store })))).toContain("Removed “hospital”");
    await vi.advanceTimersByTimeAsync(200);
    const html = text(render(createElement(SavedScreen, { store })));
    expect(html).not.toContain("Removed “hospital”");
    expect(html).toContain("No saved words yet");
    expect(await store.getSavedIds()).toEqual([]);
  });

  it("opens Recent from the Saved header", () => {
    const store = createLocalStore(new MemoryStorage());
    render(createElement(SavedScreen, { store }));
    pressables.find((p) => p.label === "Recent")?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith("/recent");
  });
});

describe("Recent", () => {
  it("lists recently opened words newest first and opens one", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.addRecent(HOSPITAL);
    await store.addRecent(WATER);
    render(createElement(RecentScreen, { store }));
    await flush();
    const html = text(render(createElement(RecentScreen, { store })));
    expect(html.indexOf("water")).toBeGreaterThan(-1);
    expect(html.indexOf("water")).toBeLessThan(html.indexOf("hospital"));
    expect(html).toContain("History is kept only on this phone. Turn it off in Settings.");
    pressables.find((p) => p.text.startsWith("hospital"))?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith({ pathname: "/word/[id]", params: { id: HOSPITAL } });
  });

  it("Clear asks first; only confirming clears history and shows the empty state", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.addRecent(WATER);
    render(createElement(RecentScreen, { store }));
    await flush();
    render(createElement(RecentScreen, { store }));
    pressables.find((p) => p.label === "Clear search history")?.onPress?.();
    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(await store.getRecents()).toEqual([WATER]);
    const buttons = alertMock.mock.calls[0]?.[2] as Array<{ text: string; onPress?: () => void }>;
    buttons.find((b) => b.text === "Clear")?.onPress?.();
    await flush();
    expect(await store.getRecents()).toEqual([]);
    expect(text(render(createElement(RecentScreen, { store })))).toContain("No recent words");
  });

  it("empty state says history is off when Keep search history is off", async () => {
    const store = createLocalStore(new MemoryStorage());
    await store.setKeepHistory(false);
    render(createElement(RecentScreen, { store }));
    await flush();
    const html = text(render(createElement(RecentScreen, { store })));
    expect(html).toContain("No recent words");
    expect(html).toContain("Search history is off. Turn it on in Settings.");
  });
});
