import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../assets/snapshot/fixture.json" with { type: "json" };
import { decodeSnapshotFixture, loadBundledSnapshot } from "../src/snapshot/loader.js";
import {
  DEFAULT_MANIFEST_URL,
  SYNC_INTERVAL_MS,
  checkForSnapshotUpdate,
  loadStoredSnapshot,
  validateManifest,
  type SnapshotManifest,
} from "../src/snapshot/otaSync.js";
import {
  SnapshotProvider,
  useSnapshot,
  type SnapshotContextValue,
} from "../src/snapshot/SnapshotContext.js";
import { computePayloadSha256, sha256Hex, type Entry } from "@mool/schema";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";
import { files, fsFaults } from "./fakeFileSystem.js";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("expo-file-system", () => import("./fakeFileSystem.js"));

const ACTIVE_FILE = "file:///document/mool-snapshot-active.json";
const STAGING_FILE = "file:///document/mool-snapshot-staging.json";
const etagRecord = (etag: string, version: number) => JSON.stringify({ etag, version });

beforeEach(() => {
  files.clear();
  fsFaults.failWrites = false;
  vi.unstubAllGlobals();
});

let cachedLines: string[] | null = null;
let cachedHospIdx = -1;

function buildV2Payload(overrideUsageNote = "Updated in v2.", targetVersion = 2) {
  if (!cachedLines) {
    cachedLines = decodeSnapshotFixture(fixture).trim().split("\n");
    cachedHospIdx = cachedLines.findIndex((l) => (JSON.parse(l) as Entry).headword === "hospital");
    if (cachedHospIdx < 0) cachedHospIdx = 0;
  }
  const lines = [...cachedLines];
  const target = JSON.parse(lines[cachedHospIdx]!) as Entry;
  target.published_revision.payload.senses[0]!.usage_note = overrideUsageNote;
  target.published_revision.content_sha256 = computePayloadSha256(
    target.published_revision.payload,
  );
  lines[cachedHospIdx] = JSON.stringify(target);
  const jsonl = `${lines.join("\n")}\n`;
  const gz = new Uint8Array(gzipSync(Buffer.from(jsonl, "utf8")));
  const sha = createHash("sha256").update(gz).digest("hex");
  const manifest: SnapshotManifest = {
    schema_version: 1,
    latest_version: targetVersion,
    published_at: "2026-12-11T12:00:00Z",
    entry_count: lines.length,
    snapshot: {
      jsonl_gz_url: `https://github.com/piyushkumarjiit/mool/releases/download/data-v${targetVersion}/dictionary-v${targetVersion}.jsonl.gz`,
      jsonl_gz_sha256: sha,
      jsonl_gz_bytes: gz.byteLength,
    },
  };
  return { jsonl, gz, sha, manifest };
}

const jsonRes = (body: unknown, status = 200, etag?: string) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...(etag ? { etag } : {}) },
  });

describe("sha256Hex", () => {
  it("matches node:crypto sha256 for empty, ASCII, and binary gzipped inputs", () => {
    const { gz } = buildV2Payload();
    for (const input of [new Uint8Array(), new TextEncoder().encode("mool-ota"), gz]) {
      expect(sha256Hex(input)).toBe(createHash("sha256").update(input).digest("hex"));
    }
  });
});

describe("OTA sync (PR 16)", () => {
  it("v2 E2E gate 2: offline check fails silently, keeps bundled snapshot and user data", async () => {
    const storage = new MemoryStorage();
    const store = createLocalStore(storage);
    await store.saveWord("01J00000000000000000000001");
    await store.addRecent("01J00000000000000000000003");
    await store.setProfile({ name: "Asha", email: "asha@example.com" });

    const fetchFn = vi.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;

    const res = await checkForSnapshotUpdate({ storage, fetchFn, currentVersion: 1 });
    expect(res.status).toBe("offline");
    expect(await loadStoredSnapshot()).toBeNull();
    expect(await store.getSavedIds()).toEqual(["01J00000000000000000000001"]);
    expect(await store.getRecents()).toEqual(["01J00000000000000000000003"]);
    expect(await store.getProfile()).toEqual({ name: "Asha", email: "asha@example.com" });

    const bundled = loadBundledSnapshot();
    expect(bundled.index.search("hospital")[0]?.entry.headword).toBe("hospital");
  });

  it("v2 E2E gate 4: downloads, verifies SHA-256, atomically swaps, and preserves user data", async () => {
    const storage = new MemoryStorage();
    const store = createLocalStore(storage);
    await store.saveWord("01J00000000000000000000001");
    const { gz, manifest } = buildV2Payload("Verified v2 note");

    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === DEFAULT_MANIFEST_URL) return jsonRes(manifest, 200, '"etag-v2"');
      if (String(url) === manifest.snapshot.jsonl_gz_url) return new Response(gz, { status: 200 });
      throw new Error(`Unexpected URL: ${String(url)}`);
    }) as unknown as typeof fetch;

    vi.stubGlobal("DecompressionStream", undefined);
    const res = await checkForSnapshotUpdate({ storage, fetchFn, currentVersion: 1 });
    expect(res.status).toBe("updated");
    if (res.status !== "updated") throw new Error("expected updated");
    expect(res.version).toBe(2);
    expect(res.entryCount).toBe(2913);
    expect(files.has(STAGING_FILE)).toBe(false);
    expect(files.has(ACTIVE_FILE)).toBe(true);
    expect(await storage.getItem("mool:snapshot:etag:v1")).toBe(etagRecord('"etag-v2"', 2));

    const stored = await loadStoredSnapshot();
    expect(stored?.version).toBe(2);
    expect(
      stored?.index.search("hospital")[0]?.entry.published_revision.payload.senses[0]?.usage_note,
    ).toBe("Verified v2 note");
    expect(await store.getSavedIds()).toEqual(["01J00000000000000000000001"]);
  });

  it("hash mismatch: rejects corrupted download without swapping or updating ETag", async () => {
    const storage = new MemoryStorage();
    await storage.setItem("mool:snapshot:etag:v1", etagRecord('"etag-v1"', 1));
    const { gz, manifest } = buildV2Payload();
    const corrupted = new Uint8Array(gz);
    const last = corrupted.length - 1;
    corrupted[last] = (corrupted[last] ?? 0) ^ 0xff;

    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === DEFAULT_MANIFEST_URL) return jsonRes(manifest, 200, '"etag-v2"');
      return new Response(corrupted, { status: 200 });
    }) as unknown as typeof fetch;

    const res = await checkForSnapshotUpdate({ storage, fetchFn, currentVersion: 1 });
    expect(res).toMatchObject({ status: "failed", reason: "hash-mismatch" });
    expect(await loadStoredSnapshot()).toBeNull();
    expect(await storage.getItem("mool:snapshot:etag:v1")).toBe(etagRecord('"etag-v1"', 1));
    expect(files.has(STAGING_FILE)).toBe(false);
  });

  it("unchanged ETag (304): sends If-None-Match and never downloads snapshot", async () => {
    const storage = new MemoryStorage();
    await storage.setItem("mool:snapshot:etag:v1", etagRecord('"etag-v1"', 1));
    const now = 1_700_000_000_000;

    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)?.["If-None-Match"]).toBe('"etag-v1"');
      return new Response(null, { status: 304 });
    }) as unknown as typeof fetch;

    const res = await checkForSnapshotUpdate({
      storage,
      fetchFn,
      currentVersion: 1,
      now: () => now,
    });
    expect(res).toEqual({ status: "up-to-date", version: 1, notModified: true });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const throttled = await checkForSnapshotUpdate({
      storage,
      fetchFn,
      currentVersion: 1,
      now: () => now + SYNC_INTERVAL_MS - 1,
    });
    expect(throttled).toEqual({ status: "skipped", reason: "throttled" });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const forced = await checkForSnapshotUpdate({
      storage,
      fetchFn,
      currentVersion: 1,
      force: true,
      now: () => now + 1000,
    });
    expect(forced).toEqual({ status: "up-to-date", version: 1, notModified: true });
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const afterHour = await checkForSnapshotUpdate({
      storage,
      fetchFn,
      currentVersion: 1,
      now: () => now + 1000 + SYNC_INTERVAL_MS,
    });
    expect(afterHour).toEqual({ status: "up-to-date", version: 1, notModified: true });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("rejects invalid manifest and entry_count mismatch without swapping", async () => {
    expect(validateManifest({ schema_version: 2 })).toBeNull();
    const { gz, manifest } = buildV2Payload();
    manifest.entry_count = 999;

    const storage = new MemoryStorage();
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === DEFAULT_MANIFEST_URL) return jsonRes(manifest, 200, '"etag-bad"');
      return new Response(gz, { status: 200 });
    }) as unknown as typeof fetch;

    const res = await checkForSnapshotUpdate({ storage, fetchFn, currentVersion: 1 });
    expect(res).toMatchObject({ status: "failed", reason: "invalid-snapshot" });
    expect(await loadStoredSnapshot()).toBeNull();
  });

  it("mid-download drop and storage errors resolve to results instead of rejecting", async () => {
    const { manifest } = buildV2Payload();
    const dropping = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === DEFAULT_MANIFEST_URL) return jsonRes(manifest, 200, '"etag-v2"');
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => {
          throw new TypeError("Network request failed");
        },
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const storage = new MemoryStorage();
    await expect(
      checkForSnapshotUpdate({ storage, fetchFn: dropping, currentVersion: 1 }),
    ).resolves.toMatchObject({ status: "offline" });
    expect(await loadStoredSnapshot()).toBeNull();

    const broken = {
      getItem: async () => {
        throw new Error("disk I/O error");
      },
      setItem: async () => {
        throw new Error("disk I/O error");
      },
      removeItem: async () => {
        throw new Error("disk I/O error");
      },
    };
    await expect(
      checkForSnapshotUpdate({ storage: broken, fetchFn: dropping, currentVersion: 1 }),
    ).resolves.toMatchObject({ status: "failed", reason: "storage-error" });
  });

  it("snapshot file write failure reports storage-error and keeps the previous state", async () => {
    const storage = new MemoryStorage();
    await storage.setItem("mool:snapshot:etag:v1", etagRecord('"etag-v1"', 1));
    const { gz, manifest } = buildV2Payload();
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === DEFAULT_MANIFEST_URL) return jsonRes(manifest, 200, '"etag-v2"');
      return new Response(gz, { status: 200 });
    }) as unknown as typeof fetch;

    fsFaults.failWrites = true;
    await expect(
      checkForSnapshotUpdate({ storage, fetchFn, currentVersion: 1 }),
    ).resolves.toMatchObject({ status: "failed", reason: "storage-error" });
    expect(files.has(ACTIVE_FILE)).toBe(false);
    expect(await loadStoredSnapshot()).toBeNull();
    expect(await storage.getItem("mool:snapshot:etag:v1")).toBe(etagRecord('"etag-v1"', 1));
  });

  it("ETag for a version newer than the loaded snapshot is not sent, so it re-downloads", async () => {
    const storage = new MemoryStorage();
    const { gz, manifest } = buildV2Payload("Recovered note");
    await storage.setItem("mool:snapshot:etag:v1", etagRecord('"etag-v2"', 2));
    files.set(ACTIVE_FILE, JSON.stringify({ version: 2, jsonl: "{not json\n", entryCount: 2 }));

    expect(await loadStoredSnapshot()).toBeNull();

    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) === DEFAULT_MANIFEST_URL) {
        if ((init?.headers as Record<string, string>)?.["If-None-Match"] === '"etag-v2"')
          return new Response(null, { status: 304 });
        return jsonRes(manifest, 200, '"etag-v2"');
      }
      return new Response(gz, { status: 200 });
    }) as unknown as typeof fetch;

    const res = await checkForSnapshotUpdate({ storage, fetchFn, currentVersion: 1, force: true });
    expect(res).toMatchObject({ status: "updated", version: 2 });
    expect((await loadStoredSnapshot())?.version).toBe(2);
  });

  it("overlapping provider checks run one at a time after hydrating the stored snapshot", async () => {
    const storage = new MemoryStorage();
    const nextVersion = fixture.version + 1;
    const { gz, manifest } = buildV2Payload("Updated in next.", nextVersion);
    const seed = vi.fn(async (url: string | URL | Request) =>
      String(url) === DEFAULT_MANIFEST_URL
        ? jsonRes(manifest, 200, '"etag-v2"')
        : new Response(gz, { status: 200 }),
    ) as unknown as typeof fetch;
    await checkForSnapshotUpdate({ storage, fetchFn: seed, currentVersion: fixture.version });
    await storage.removeItem("mool:snapshot:lastCheckAt:v1");

    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) !== DEFAULT_MANIFEST_URL) return new Response(gz, { status: 200 });
      const sent = (init?.headers as Record<string, string>)?.["If-None-Match"];
      return sent === '"etag-v2"'
        ? new Response(null, { status: 304 })
        : jsonRes(manifest, 200, '"etag-v2"');
    }) as unknown as typeof fetch;
    let ctx: SnapshotContextValue | undefined;
    const Capture = () => {
      ctx = useSnapshot();
      return null;
    };
    renderToStaticMarkup(
      createElement(SnapshotProvider, { storage, fetchFn, children: createElement(Capture) }),
    );

    const [due, forced] = await Promise.all([ctx!.checkForUpdatesIfDue(), ctx!.checkForUpdates()]);
    expect(due).toEqual({ status: "up-to-date", version: nextVersion, notModified: true });
    expect(forced).toEqual({ status: "up-to-date", version: nextVersion, notModified: true });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn).not.toHaveBeenCalledWith(manifest.snapshot.jsonl_gz_url, expect.anything());
  });
});
