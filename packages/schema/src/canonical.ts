import { createHash } from "node:crypto";
import type { EntryPayload } from "./types.js";

export function normalizeNfcString(value: string): string {
  return value.normalize("NFC");
}

/** Recursively normalize all strings in a JSON-compatible value to Unicode NFC. */
export function normalizeNfc<T>(value: T): T {
  if (typeof value === "string") return value.normalize("NFC") as T;
  if (Array.isArray(value)) return value.map((item) => normalizeNfc(item)) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k.normalize("NFC")] = normalizeNfc(v);
    }
    return out as T;
  }
  return value;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) sorted[key] = sortKeys(val);
    }
    return sorted;
  }
  return value;
}

/** Canonical JSON (Unicode NFC, sorted object keys, compact). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(normalizeNfc(value)));
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** Compute content_sha256 for an EntryPayload. */
export function computePayloadSha256(payload: EntryPayload): string {
  return sha256Hex(canonicalJson(payload));
}
