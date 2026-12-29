import type { Entry } from "@mool/schema";
import appConfig from "../../app.json";

export type VoiceClipPolicy = "all" | "reviewed" | "none";

export const DEFAULT_VOICE_CLIP_POLICY: VoiceClipPolicy = "reviewed";

/** Return true when `value` is a supported voice clip eligibility policy. */
export function isVoiceClipPolicy(value: unknown): value is VoiceClipPolicy {
  return value === "all" || value === "reviewed" || value === "none";
}

/** Resolve the configured voice clip eligibility policy, defaulting to `"reviewed"`. */
export function getVoiceClipPolicy(override?: unknown): VoiceClipPolicy {
  if (isVoiceClipPolicy(override)) return override;
  const extra = (appConfig as { expo?: { extra?: { voiceClips?: unknown } } }).expo?.extra;
  return isVoiceClipPolicy(extra?.voiceClips) ? extra.voiceClips : DEFAULT_VOICE_CLIP_POLICY;
}

/** Return true when an entry is eligible for bundled voice clips under `policy`. */
export function isEntryClipEligible(
  entry: Pick<Entry, "published_revision"> | undefined,
  policy: VoiceClipPolicy = getVoiceClipPolicy(),
): boolean {
  if (!entry || policy === "none") return false;
  if (policy === "all") return true;
  return entry.published_revision.review_status === "approved";
}
