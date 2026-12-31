import { gunzipSync, strFromU8 } from "fflate";
import { validateEntry, type Entry } from "@mool/schema";
import { createLazySearchIndex, createSearchIndex, type SearchIndex } from "@mool/search-core";
import bundledFixture from "../../assets/snapshot/fixture.json";

export interface BundledSnapshotFixture {
  schema_version: number;
  version: number;
  jsonl?: string;
  jsonl_gz_base64?: string;
}

export interface BundledSnapshot {
  version: number;
  entries: Entry[];
  index: SearchIndex;
}

function decodeBase64(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/** Decode a bundled snapshot fixture from `jsonl_gz_base64` or plain `jsonl`. */
export function decodeSnapshotFixture(fixture: BundledSnapshotFixture): string {
  if (typeof fixture.jsonl_gz_base64 === "string" && fixture.jsonl_gz_base64.length > 0) {
    return strFromU8(gunzipSync(decodeBase64(fixture.jsonl_gz_base64)));
  }
  if (typeof fixture.jsonl === "string") {
    return fixture.jsonl;
  }
  throw new Error("Snapshot fixture must provide jsonl_gz_base64 or jsonl");
}

/** Parse `tools/snapshot` JSONL output into Entry records, validating each entry by default. */
export function parseSnapshotJsonl(jsonl: string, opts: { validate?: boolean } = {}): Entry[] {
  const validate = opts.validate ?? true;
  const entries: Entry[] = [];
  for (const rawLine of jsonl.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const parsed: unknown = JSON.parse(line);
    if (validate) {
      const res = validateEntry(parsed);
      if (!res.ok) {
        throw new Error(`Invalid snapshot entry: ${res.errors.join("; ")}`);
      }
      entries.push(res.value);
    } else {
      entries.push(parsed as Entry);
    }
  }
  return entries;
}

let cachedBundledSnapshot: BundledSnapshot | null = null;

export interface LoadSnapshotOptions {
  /** Defer `createSearchIndex` until first query or background `warm()`. */
  lazyIndex?: boolean;
}

/** Load and hydrate the bundled offline fixture snapshot (already validated at build time). */
export function loadBundledSnapshot(opts: LoadSnapshotOptions = {}): BundledSnapshot {
  if (cachedBundledSnapshot) {
    if (!opts.lazyIndex && "warm" in cachedBundledSnapshot.index) {
      (cachedBundledSnapshot.index as { warm(): void }).warm();
    }
    return cachedBundledSnapshot;
  }
  const fixture = bundledFixture as BundledSnapshotFixture;
  const entries = parseSnapshotJsonl(decodeSnapshotFixture(fixture), { validate: false });
  cachedBundledSnapshot = {
    version: fixture.version,
    entries,
    index: opts.lazyIndex
      ? createLazySearchIndex(entries, createSearchIndex)
      : createSearchIndex(entries),
  };
  return cachedBundledSnapshot;
}

/** Decode the bundled snapshot on a later macrotask so the first frame renders before the work. */
export function preloadBundledSnapshot(opts: LoadSnapshotOptions = {}): Promise<BundledSnapshot> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(loadBundledSnapshot(opts));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }, 0);
  });
}
