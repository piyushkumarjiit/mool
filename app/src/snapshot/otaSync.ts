import AsyncStorage from "@react-native-async-storage/async-storage";
import { File, Paths } from "expo-file-system";
import { gunzipSync, strFromU8 } from "fflate";
import { createSearchIndex } from "@mool/search-core";
import type { KeyValueStorage } from "../store/localStore";
import { parseSnapshotJsonl, type BundledSnapshot } from "./loader";
import { sha256Hex } from "@mool/schema";

export const DEFAULT_MANIFEST_URL =
  "https://github.com/piyushkumarjiit/mool/releases/download/latest-data/manifest.json";
export const SYNC_INTERVAL_MS = 60 * 60 * 1000;

const SYNC_KEYS = {
  etag: "mool:snapshot:etag:v1",
  lastCheckAt: "mool:snapshot:lastCheckAt:v1",
} as const;

const SNAPSHOT_FILES = {
  active: "mool-snapshot-active.json",
  staging: "mool-snapshot-staging.json",
} as const;

export interface SnapshotManifest {
  schema_version: 1;
  latest_version: number;
  published_at: string;
  entry_count: number;
  snapshot: {
    jsonl_gz_url: string;
    jsonl_gz_sha256: string;
    jsonl_gz_bytes: number;
  };
}

interface StoredSnapshotRecord {
  version: number;
  jsonl: string;
  publishedAt: string;
  entryCount: number;
  sha256: string;
}

export type SyncResult =
  | { status: "skipped"; reason: "throttled" }
  | { status: "up-to-date"; version: number; notModified: boolean }
  | { status: "updated"; snapshot: BundledSnapshot; version: number; entryCount: number }
  | { status: "offline"; error: string }
  | {
      status: "failed";
      reason:
        | "bad-manifest"
        | "hash-mismatch"
        | "invalid-snapshot"
        | "http-error"
        | "decompress-error"
        | "storage-error";
      error: string;
    };

export interface SyncOptions {
  storage?: KeyValueStorage;
  fetchFn?: typeof fetch;
  manifestUrl?: string;
  now?: () => number;
  force?: boolean;
  currentVersion: number;
}

interface StoredEtag {
  etag: string;
  version: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Validate a downloaded `manifest.json` payload. */
export function validateManifest(raw: unknown): SnapshotManifest | null {
  if (!isRecord(raw) || raw.schema_version !== 1) return null;
  if (
    typeof raw.latest_version !== "number" ||
    !Number.isInteger(raw.latest_version) ||
    raw.latest_version < 1
  )
    return null;
  if (typeof raw.published_at !== "string") return null;
  if (
    typeof raw.entry_count !== "number" ||
    !Number.isInteger(raw.entry_count) ||
    raw.entry_count < 0
  )
    return null;
  if (!isRecord(raw.snapshot)) return null;
  const { jsonl_gz_url, jsonl_gz_sha256, jsonl_gz_bytes } = raw.snapshot;
  if (typeof jsonl_gz_url !== "string" || !jsonl_gz_url.startsWith("https://")) return null;
  if (typeof jsonl_gz_sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(jsonl_gz_sha256)) return null;
  if (typeof jsonl_gz_bytes !== "number" || !Number.isInteger(jsonl_gz_bytes) || jsonl_gz_bytes < 0)
    return null;
  return {
    schema_version: 1,
    latest_version: raw.latest_version,
    published_at: raw.published_at,
    entry_count: raw.entry_count,
    snapshot: { jsonl_gz_url, jsonl_gz_sha256: jsonl_gz_sha256.toLowerCase(), jsonl_gz_bytes },
  };
}

function parseStoredRecord(raw: string, minVersion?: number): BundledSnapshot | null {
  try {
    const rec = JSON.parse(raw) as Partial<StoredSnapshotRecord>;
    if (typeof rec.version !== "number" || typeof rec.jsonl !== "string") return null;
    if (typeof minVersion === "number" && rec.version <= minVersion) return null;
    // Stored snapshots were already SHA-256 verified and entry-validated before being written.
    const entries = parseSnapshotJsonl(rec.jsonl, { validate: false });
    if (typeof rec.entryCount === "number" && entries.length !== rec.entryCount) return null;
    return { version: rec.version, entries, index: createSearchIndex(entries) };
  } catch {
    return null;
  }
}

/** Load the previously swapped OTA snapshot file, skipping parse/index when not newer than `minVersion`. */
export async function loadStoredSnapshot(
  opts: { minVersion?: number } = {},
): Promise<BundledSnapshot | null> {
  try {
    const file = new File(Paths.document, SNAPSHOT_FILES.active);
    return file.exists ? parseStoredRecord(await file.text(), opts.minVersion) : null;
  } catch {
    return null;
  }
}

/** Write the record to a staging file, then move it over the active file in one step. */
async function swapInSnapshotFile(serialized: string): Promise<void> {
  const staging = new File(Paths.document, SNAPSHOT_FILES.staging);
  staging.create({ overwrite: true });
  await staging.write(serialized);
  await staging.move(new File(Paths.document, SNAPSHOT_FILES.active), { overwrite: true });
}

function parseStoredEtag(raw: string | null): StoredEtag | null {
  try {
    const rec = raw ? (JSON.parse(raw) as Partial<StoredEtag>) : null;
    return typeof rec?.etag === "string" && typeof rec.version === "number"
      ? { etag: rec.etag, version: rec.version }
      : null;
  } catch {
    return null;
  }
}

const saveEtag = (storage: KeyValueStorage, etag: string | null, version: number) =>
  etag ? storage.setItem(SYNC_KEYS.etag, JSON.stringify({ etag, version })) : Promise.resolve();

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Check GitHub Releases for a newer snapshot, verify SHA-256, and atomically swap on success.
 * Never rejects: network and storage errors resolve to `offline` / `failed` results. */
export async function checkForSnapshotUpdate(opts: SyncOptions): Promise<SyncResult> {
  try {
    return await runCheck(opts);
  } catch (err) {
    return { status: "failed", reason: "storage-error", error: msg(err) };
  }
}

async function runCheck(opts: SyncOptions): Promise<SyncResult> {
  const storage = opts.storage ?? AsyncStorage;
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  const manifestUrl = opts.manifestUrl ?? DEFAULT_MANIFEST_URL;
  const now = (opts.now ?? Date.now)();

  if (!opts.force) {
    const lastRaw = await storage.getItem(SYNC_KEYS.lastCheckAt);
    const lastAt = lastRaw ? Number(lastRaw) : NaN;
    if (Number.isFinite(lastAt) && now - lastAt < SYNC_INTERVAL_MS) {
      return { status: "skipped", reason: "throttled" };
    }
  }

  const prevEtag = parseStoredEtag(await storage.getItem(SYNC_KEYS.etag));
  const headers: Record<string, string> = {};
  if (prevEtag && prevEtag.version <= opts.currentVersion) headers["If-None-Match"] = prevEtag.etag;

  let manifestRes: Response;
  try {
    manifestRes = await fetchFn(manifestUrl, { method: "GET", headers });
  } catch (err) {
    return { status: "offline", error: msg(err) };
  }

  if (manifestRes.status === 304) {
    await storage.setItem(SYNC_KEYS.lastCheckAt, String(now));
    return { status: "up-to-date", version: opts.currentVersion, notModified: true };
  }
  if (!manifestRes.ok) {
    return { status: "failed", reason: "http-error", error: `Manifest HTTP ${manifestRes.status}` };
  }

  let manifest: SnapshotManifest | null;
  try {
    manifest = validateManifest(await manifestRes.json());
  } catch (err) {
    return { status: "failed", reason: "bad-manifest", error: msg(err) };
  }
  if (!manifest) {
    return { status: "failed", reason: "bad-manifest", error: "Invalid snapshot manifest" };
  }

  const nextEtag = manifestRes.headers.get("etag");
  await storage.setItem(SYNC_KEYS.lastCheckAt, String(now));

  if (manifest.latest_version <= opts.currentVersion) {
    await saveEtag(storage, nextEtag, manifest.latest_version);
    return { status: "up-to-date", version: opts.currentVersion, notModified: false };
  }

  let gzRes: Response;
  try {
    gzRes = await fetchFn(manifest.snapshot.jsonl_gz_url, { method: "GET" });
  } catch (err) {
    return { status: "offline", error: msg(err) };
  }
  if (!gzRes.ok) {
    return { status: "failed", reason: "http-error", error: `Snapshot HTTP ${gzRes.status}` };
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await gzRes.arrayBuffer());
  } catch (err) {
    return { status: "offline", error: msg(err) };
  }
  const actualSha = sha256Hex(bytes);
  if (actualSha !== manifest.snapshot.jsonl_gz_sha256) {
    return {
      status: "failed",
      reason: "hash-mismatch",
      error: `Expected ${manifest.snapshot.jsonl_gz_sha256}, got ${actualSha}`,
    };
  }

  let jsonl: string;
  try {
    jsonl = strFromU8(gunzipSync(bytes));
  } catch (err) {
    return { status: "failed", reason: "decompress-error", error: msg(err) };
  }

  let entries;
  try {
    entries = parseSnapshotJsonl(jsonl);
  } catch (err) {
    return { status: "failed", reason: "invalid-snapshot", error: msg(err) };
  }
  if (entries.length !== manifest.entry_count) {
    return {
      status: "failed",
      reason: "invalid-snapshot",
      error: `Expected ${manifest.entry_count} entries, got ${entries.length}`,
    };
  }

  const record: StoredSnapshotRecord = {
    version: manifest.latest_version,
    jsonl,
    publishedAt: manifest.published_at,
    entryCount: entries.length,
    sha256: actualSha,
  };
  await swapInSnapshotFile(JSON.stringify(record));
  await saveEtag(storage, nextEtag, manifest.latest_version);

  const snapshot: BundledSnapshot = {
    version: manifest.latest_version,
    entries,
    index: createSearchIndex(entries),
  };
  return { status: "updated", snapshot, version: snapshot.version, entryCount: entries.length };
}
