import type { Entry } from "@mool/schema";
import * as Speech from "expo-speech";
import { AppState } from "react-native";
import { BUNDLED_CLIPS, resolveBundledClip, type ClipAsset } from "./clipRegistry";
import { getVoiceClipPolicy, isEntryClipEligible, type VoiceClipPolicy } from "./voiceConfig";

export interface ClipPlayer {
  play(asset: ClipAsset): Promise<boolean> | boolean;
  stop?(): Promise<void> | void;
}

export interface SpeechCallbacks {
  onStart?: (() => void) | undefined;
  onDone?: (() => void) | undefined;
  onStopped?: (() => void) | undefined;
  onError?: ((error: unknown) => void) | undefined;
}

export interface SpeechSpeakOptions extends SpeechCallbacks {
  language: string;
}

export interface PronunciationOptions extends SpeechCallbacks {
  text: string;
  entry?: Pick<Entry, "entry_id" | "published_revision"> | undefined;
  clipKeys?: readonly string[] | undefined;
  useVoiceClips: boolean;
  policy?: VoiceClipPolicy;
  clips?: Readonly<Record<string, ClipAsset>>;
  clipPlayer?: ClipPlayer | null;
  ttsAvailable?: boolean;
  speakFn?: (text: string, opts: SpeechSpeakOptions) => void;
  shouldContinue?: (() => boolean) | undefined;
}

export type PronunciationOutcome = "clip" | "tts" | "none";

export type HindiTtsStatus = "unknown" | "available" | "unavailable";

const VOICE_RETRY_MS = 1500;

function runHindiTtsProbe(
  onResult: (status: Exclude<HindiTtsStatus, "unknown">) => void,
  retryMs = VOICE_RETRY_MS,
  onError?: () => void,
): () => void {
  let active = true;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const probe = (retried: boolean) => {
    let voicesPromise: ReturnType<typeof Speech.getAvailableVoicesAsync>;
    try {
      voicesPromise = Speech.getAvailableVoicesAsync();
    } catch {
      if (active) onError?.();
      return;
    }
    voicesPromise.then(
      (voices) => {
        if (!active) return;
        const hasHindi = voices.some((v) => v.language.toLowerCase().startsWith("hi"));
        if (hasHindi) {
          onResult("available");
          return;
        }
        if (voices.length === 0 && !retried) {
          retryTimer = setTimeout(() => probe(true), retryMs);
          return;
        }
        onResult("unavailable");
      },
      () => {
        // Leave voice status unknown on probe errors so the UI does not flash unavailable.
        if (active) onError?.();
      },
    );
  };
  probe(false);
  return () => {
    active = false;
    if (retryTimer) clearTimeout(retryTimer);
  };
}

/**
 * Probe `expo-speech` for an installed Hindi voice, retrying once after `retryMs`
 * if the initial list is empty (Android TTS engines can report `[]` on first query).
 * Stays `"unknown"` until a Hindi voice is found, a non-empty list has no Hindi voice,
 * or the post-retry query is still empty. Probe errors remain `"unknown"`.
 * Returns a cleanup function that cancels any pending retry and ignores late results.
 */
export function probeHindiTtsStatus(
  onResult: (status: Exclude<HindiTtsStatus, "unknown">) => void,
  retryMs = VOICE_RETRY_MS,
): () => void {
  return runHindiTtsProbe(onResult, retryMs);
}

/**
 * Legacy boolean wrapper around `probeHindiTtsStatus`.
 * Emits `true` when a Hindi voice is found and `false` only after a non-empty
 * mismatch or post-retry empty list. Does not read or mutate the session cache.
 */
export function probeHindiTtsAvailability(
  onResult: (available: boolean) => void,
  retryMs = VOICE_RETRY_MS,
): () => void {
  return probeHindiTtsStatus((status) => onResult(status === "available"), retryMs);
}

let cachedHindiTtsStatus: HindiTtsStatus = "unknown";
let hasProbedSession = false;
let activeProbeCancel: (() => void) | null = null;
let activeProbeGeneration = 0;
let appStateSubscription: { remove?: () => void } | null = null;
let lastAppState: string | null | undefined;
const voiceStatusListeners = new Set<(status: HindiTtsStatus) => void>();

function notifyVoiceStatusListeners(status: HindiTtsStatus): void {
  for (const listener of voiceStatusListeners) {
    listener(status);
  }
}

function startSessionProbe(retryMs = VOICE_RETRY_MS): void {
  if (activeProbeCancel) {
    activeProbeCancel();
    activeProbeCancel = null;
  }
  const generation = ++activeProbeGeneration;
  let settled = false;
  const cancel = runHindiTtsProbe(
    (nextStatus) => {
      if (generation !== activeProbeGeneration) return;
      settled = true;
      activeProbeCancel = null;
      hasProbedSession = true;
      if (cachedHindiTtsStatus !== nextStatus) {
        cachedHindiTtsStatus = nextStatus;
        notifyVoiceStatusListeners(nextStatus);
      }
    },
    retryMs,
    () => {
      if (generation !== activeProbeGeneration) return;
      settled = true;
      activeProbeCancel = null;
    },
  );
  if (!settled && generation === activeProbeGeneration) {
    activeProbeCancel = cancel;
  }
}

function ensureAppStateListener(retryMs = VOICE_RETRY_MS): void {
  if (appStateSubscription) return;
  if (typeof AppState?.addEventListener !== "function") return;
  lastAppState = AppState.currentState;
  const subscription = AppState.addEventListener("change", (nextState: string) => {
    const cameFromInactive = lastAppState !== "active";
    lastAppState = nextState;
    if (nextState === "active" && cameFromInactive && voiceStatusListeners.size > 0) {
      startSessionProbe(retryMs);
    }
  });
  appStateSubscription = subscription ?? null;
}

function detachAppStateListener(): void {
  if (!appStateSubscription) return;
  appStateSubscription.remove?.();
  appStateSubscription = null;
  lastAppState = undefined;
}

/** Return the session-cached tri-state Hindi TTS availability status. */
export function getCachedHindiTtsStatus(): HindiTtsStatus {
  return cachedHindiTtsStatus;
}

/**
 * Subscribe to the session-cached tri-state Hindi TTS status.
 * Starts a probe if the session has not resolved yet, and re-probes whenever
 * the app returns to `"active"` so newly installed voices are picked up.
 */
export function subscribeHindiTtsStatus(
  listener: (status: HindiTtsStatus) => void,
  retryMs = VOICE_RETRY_MS,
): () => void {
  voiceStatusListeners.add(listener);
  ensureAppStateListener(retryMs);
  if (!hasProbedSession && !activeProbeCancel) {
    startSessionProbe(retryMs);
  }
  return () => {
    voiceStatusListeners.delete(listener);
    if (voiceStatusListeners.size === 0) {
      detachAppStateListener();
    }
  };
}

/** Trigger an immediate session probe refresh without clearing the current cached status. */
export function refreshHindiTtsStatus(retryMs = VOICE_RETRY_MS): void {
  startSessionProbe(retryMs);
}

/**
 * Clear the session-cached Hindi TTS status, cancel any in-flight probe, and
 * detach listeners. Intended for unit tests so sequential cases stay isolated.
 */
export function resetHindiTtsCache(): void {
  activeProbeGeneration += 1;
  if (activeProbeCancel) {
    activeProbeCancel();
    activeProbeCancel = null;
  }
  cachedHindiTtsStatus = "unknown";
  hasProbedSession = false;
  voiceStatusListeners.clear();
  detachAppStateListener();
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
  opts: Omit<
    PronunciationOptions,
    "text" | "speakFn" | "shouldContinue" | "onStart" | "onDone" | "onStopped" | "onError"
  >,
): boolean {
  if (opts.ttsAvailable) return true;
  const player = opts.clipPlayer === undefined ? defaultClipPlayer : opts.clipPlayer;
  return player !== null && getEligibleClip(opts) !== null;
}

/**
 * Play a bundled pronunciation clip when enabled, eligible, and present;
 * otherwise fall back to `expo-speech` phone TTS. Lifecycle callbacks are
 * attached to the `expo-speech` options object only when explicitly provided.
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
  if (opts.shouldContinue && !opts.shouldContinue()) return "none";
  if (opts.ttsAvailable) {
    const speechOpts: SpeechSpeakOptions = { language: "hi-IN" };
    if (opts.onStart) speechOpts.onStart = opts.onStart;
    if (opts.onDone) speechOpts.onDone = opts.onDone;
    if (opts.onStopped) speechOpts.onStopped = opts.onStopped;
    if (opts.onError) speechOpts.onError = opts.onError;
    if (opts.speakFn) {
      opts.speakFn(opts.text, speechOpts);
    } else {
      const nativeOpts: Speech.SpeechOptions = { language: "hi-IN" };
      if (opts.onStart) nativeOpts.onStart = opts.onStart;
      if (opts.onDone) nativeOpts.onDone = opts.onDone;
      if (opts.onStopped) nativeOpts.onStopped = opts.onStopped;
      if (opts.onError) nativeOpts.onError = opts.onError;
      Speech.speak(opts.text, nativeOpts);
    }
    return "tts";
  }
  return "none";
}

/**
 * Stop any active bundled clip player (when it implements `stop`) and
 * `expo-speech` playback. Safe to call when nothing is playing or when
 * test mocks omit `Speech.stop`.
 */
export async function stopPronunciation(clipPlayer?: ClipPlayer | null): Promise<void> {
  const player = clipPlayer === undefined ? defaultClipPlayer : clipPlayer;
  if (player?.stop) {
    try {
      await player.stop();
    } catch {
      // Continue so TTS stop still runs even if clip stop fails.
    }
  }
  try {
    await Speech.stop?.();
  } catch {
    // Ignore stop errors so callers can always reset UI state cleanly.
  }
}
