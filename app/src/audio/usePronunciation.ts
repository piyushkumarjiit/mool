import { useCallback, useEffect, useRef, useState } from "react";
import {
  canPlayPronunciation,
  getCachedHindiTtsStatus,
  playPronunciation,
  stopPronunciation,
  subscribeHindiTtsStatus,
  type ClipPlayer,
  type HindiTtsStatus,
  type PronunciationOptions,
} from "./pronunciation";

export type PronunciationStatus = "idle" | "playing" | "error";

export interface UsePronunciationOptions {
  /**
   * Optional scope key (for example `${entryId}:${senseId}`).
   * When this changes, any active playback stops and state resets to idle.
   */
  scopeKey?: string | undefined;
  /** Optional clip player override (defaults to the registered runtime player). */
  clipPlayer?: ClipPlayer | null | undefined;
  /** Optional retry delay passed to the Hindi TTS voice probe. */
  retryMs?: number | undefined;
  /** Optional override for the speak function (primarily for tests). */
  speakFn?: PronunciationOptions["speakFn"];
}

export interface PronunciationPlayRequest extends Omit<
  PronunciationOptions,
  | "ttsAvailable"
  | "speakFn"
  | "shouldContinue"
  | "clipPlayer"
  | "onStart"
  | "onDone"
  | "onStopped"
  | "onError"
> {
  /** Stable identifier for the tapped control (e.g. `"wotd"`, `"formal"`, `"alt:0"`). */
  key: string;
}

export interface UsePronunciationResult {
  voiceStatus: HindiTtsStatus;
  ttsAvailable: boolean;
  activeKey: string | null;
  status: PronunciationStatus;
  play: (req: PronunciationPlayRequest) => Promise<void>;
  stop: () => Promise<void>;
  isPlaying: (key: string) => boolean;
}

/**
 * Shared pronunciation state hook with session-cached tri-state Hindi TTS
 * status, play/stop toggling on re-tap, and automatic cleanup on new play,
 * scope change (e.g. sense switch), or unmount.
 */
export function usePronunciation(opts: UsePronunciationOptions = {}): UsePronunciationResult {
  const { scopeKey, clipPlayer, retryMs, speakFn } = opts;
  const [voiceStatus, setVoiceStatus] = useState<HindiTtsStatus>(() => getCachedHindiTtsStatus());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [status, setStatus] = useState<PronunciationStatus>("idle");

  const mountedRef = useRef(true);
  const playbackIdRef = useRef(0);
  const voiceStatusRef = useRef(voiceStatus);
  const activeKeyRef = useRef(activeKey);
  const statusRef = useRef(status);
  const clipPlayerRef = useRef(clipPlayer);
  const speakFnRef = useRef(speakFn);
  const prevScopeKeyRef = useRef(scopeKey);

  voiceStatusRef.current = voiceStatus;
  activeKeyRef.current = activeKey;
  statusRef.current = status;
  clipPlayerRef.current = clipPlayer;
  speakFnRef.current = speakFn;

  useEffect(() => {
    mountedRef.current = true;
    const cached = getCachedHindiTtsStatus();
    voiceStatusRef.current = cached;
    setVoiceStatus((prev) => (prev === cached ? prev : cached));
    const unsubscribe = subscribeHindiTtsStatus((next) => {
      if (!mountedRef.current) return;
      voiceStatusRef.current = next;
      setVoiceStatus(next);
    }, retryMs);
    return () => {
      mountedRef.current = false;
      unsubscribe();
      const shouldStop = activeKeyRef.current !== null || statusRef.current === "playing";
      if (shouldStop) {
        playbackIdRef.current += 1;
        activeKeyRef.current = null;
        statusRef.current = "idle";
        void stopPronunciation(clipPlayerRef.current);
      }
    };
  }, [retryMs]);

  const stop = useCallback(async () => {
    playbackIdRef.current += 1;
    const shouldStopNative = activeKeyRef.current !== null || statusRef.current === "playing";
    activeKeyRef.current = null;
    statusRef.current = "idle";
    if (mountedRef.current) {
      setActiveKey(null);
      setStatus("idle");
    }
    if (shouldStopNative) {
      await stopPronunciation(clipPlayerRef.current);
    }
  }, []);

  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    if (activeKeyRef.current !== null || statusRef.current !== "idle") {
      void stop();
    }
  }, [scopeKey, stop]);

  const play = useCallback(
    async (req: PronunciationPlayRequest) => {
      const wasPlaying = statusRef.current === "playing";
      if (wasPlaying && activeKeyRef.current === req.key) {
        await stop();
        return;
      }

      const ttsAvailable = voiceStatusRef.current === "available";
      const player = clipPlayerRef.current;
      const canPlay = canPlayPronunciation({
        entry: req.entry,
        clipKeys: req.clipKeys,
        useVoiceClips: req.useVoiceClips,
        ...(req.policy !== undefined ? { policy: req.policy } : {}),
        ...(req.clips !== undefined ? { clips: req.clips } : {}),
        ...(player !== undefined ? { clipPlayer: player } : {}),
        ttsAvailable,
      });
      if (!canPlay) {
        if (wasPlaying) await stop();
        return;
      }

      const myId = ++playbackIdRef.current;
      const isCurrent = () => mountedRef.current && playbackIdRef.current === myId;

      if (wasPlaying) {
        activeKeyRef.current = null;
        statusRef.current = "idle";
        await stopPronunciation(player);
        if (!isCurrent()) return;
      }

      activeKeyRef.current = req.key;
      statusRef.current = "playing";
      if (mountedRef.current) {
        setActiveKey(req.key);
        setStatus("playing");
      }

      const playOpts: PronunciationOptions = {
        text: req.text,
        entry: req.entry,
        clipKeys: req.clipKeys,
        useVoiceClips: req.useVoiceClips,
        ...(req.policy !== undefined ? { policy: req.policy } : {}),
        ...(req.clips !== undefined ? { clips: req.clips } : {}),
        ...(player !== undefined ? { clipPlayer: player } : {}),
        ...(speakFnRef.current !== undefined ? { speakFn: speakFnRef.current } : {}),
        shouldContinue: isCurrent,
        ttsAvailable,
        onStart: () => {
          if (!isCurrent()) return;
          activeKeyRef.current = req.key;
          statusRef.current = "playing";
          setActiveKey(req.key);
          setStatus("playing");
        },
        onDone: () => {
          if (!isCurrent()) return;
          activeKeyRef.current = null;
          statusRef.current = "idle";
          setActiveKey(null);
          setStatus("idle");
        },
        onStopped: () => {
          if (!isCurrent()) return;
          activeKeyRef.current = null;
          statusRef.current = "idle";
          setActiveKey(null);
          setStatus("idle");
        },
        onError: () => {
          if (!isCurrent()) return;
          activeKeyRef.current = null;
          statusRef.current = "error";
          setActiveKey(null);
          setStatus("error");
        },
      };

      try {
        const outcome = await playPronunciation(playOpts);
        if (!isCurrent()) return;
        if (outcome === "clip" || outcome === "none") {
          activeKeyRef.current = null;
          statusRef.current = "idle";
          setActiveKey(null);
          setStatus("idle");
        }
      } catch {
        if (!isCurrent()) return;
        activeKeyRef.current = null;
        statusRef.current = "error";
        setActiveKey(null);
        setStatus("error");
      }
    },
    [stop],
  );

  const isPlaying = useCallback(
    (key: string) => activeKey === key && status === "playing",
    [activeKey, status],
  );

  return {
    voiceStatus,
    ttsAvailable: voiceStatus === "available",
    activeKey,
    status,
    play,
    stop,
    isPlaying,
  };
}
