import type { Entry } from "@mool/schema";
import * as Speech from "expo-speech";
import { BUNDLED_CLIPS, resolveBundledClip, type ClipAsset } from "./clipRegistry";
import { getVoiceClipPolicy, isEntryClipEligible, type VoiceClipPolicy } from "./voiceConfig";

export interface ClipPlayer {
  play(asset: ClipAsset): Promise<boolean> | boolean;
}

export interface PronunciationOptions {
  text: string;
  entry?: Pick<Entry, "entry_id" | "published_revision"> | undefined;
  clipKeys?: readonly string[] | undefined;
  useVoiceClips: boolean;
  policy?: VoiceClipPolicy;
  clips?: Readonly<Record<string, ClipAsset>>;
  clipPlayer?: ClipPlayer | null;
  ttsAvailable?: boolean;
  speakFn?: (text: string, opts: { language: string }) => void;
}

export type PronunciationOutcome = "clip" | "tts" | "none";

const VOICE_RETRY_MS = 1500;

/**
 * Probe `expo-speech` for an installed Hindi voice, retrying once after `retryMs`
 * if the initial list is empty (Android TTS engines can report `[]` on first query).
 * Returns a cleanup function that cancels any pending retry and ignores late results.
 */
export function probeHindiTtsAvailability(
  onResult: (available: boolean) => void,
  retryMs = VOICE_RETRY_MS,
): () => void {
  let active = true;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const probe = (retried: boolean) => {
    Speech.getAvailableVoicesAsync().then(
      (voices) => {
        if (!active) return;
        const hasHindi = voices.some((v) => v.language.toLowerCase().startsWith("hi"));
        onResult(hasHindi);
        if (hasHindi) return;
        if (voices.length === 0 && !retried) {
          retryTimer = setTimeout(() => probe(true), retryMs);
        }
      },
      () => {
        if (active) onResult(false);
      },
    );
  };
  probe(false);
  return () => {
    active = false;
    if (retryTimer) clearTimeout(retryTimer);
  };
}

let defaultClipPlayer: ClipPlayer | null = null;

/** Register or clear the runtime player used for bundled pronunciation clips. */
export function setDefaultClipPlayer(player: ClipPlayer | null): void {
  defaultClipPlayer = player;
}

function getEligibleClip({
  entry,
  clipKeys,
  useVoiceClips,
  policy,
  clips,
}: Pick<
  PronunciationOptions,
  "entry" | "clipKeys" | "useVoiceClips" | "policy" | "clips"
>): ClipAsset | null {
  if (!useVoiceClips || !clipKeys || clipKeys.length === 0) return null;
  const effectivePolicy = policy ?? getVoiceClipPolicy();
  if (!isEntryClipEligible(entry, effectivePolicy)) return null;
  return resolveBundledClip(clipKeys, clips ?? BUNDLED_CLIPS);
}

/** Return true when either an eligible bundled clip (with a registered player) or phone TTS is available. */
export function canPlayPronunciation(
  opts: Omit<PronunciationOptions, "text" | "speakFn">,
): boolean {
  if (opts.ttsAvailable) return true;
  const player = opts.clipPlayer === undefined ? defaultClipPlayer : opts.clipPlayer;
  return player !== null && getEligibleClip(opts) !== null;
}

/**
 * Play a bundled pronunciation clip when enabled, eligible, and present;
 * otherwise fall back to `expo-speech` phone TTS.
 */
export async function playPronunciation(opts: PronunciationOptions): Promise<PronunciationOutcome> {
  const clip = getEligibleClip(opts);
  const player = opts.clipPlayer === undefined ? defaultClipPlayer : opts.clipPlayer;
  if (clip !== null && player) {
    try {
      const played = await player.play(clip);
      if (played) return "clip";
    } catch {
      // Fall back to phone TTS if bundled clip playback fails.
    }
  }
  if (opts.ttsAvailable) {
    const speak = opts.speakFn ?? ((text, speechOpts) => Speech.speak(text, speechOpts));
    speak(opts.text, { language: "hi-IN" });
    return "tts";
  }
  return "none";
}
