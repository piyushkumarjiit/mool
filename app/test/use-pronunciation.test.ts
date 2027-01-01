import type { Entry } from "@mool/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hookRuntime = vi.hoisted(() => {
  const slots: unknown[] = [];
  const depsSlots: Array<ReadonlyArray<unknown> | undefined> = [];
  const cleanups: Array<(() => void) | undefined> = [];
  const pendingEffects: Array<{ idx: number; effect: () => unknown }> = [];
  let cursor = 0;

  const sameDeps = (a?: ReadonlyArray<unknown>, b?: ReadonlyArray<unknown>) => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  return {
    reset() {
      slots.length = 0;
      depsSlots.length = 0;
      cleanups.length = 0;
      pendingEffects.length = 0;
      cursor = 0;
    },
    beginRender() {
      cursor = 0;
      pendingEffects.length = 0;
    },
    flushEffects() {
      for (const { idx, effect } of pendingEffects) {
        cleanups[idx]?.();
        const cleanup = effect();
        cleanups[idx] = typeof cleanup === "function" ? (cleanup as () => void) : undefined;
      }
      pendingEffects.length = 0;
    },
    unmount() {
      for (let i = 0; i < cleanups.length; i += 1) {
        cleanups[i]?.();
        cleanups[i] = undefined;
      }
    },
    useState<T>(init: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => T)() : init;
      return [
        slots[i] as T,
        (next) => {
          slots[i] = typeof next === "function" ? (next as (prev: T) => T)(slots[i] as T) : next;
        },
      ];
    },
    useRef<T>(init: T): { current: T } {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: init };
      return slots[i] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T): T {
      cursor++;
      return fn;
    },
    useEffect(effect: () => unknown, deps?: ReadonlyArray<unknown>) {
      const i = cursor++;
      if (!(i in depsSlots) || !sameDeps(depsSlots[i], deps)) {
        depsSlots[i] = deps;
        pendingEffects.push({ idx: i, effect });
      }
    },
  };
});

const speechMocks = vi.hoisted(() => ({
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
  getAvailableVoicesAsync: vi.fn(async (): Promise<Array<{ language: string }>> => []),
}));

const rnMocks = vi.hoisted(() => ({
  platformOS: "android" as "android" | "ios",
  sendIntent: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
  appState: "active",
  appStateListeners: [] as Array<(state: string) => void>,
  appStateRemove: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: hookRuntime.useState,
    useRef: hookRuntime.useRef,
    useCallback: hookRuntime.useCallback,
    useEffect: hookRuntime.useEffect,
  };
});

vi.mock("expo-speech", () => ({
  speak: speechMocks.speak,
  stop: speechMocks.stop,
  getAvailableVoicesAsync: speechMocks.getAvailableVoicesAsync,
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return rnMocks.platformOS;
    },
  },
  Linking: {
    sendIntent: rnMocks.sendIntent,
    openSettings: rnMocks.openSettings,
  },
  AppState: {
    get currentState() {
      return rnMocks.appState;
    },
    addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
      rnMocks.appStateListeners.push(listener);
      return { remove: rnMocks.appStateRemove };
    }),
  },
}));

import {
  resetHindiTtsCache,
  setDefaultClipPlayer,
  type SpeechSpeakOptions,
} from "../src/audio/pronunciation.js";
import {
  usePronunciation,
  type UsePronunciationOptions,
  type UsePronunciationResult,
} from "../src/audio/usePronunciation.js";
import { openVoiceSettings } from "../src/audio/voiceSettings.js";

function renderHook(opts?: UsePronunciationOptions): UsePronunciationResult {
  hookRuntime.beginRender();
  const result = usePronunciation(opts);
  hookRuntime.flushEffects();
  return result;
}

function makeApprovedEntry(entryId = "water"): Entry {
  return {
    schema_version: 1,
    entry_id: entryId,
    headword: entryId,
    headword_norm: entryId,
    tier: 1,
    freq_rank: 1,
    is_archived: false,
    published_revision: {
      revision_id: "rev-1",
      revision_number: 1,
      parent_revision_id: null,
      content_sha256: "0".repeat(64),
      licence_spdx: "CC-BY-SA-4.0",
      author_type: "human",
      author_handle: "ed1",
      author_model: null,
      reviewer_handle: "rev1",
      self_approval_basis: null,
      review_status: "approved",
      review_notes: "",
      reviewed_at: "2026-01-01T00:00:00Z",
      change_summary: "test",
      created_at: "2026-01-01T00:00:00Z",
      provenance: [],
      payload: {
        schema_version: 1,
        headword: entryId,
        senses: [
          {
            sense_id: "s1",
            sense_order: 1,
            pos: "noun",
            english_gloss: "clear liquid",
            formal_hindi: {
              devanagari: "जल",
              transliteration_simple: "jal",
              gender: "m",
            },
            alt_formal_hindi: [],
            also_heard: [],
            example: {
              hindi_devanagari: "जल ही जीवन है।",
              hindi_transliteration_simple: "jal hi jeevan hai.",
              english: "Water is life.",
            },
            usage_note: "",
          },
        ],
      },
    },
    revision_history: [],
  };
}

describe("usePronunciation hook", () => {
  beforeEach(() => {
    hookRuntime.reset();
    resetHindiTtsCache();
    setDefaultClipPlayer(null);
    speechMocks.speak.mockReset();
    speechMocks.stop.mockReset();
    speechMocks.stop.mockResolvedValue(undefined);
    speechMocks.getAvailableVoicesAsync.mockReset();
    speechMocks.getAvailableVoicesAsync.mockResolvedValue([]);
    rnMocks.platformOS = "android";
    rnMocks.sendIntent.mockReset();
    rnMocks.sendIntent.mockResolvedValue(undefined);
    rnMocks.openSettings.mockReset();
    rnMocks.openSettings.mockResolvedValue(undefined);
    rnMocks.appState = "active";
    rnMocks.appStateListeners.length = 0;
    rnMocks.appStateRemove.mockReset();
  });

  afterEach(() => {
    hookRuntime.unmount();
    resetHindiTtsCache();
    setDefaultClipPlayer(null);
    vi.useRealTimers();
  });

  it("tracks tri-state voiceStatus (unknown -> available/unavailable) and reuses cache across mounts", async () => {
    vi.useFakeTimers();
    speechMocks.getAvailableVoicesAsync
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ language: "hi-IN" }]);

    const first = renderHook({ retryMs: 100 });
    expect(first.voiceStatus).toBe("unknown");
    expect(first.ttsAvailable).toBe(false);

    await vi.advanceTimersByTimeAsync(0);
    expect(renderHook({ retryMs: 100 }).voiceStatus).toBe("unknown");

    await vi.advanceTimersByTimeAsync(100);
    const available = renderHook({ retryMs: 100 });
    expect(available.voiceStatus).toBe("available");
    expect(available.ttsAvailable).toBe(true);
    expect(speechMocks.getAvailableVoicesAsync).toHaveBeenCalledTimes(2);

    // Remounting in the same session starts immediately as "available" without re-probing.
    hookRuntime.unmount();
    hookRuntime.reset();
    const second = renderHook({ retryMs: 100 });
    expect(second.voiceStatus).toBe("available");
    expect(speechMocks.getAvailableVoicesAsync).toHaveBeenCalledTimes(2);
  });

  it("transitions to unavailable on non-empty mismatch and updates on AppState active", async () => {
    vi.useFakeTimers();
    speechMocks.getAvailableVoicesAsync.mockResolvedValueOnce([{ language: "en-US" }]);
    renderHook({ retryMs: 100 });
    await vi.advanceTimersByTimeAsync(0);
    expect(renderHook({ retryMs: 100 }).voiceStatus).toBe("unavailable");

    speechMocks.getAvailableVoicesAsync.mockResolvedValueOnce([{ language: "hi-IN" }]);
    for (const listener of rnMocks.appStateListeners) listener("background");
    for (const listener of rnMocks.appStateListeners) listener("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(renderHook({ retryMs: 100 }).voiceStatus).toBe("available");
  });

  it("plays TTS with callbacks, handles onDone/onStopped/onError, and toggles play -> stop on re-tap", async () => {
    vi.useFakeTimers();
    speechMocks.getAvailableVoicesAsync.mockResolvedValue([{ language: "hi-IN" }]);
    renderHook();
    await vi.advanceTimersByTimeAsync(0);

    let hook = renderHook();
    await hook.play({ key: "formal", text: "जल", useVoiceClips: false });
    expect(speechMocks.speak).toHaveBeenCalledTimes(1);
    const opts1 = speechMocks.speak.mock.calls[0]?.[1] as SpeechSpeakOptions;
    expect(opts1.language).toBe("hi-IN");
    hook = renderHook();
    expect(hook.activeKey).toBe("formal");
    expect(hook.status).toBe("playing");
    expect(hook.isPlaying("formal")).toBe(true);

    // Re-tapping active key toggles to stop.
    await hook.play({ key: "formal", text: "जल", useVoiceClips: false });
    expect(speechMocks.stop).toHaveBeenCalledTimes(1);
    hook = renderHook();
    expect(hook.activeKey).toBeNull();
    expect(hook.status).toBe("idle");
    expect(hook.isPlaying("formal")).toBe(false);

    // onDone returns to idle.
    await hook.play({ key: "formal", text: "जल", useVoiceClips: false });
    const opts2 = speechMocks.speak.mock.calls[1]?.[1] as SpeechSpeakOptions;
    opts2.onDone?.();
    hook = renderHook();
    expect(hook.activeKey).toBeNull();
    expect(hook.status).toBe("idle");

    // onError records error status and clears activeKey.
    await hook.play({ key: "formal", text: "जल", useVoiceClips: false });
    const opts3 = speechMocks.speak.mock.calls[2]?.[1] as SpeechSpeakOptions;
    opts3.onError?.(new Error("synthesis error"));
    hook = renderHook();
    expect(hook.activeKey).toBeNull();
    expect(hook.status).toBe("error");
  });

  it("stops prior audio on new play and ignores stale callbacks from the superseded play", async () => {
    vi.useFakeTimers();
    speechMocks.getAvailableVoicesAsync.mockResolvedValue([{ language: "hi-IN" }]);
    renderHook();
    await vi.advanceTimersByTimeAsync(0);

    let hook = renderHook();
    await hook.play({ key: "formal", text: "जल", useVoiceClips: false });
    const firstOpts = speechMocks.speak.mock.calls[0]?.[1] as SpeechSpeakOptions;

    await hook.play({ key: "example", text: "जल ही जीवन है।", useVoiceClips: false });
    expect(speechMocks.stop).toHaveBeenCalledTimes(1);
    expect(speechMocks.speak).toHaveBeenCalledTimes(2);
    hook = renderHook();
    expect(hook.activeKey).toBe("example");
    expect(hook.status).toBe("playing");

    // Late callbacks from the stopped first play must not clobber the active second play.
    firstOpts.onStopped?.();
    firstOpts.onDone?.();
    firstOpts.onError?.(new Error("stale"));
    hook = renderHook();
    expect(hook.activeKey).toBe("example");
    expect(hook.status).toBe("playing");

    const secondOpts = speechMocks.speak.mock.calls[1]?.[1] as SpeechSpeakOptions;
    secondOpts.onStopped?.();
    hook = renderHook();
    expect(hook.activeKey).toBeNull();
    expect(hook.status).toBe("idle");
  });

  it("stops playback on scopeKey change (sense switch) and on unmount", async () => {
    vi.useFakeTimers();
    speechMocks.getAvailableVoicesAsync.mockResolvedValue([{ language: "hi-IN" }]);
    renderHook({ scopeKey: "water:s1" });
    await vi.advanceTimersByTimeAsync(0);

    let hook = renderHook({ scopeKey: "water:s1" });
    await hook.play({ key: "formal", text: "जल", useVoiceClips: false });
    expect(renderHook({ scopeKey: "water:s1" }).isPlaying("formal")).toBe(true);

    // Changing scopeKey stops active audio.
    hook = renderHook({ scopeKey: "water:s2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(speechMocks.stop).toHaveBeenCalledTimes(1);
    expect(renderHook({ scopeKey: "water:s2" }).activeKey).toBeNull();

    // Unmounting stops active audio.
    await hook.play({ key: "formal", text: "जल", useVoiceClips: false });
    expect(renderHook({ scopeKey: "water:s2" }).isPlaying("formal")).toBe(true);
    hookRuntime.unmount();
    expect(speechMocks.stop).toHaveBeenCalledTimes(2);
  });

  it("plays eligible bundled clips while voiceStatus is unavailable and stops clip player", async () => {
    vi.useFakeTimers();
    speechMocks.getAvailableVoicesAsync.mockResolvedValue([{ language: "en-US" }]);
    const deferred: { resolve: ((played: boolean) => void) | null } = { resolve: null };
    const playClip = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    const stopClip = vi.fn(async () => {});
    const clipPlayer = { play: playClip, stop: stopClip };

    renderHook({ clipPlayer });
    await vi.advanceTimersByTimeAsync(0);
    const hook = renderHook({ clipPlayer });
    expect(hook.voiceStatus).toBe("unavailable");

    const playPromise = hook.play({
      key: "formal",
      text: "जल",
      entry: makeApprovedEntry("water"),
      clipKeys: ["water:s1"],
      useVoiceClips: true,
      policy: "reviewed",
      clips: { "water:s1": 77 },
    });
    expect(playClip).toHaveBeenCalledWith(77);
    expect(renderHook({ clipPlayer }).isPlaying("formal")).toBe(true);

    await hook.stop();
    expect(stopClip).toHaveBeenCalledTimes(1);
    deferred.resolve?.(true);
    await playPromise;
    expect(renderHook({ clipPlayer }).activeKey).toBeNull();
    expect(speechMocks.speak).not.toHaveBeenCalled();
  });

  it("does not fall back to TTS when stopped while a bundled clip is playing", async () => {
    vi.useFakeTimers();
    speechMocks.getAvailableVoicesAsync.mockResolvedValue([{ language: "hi-IN" }]);
    const deferred: {
      resolve: ((played: boolean) => void) | null;
      reject: ((err: unknown) => void) | null;
    } = { resolve: null, reject: null };
    const playClip = vi.fn(
      () =>
        new Promise<boolean>((resolve, reject) => {
          deferred.resolve = resolve;
          deferred.reject = reject;
        }),
    );
    const clipPlayer = { play: playClip, stop: vi.fn(async () => {}) };

    renderHook({ clipPlayer });
    await vi.advanceTimersByTimeAsync(0);
    let hook = renderHook({ clipPlayer });
    expect(hook.ttsAvailable).toBe(true);

    // Case 1: stop() while clip is pending, then clip resolves false.
    const p1 = hook.play({
      key: "formal",
      text: "जल",
      entry: makeApprovedEntry("water"),
      clipKeys: ["water:s1"],
      useVoiceClips: true,
      policy: "reviewed",
      clips: { "water:s1": 77 },
    });
    await hook.stop();
    deferred.resolve?.(false);
    await p1;
    hook = renderHook({ clipPlayer });
    expect(speechMocks.speak).not.toHaveBeenCalled();
    expect(hook.status).toBe("idle");
    expect(hook.activeKey).toBeNull();

    // Case 2: stop() while clip is pending, then clip rejects.
    const p2 = hook.play({
      key: "formal",
      text: "जल",
      entry: makeApprovedEntry("water"),
      clipKeys: ["water:s1"],
      useVoiceClips: true,
      policy: "reviewed",
      clips: { "water:s1": 77 },
    });
    await hook.stop();
    deferred.reject?.(new Error("aborted"));
    await p2;
    hook = renderHook({ clipPlayer });
    expect(speechMocks.speak).not.toHaveBeenCalled();
    expect(hook.status).toBe("idle");
    expect(hook.activeKey).toBeNull();
  });
});

describe("openVoiceSettings", () => {
  beforeEach(() => {
    rnMocks.platformOS = "android";
    rnMocks.sendIntent.mockReset();
    rnMocks.sendIntent.mockResolvedValue(undefined);
    rnMocks.openSettings.mockReset();
    rnMocks.openSettings.mockResolvedValue(undefined);
  });

  it("opens Android TTS settings intent and falls back to app settings on failure", async () => {
    await openVoiceSettings();
    expect(rnMocks.sendIntent).toHaveBeenCalledWith("com.android.settings.TTS_SETTINGS");
    expect(rnMocks.openSettings).not.toHaveBeenCalled();

    rnMocks.sendIntent.mockRejectedValueOnce(new Error("no activity"));
    await openVoiceSettings();
    expect(rnMocks.openSettings).toHaveBeenCalledTimes(1);
  });

  it("opens app settings directly on iOS", async () => {
    rnMocks.platformOS = "ios";
    await openVoiceSettings();
    expect(rnMocks.sendIntent).not.toHaveBeenCalled();
    expect(rnMocks.openSettings).toHaveBeenCalledTimes(1);
  });
});
