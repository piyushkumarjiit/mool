import type { Entry } from "@mool/schema";
import { describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("expo-speech", () => ({
  speak: vi.fn(),
  getAvailableVoicesAsync: vi.fn(async () => []),
}));

import { resolveBundledClip } from "../src/audio/clipRegistry.js";
import {
  canPlayPronunciation,
  playPronunciation,
  setDefaultClipPlayer,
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
