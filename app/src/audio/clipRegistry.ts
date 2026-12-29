export type ClipAsset = number | string | { uri: string };

/**
 * Bundled pronunciation clips keyed by entry or term id.
 * Populated by `tools/audio-pack` when clips are shipped with the app.
 */
export const BUNDLED_CLIPS: Readonly<Record<string, ClipAsset>> = {};

/** Return the first bundled clip asset matching any candidate id, or `null` when absent. */
export function resolveBundledClip(
  keys: readonly (string | null | undefined)[],
  clips: Readonly<Record<string, ClipAsset>> = BUNDLED_CLIPS,
): ClipAsset | null {
  for (const raw of keys) {
    if (!raw) continue;
    const key = raw.normalize("NFC").trim();
    if (key.length > 0 && Object.prototype.hasOwnProperty.call(clips, key)) {
      return clips[key] ?? null;
    }
  }
  return null;
}
