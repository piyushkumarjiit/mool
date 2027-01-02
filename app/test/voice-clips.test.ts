import { existsSync } from "node:fs";
import type { Entry } from "@mool/schema";
import { afterEach, describe, expect, it, vi } from "vitest";

const speechMocks = vi.hoisted(() => ({
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
  getAvailableVoicesAsync: vi.fn(
    async (): Promise<Array<{ identifier?: string; name?: string; language: string }>> => [],
  ),
}));
const appStateMocks = vi.hoisted(() => ({
  currentState: "active",
  listeners: [] as Array<(state: string) => void>,
  remove: vi.fn(),
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("expo-speech", () => ({
  speak: speechMocks.speak,
  stop: speechMocks.stop,
  getAvailableVoicesAsync: speechMocks.getAvailableVoicesAsync,
}));
vi.mock("react-native", () => {
  const appState = {
    get currentState() {
      return appStateMocks.currentState;
    },
    addEventListener: vi.fn(function (
      this: unknown,
      _event: string,
      listener: (state: string) => void,
    ) {
      if (this !== appState) {
        throw new TypeError("AppState.addEventListener requires AppState receiver");
      }
      appStateMocks.listeners.push(listener);
      return { remove: appStateMocks.remove };
    }),
  };
  return { AppState: appState };
});

import { BUNDLED_CLIPS, resolveBundledClip } from "../src/audio/clipRegistry.js";
import {
  canPlayPronunciation,
  getCachedHindiTtsStatus,
  playPronunciation,
  probeHindiTtsAvailability,
  probeHindiTtsStatus,
  resetHindiTtsCache,
  setDefaultClipPlayer,
  stopPronunciation,
  subscribeHindiTtsStatus,
  type HindiTtsStatus,
} from "../src/audio/pronunciation.js";
import { getVoiceClipPolicy, isEntryClipEligible } from "../src/audio/voiceConfig.js";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";

function makeEntry(reviewStatus: Entry["published_revision"]["review_status"]): Entry {
  return {
    schema_version: 1,
    entry_id: "water",
    headword: "water",
    headword_norm: "water",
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
      review_status: reviewStatus,
      review_notes: "",
      reviewed_at: "2026-01-01T00:00:00Z",
      change_summary: "test",
      created_at: "2026-01-01T00:00:00Z",
      provenance: [],
      payload: {
        schema_version: 1,
        headword: "water",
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

describe("voice clip config, eligibility, and fallback", () => {
  it("defaults app voice clip policy to human-reviewed only", () => {
    expect(getVoiceClipPolicy()).toBe("reviewed");
    expect(getVoiceClipPolicy("all")).toBe("all");
    expect(getVoiceClipPolicy("none")).toBe("none");
    expect(getVoiceClipPolicy("invalid")).toBe("reviewed");

    const approved = makeEntry("approved");
    const draft = makeEntry("ai_draft");
    expect(isEntryClipEligible(approved, "reviewed")).toBe(true);
    expect(isEntryClipEligible(draft, "reviewed")).toBe(false);
    expect(isEntryClipEligible(draft, "all")).toBe(true);
    expect(isEntryClipEligible(approved, "none")).toBe(false);
    expect(isEntryClipEligible(undefined, "all")).toBe(false);
  });

  it("resolves bundled clips by first matching NFC key and works with zero clips", () => {
    expect(resolveBundledClip(["water"])).toBeNull();
    expect(resolveBundledClip([null, "missing", "water"], { water: 42 })).toBe(42);
    const nfd = "जल".normalize("NFD");
    expect(resolveBundledClip([nfd], { ["जल".normalize("NFC")]: 99 })).toBe(99);
  });

  it("plays bundled clip for approved entries and falls back to phone voice otherwise", async () => {
    const approved = makeEntry("approved");
    const draft = makeEntry("ai_draft");
    const clips = { "water:s1": 101 };
    const play = vi.fn(async () => true);
    const speakFn = vi.fn();

    expect(
      canPlayPronunciation({
        entry: approved,
        clipKeys: ["water:s1"],
        useVoiceClips: true,
        policy: "reviewed",
        clips,
        ttsAvailable: false,
      }),
    ).toBe(false);

    expect(
      canPlayPronunciation({
        entry: approved,
        clipKeys: ["water:s1"],
        useVoiceClips: true,
        policy: "reviewed",
        clips,
        clipPlayer: { play },
        ttsAvailable: false,
      }),
    ).toBe(true);

    setDefaultClipPlayer({ play });
    try {
      expect(
        canPlayPronunciation({
          entry: approved,
          clipKeys: ["water:s1"],
          useVoiceClips: true,
          policy: "reviewed",
          clips,
          ttsAvailable: false,
        }),
      ).toBe(true);
    } finally {
      setDefaultClipPlayer(null);
    }

    // Approved + clips enabled -> plays clip without calling TTS.
    const r1 = await playPronunciation({
      text: "जल",
      entry: approved,
      clipKeys: ["water:s1"],
      useVoiceClips: true,
      policy: "reviewed",
      clips,
      clipPlayer: { play },
      ttsAvailable: true,
      speakFn,
    });
    expect(r1).toBe("clip");
    expect(play).toHaveBeenCalledWith(101);
    expect(speakFn).not.toHaveBeenCalled();

    // Unreviewed entry -> no clip, falls back to phone TTS.
    const r2 = await playPronunciation({
      text: "जल",
      entry: draft,
      clipKeys: ["water:s1"],
      useVoiceClips: true,
      policy: "reviewed",
      clips,
      clipPlayer: { play },
      ttsAvailable: true,
      speakFn,
    });
    expect(r2).toBe("tts");
    expect(speakFn).toHaveBeenCalledWith("जल", { language: "hi-IN" });

    // User switch off -> phone voice only.
    speakFn.mockClear();
    const r3 = await playPronunciation({
      text: "जल",
      entry: approved,
      clipKeys: ["water:s1"],
      useVoiceClips: false,
      policy: "reviewed",
      clips,
      clipPlayer: { play },
      ttsAvailable: true,
      speakFn,
    });
    expect(r3).toBe("tts");
    expect(speakFn).toHaveBeenCalledTimes(1);

    // Clip player failure -> falls back to phone TTS.
    speakFn.mockClear();
    const r4 = await playPronunciation({
      text: "जल",
      entry: approved,
      clipKeys: ["water:s1"],
      useVoiceClips: true,
      policy: "reviewed",
      clips,
      clipPlayer: { play: async () => false },
      ttsAvailable: true,
      speakFn,
    });
    expect(r4).toBe("tts");
    expect(speakFn).toHaveBeenCalledTimes(1);
  });

  it("persists useVoiceClips switch in localStore with default true", async () => {
    const store = createLocalStore(new MemoryStorage());
    expect(await store.getUseVoiceClips()).toBe(true);
    await store.setUseVoiceClips(false);
    expect(await store.getUseVoiceClips()).toBe(false);
    await store.setUseVoiceClips(true);
    expect(await store.getUseVoiceClips()).toBe(true);
  });
});

describe("pronunciation stop, speech callbacks, and tri-state Hindi TTS cache", () => {
  afterEach(() => {
    resetHindiTtsCache();
    setDefaultClipPlayer(null);
    speechMocks.speak.mockReset();
    speechMocks.stop.mockReset();
    speechMocks.stop.mockResolvedValue(undefined);
    speechMocks.getAvailableVoicesAsync.mockReset();
    speechMocks.getAvailableVoicesAsync.mockResolvedValue([]);
    appStateMocks.currentState = "active";
    appStateMocks.listeners.length = 0;
    appStateMocks.remove.mockReset();
    vi.useRealTimers();
  });

  it("attaches expo-speech lifecycle callbacks only when explicitly provided", async () => {
    const speakFn = vi.fn();
    await playPronunciation({
      text: "जल",
      useVoiceClips: false,
      ttsAvailable: true,
      speakFn,
    });
    expect(speakFn).toHaveBeenCalledWith("जल", { language: "hi-IN" });
    expect(Object.keys(speakFn.mock.calls[0]?.[1] ?? {})).toEqual(["language"]);

    speakFn.mockClear();
    const onStart = vi.fn();
    const onDone = vi.fn();
    const onStopped = vi.fn();
    const onError = vi.fn();
    await playPronunciation({
      text: "जल",
      useVoiceClips: false,
      ttsAvailable: true,
      speakFn,
      onStart,
      onDone,
      onStopped,
      onError,
    });
    expect(speakFn).toHaveBeenCalledWith("जल", {
      language: "hi-IN",
      onStart,
      onDone,
      onStopped,
      onError,
    });
  });

  it("stopPronunciation stops clip player and Speech.stop even when clip stop fails", async () => {
    const stopClip = vi.fn(async () => {
      throw new Error("clip stop failed");
    });
    setDefaultClipPlayer({ play: vi.fn(async () => true), stop: stopClip });
    await stopPronunciation();
    expect(stopClip).toHaveBeenCalledTimes(1);
    expect(speechMocks.stop).toHaveBeenCalledTimes(1);

    const explicitStop = vi.fn(async () => {});
    speechMocks.stop.mockRejectedValueOnce(new Error("speech stop failed"));
    await expect(
      stopPronunciation({ play: vi.fn(async () => true), stop: explicitStop }),
    ).resolves.toBeUndefined();
    expect(explicitStop).toHaveBeenCalledTimes(1);
    expect(stopClip).toHaveBeenCalledTimes(1);
    expect(speechMocks.stop).toHaveBeenCalledTimes(2);
  });

  it("keeps voice status unknown on initial empty list and probe errors (no unavailable flash)", async () => {
    vi.useFakeTimers();
    const statuses: HindiTtsStatus[] = [];
    const legacyResults: boolean[] = [];

    speechMocks.getAvailableVoicesAsync
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ language: "hi-IN" }]);
    const cancel1 = probeHindiTtsStatus((s) => statuses.push(s), 100);
    await vi.advanceTimersByTimeAsync(0);
    // Must not emit "unavailable" before the retry completes.
    expect(statuses).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(statuses).toEqual(["available"]);
    cancel1();

    // Post-retry empty list emits "unavailable" once.
    statuses.length = 0;
    speechMocks.getAvailableVoicesAsync.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const cancel2 = probeHindiTtsAvailability((ok) => legacyResults.push(ok), 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(legacyResults).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(legacyResults).toEqual([false]);
    cancel2();

    // Non-empty mismatch emits "unavailable" immediately without retrying.
    statuses.length = 0;
    speechMocks.getAvailableVoicesAsync.mockResolvedValueOnce([{ language: "en-US" }]);
    const cancel3 = probeHindiTtsStatus((s) => statuses.push(s), 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toEqual(["unavailable"]);
    cancel3();

    // Probe rejection stays unknown and never emits "unavailable".
    statuses.length = 0;
    speechMocks.getAvailableVoicesAsync.mockRejectedValueOnce(new Error("tts error"));
    const cancel4 = probeHindiTtsStatus((s) => statuses.push(s), 100);
    await vi.advanceTimersByTimeAsync(500);
    expect(statuses).toEqual([]);
    cancel4();

    // Synchronous throw stays unknown.
    statuses.length = 0;
    speechMocks.getAvailableVoicesAsync.mockImplementationOnce(() => {
      throw new Error("sync failure");
    });
    const cancel5 = probeHindiTtsStatus((s) => statuses.push(s), 100);
    await vi.advanceTimersByTimeAsync(500);
    expect(statuses).toEqual([]);
    cancel5();
  });

  it("caches tri-state status across subscribers, resets cleanly, and re-probes on AppState active", async () => {
    vi.useFakeTimers();
    expect(getCachedHindiTtsStatus()).toBe("unknown");

    speechMocks.getAvailableVoicesAsync.mockResolvedValueOnce([{ language: "en-US" }]);
    const seenA: HindiTtsStatus[] = [];
    const seenB: HindiTtsStatus[] = [];
    const unsubA = subscribeHindiTtsStatus((s) => seenA.push(s), 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCachedHindiTtsStatus()).toBe("unavailable");
    expect(seenA).toEqual(["unavailable"]);
    expect(speechMocks.getAvailableVoicesAsync).toHaveBeenCalledTimes(1);

    // Second subscriber reuses session cache without re-probing.
    const unsubB = subscribeHindiTtsStatus((s) => seenB.push(s), 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(speechMocks.getAvailableVoicesAsync).toHaveBeenCalledTimes(1);
    expect(seenB).toEqual([]);

    // Returning from OS settings (background -> active) re-probes and picks up Hindi voice.
    speechMocks.getAvailableVoicesAsync.mockResolvedValueOnce([{ language: "hi-IN" }]);
    for (const listener of appStateMocks.listeners) listener("background");
    for (const listener of appStateMocks.listeners) listener("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(getCachedHindiTtsStatus()).toBe("available");
    expect(seenA).toEqual(["unavailable", "available"]);
    expect(seenB).toEqual(["available"]);

    // Unsubscribing all listeners detaches AppState subscription.
    unsubA();
    unsubB();
    expect(appStateMocks.remove).toHaveBeenCalledTimes(1);

    // Reset clears cached status and ignores stale in-flight probe results.
    const deferred: { resolve: ((v: Array<{ language: string }>) => void) | null } = {
      resolve: null,
    };
    speechMocks.getAvailableVoicesAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    subscribeHindiTtsStatus(() => {}, 100);
    resetHindiTtsCache();
    expect(getCachedHindiTtsStatus()).toBe("unknown");
    deferred.resolve?.([{ language: "hi-IN" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCachedHindiTtsStatus()).toBe("unknown");
  });

  it("clears activeProbeCancel on probe rejection or sync throw so subsequent subscribers retry", async () => {
    vi.useFakeTimers();
    const seenA: HindiTtsStatus[] = [];
    const seenB: HindiTtsStatus[] = [];

    speechMocks.getAvailableVoicesAsync.mockRejectedValueOnce(new Error("tts error"));
    const unsubA = subscribeHindiTtsStatus((s) => seenA.push(s), 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCachedHindiTtsStatus()).toBe("unknown");
    expect(seenA).toEqual([]);

    // Sync throw on next subscribe also leaves cache unknown without wedging future probes.
    speechMocks.getAvailableVoicesAsync.mockImplementationOnce(() => {
      throw new Error("sync failure");
    });
    const unsubB = subscribeHindiTtsStatus((s) => seenB.push(s), 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCachedHindiTtsStatus()).toBe("unknown");

    // Subsequent subscriber after errors can still probe and resolve.
    speechMocks.getAvailableVoicesAsync.mockResolvedValueOnce([{ language: "hi-IN" }]);
    const seenC: HindiTtsStatus[] = [];
    const unsubC = subscribeHindiTtsStatus((s) => seenC.push(s), 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCachedHindiTtsStatus()).toBe("available");
    expect(seenA).toEqual(["available"]);
    expect(seenB).toEqual(["available"]);
    expect(seenC).toEqual(["available"]);

    unsubA();
    unsubB();
    unsubC();
  });
});

describe("populated bundled clip registry", () => {
  it("bundles all 13,079 formal Hindi pronunciation clips with existing .m4a assets", () => {
    const keys = Object.keys(BUNDLED_CLIPS);
    expect(keys.length).toBe(13079);

    const sampleKey = "BDBE0D64B82445F66DE4C56071:s1";
    const resolved = resolveBundledClip(["missing-id", sampleKey]);
    expect(resolved).toBe(BUNDLED_CLIPS[sampleKey]);
    expect(typeof resolved).toBe("string");
    expect(String(resolved).endsWith(".m4a")).toBe(true);

    for (const key of keys) {
      const asset = BUNDLED_CLIPS[key];
      expect(typeof asset).toBe("string");
      expect(existsSync(String(asset))).toBe(true);
    }
  });
});
