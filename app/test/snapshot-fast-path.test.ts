import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../assets/snapshot/fixture.json" with { type: "json" };
import { createLazySearchIndex, createSearchIndex, normalizeQuery } from "@mool/search-core";
import {
  decodeSnapshotFixture,
  loadBundledSnapshot,
  parseSnapshotJsonl,
} from "../src/snapshot/loader.js";
import {
  DEFAULT_MANIFEST_URL,
  checkForSnapshotUpdate,
  loadStoredSnapshot,
  type SnapshotManifest,
} from "../src/snapshot/otaSync.js";
import {
  SnapshotProvider,
  useSnapshot,
  type SnapshotContextValue,
} from "../src/snapshot/SnapshotContext.js";
import { MemoryStorage } from "../src/store/localStore.js";
import { files } from "./fakeFileSystem.js";

const spies = vi.hoisted(() => ({
  validateEntryCalls: 0,
  createSearchIndexCalls: 0,
}));

vi.mock("@mool/schema", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mool/schema")>();
  return {
    ...actual,
    validateEntry: (value: unknown) => {
      spies.validateEntryCalls++;
      return actual.validateEntry(value);
    },
  };
});

vi.mock("@mool/search-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mool/search-core")>();
  return {
    ...actual,
    createSearchIndex: (...args: Parameters<typeof actual.createSearchIndex>) => {
      spies.createSearchIndexCalls++;
      return actual.createSearchIndex(...args);
    },
  };
});

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("expo-file-system", () => import("./fakeFileSystem.js"));

const ACTIVE_FILE = "file:///document/mool-snapshot-active.json";

function buildDownloadPayload(jsonl: string, version = 2) {
  const gz = new Uint8Array(gzipSync(Buffer.from(jsonl, "utf8")));
  const sha = createHash("sha256").update(gz).digest("hex");
  const manifest: SnapshotManifest = {
    schema_version: 1,
    latest_version: version,
    published_at: "2026-12-18T12:00:00Z",
    entry_count: jsonl.trim().split("\n").length,
    snapshot: {
      jsonl_gz_url:
        "https://github.com/piyushkumarjiit/mool/releases/download/data-v2/dictionary-v2.jsonl.gz",
      jsonl_gz_sha256: sha,
      jsonl_gz_bytes: gz.byteLength,
    },
  };
  return { gz, manifest };
}

beforeEach(() => {
  files.clear();
  spies.validateEntryCalls = 0;
  spies.createSearchIndexCalls = 0;
});

describe("snapshot fast-path", () => {
  it("parseSnapshotJsonl validates by default and skips validateEntry when validate is false", () => {
    const firstLine = `${decodeSnapshotFixture(fixture).trim().split("\n")[0]}\n`;

    expect(parseSnapshotJsonl(firstLine)).toHaveLength(1);
    expect(spies.validateEntryCalls).toBe(1);

    spies.validateEntryCalls = 0;
    expect(parseSnapshotJsonl(firstLine, { validate: false })).toHaveLength(1);
    expect(spies.validateEntryCalls).toBe(0);

    expect(() => parseSnapshotJsonl('{"invalid":true}\n')).toThrow(/Invalid snapshot entry/);
  });

  it("loadStoredSnapshot skips per-entry validateEntry", async () => {
    const firstLine = `${decodeSnapshotFixture(fixture).trim().split("\n")[0]}\n`;
    files.set(ACTIVE_FILE, JSON.stringify({ version: 2, jsonl: firstLine, entryCount: 1 }));

    const stored = await loadStoredSnapshot();
    expect(stored?.version).toBe(2);
    expect(stored?.entries).toHaveLength(1);
    expect(spies.validateEntryCalls).toBe(0);
  });

  it("loadBundledSnapshot skips per-entry validateEntry", () => {
    const bundled = loadBundledSnapshot();
    expect(bundled.entries.length).toBeGreaterThan(0);
    expect(bundled.index.size).toBe(bundled.entries.length);
    expect(spies.validateEntryCalls).toBe(0);
    expect(spies.createSearchIndexCalls).toBe(1);
  });

  it("downloaded OTA data still runs validateEntry before writing", async () => {
    const firstLine = `${decodeSnapshotFixture(fixture).trim().split("\n")[0]}\n`;
    const { gz, manifest } = buildDownloadPayload(firstLine, 2);
    const storage = new MemoryStorage();
    const fetchFn = vi.fn(async (url: string | URL | Request) =>
      String(url) === DEFAULT_MANIFEST_URL
        ? new Response(JSON.stringify(manifest), { status: 200 })
        : new Response(gz, { status: 200 }),
    ) as unknown as typeof fetch;

    const res = await checkForSnapshotUpdate({ storage, fetchFn, currentVersion: 1 });
    expect(res.status).toBe("updated");
    expect(spies.validateEntryCalls).toBe(1);

    spies.validateEntryCalls = 0;
    const badPayload = buildDownloadPayload('{"invalid":true}\n', 3);
    const badFetch = vi.fn(async (url: string | URL | Request) =>
      String(url) === DEFAULT_MANIFEST_URL
        ? new Response(JSON.stringify(badPayload.manifest), { status: 200 })
        : new Response(badPayload.gz, { status: 200 }),
    ) as unknown as typeof fetch;
    const badRes = await checkForSnapshotUpdate({
      storage,
      fetchFn: badFetch,
      currentVersion: 2,
      force: true,
    });
    expect(badRes).toMatchObject({ status: "failed", reason: "invalid-snapshot" });
    expect(spies.validateEntryCalls).toBe(1);
  });

  it("does not parse or index a stored snapshot that is not newer than minVersion", async () => {
    const firstLine = `${decodeSnapshotFixture(fixture).trim().split("\n")[0]}\n`;
    files.set(
      ACTIVE_FILE,
      JSON.stringify({ version: fixture.version, jsonl: firstLine, entryCount: 1 }),
    );

    const res = await loadStoredSnapshot({ minVersion: fixture.version });
    expect(res).toBeNull();
    expect(spies.validateEntryCalls).toBe(0);
    expect(spies.createSearchIndexCalls).toBe(0);

    const storage = new MemoryStorage();
    const fetchFn = vi.fn(
      async () => new Response(null, { status: 304 }),
    ) as unknown as typeof fetch;
    let ctx: SnapshotContextValue | undefined;
    const Capture = () => {
      ctx = useSnapshot();
      return null;
    };
    renderToStaticMarkup(
      createElement(SnapshotProvider, { storage, fetchFn, children: createElement(Capture) }),
    );
    const indexCallsBeforeSync = spies.createSearchIndexCalls;
    const syncRes = await ctx!.checkForUpdatesIfDue();
    expect(syncRes).toEqual({ status: "up-to-date", version: fixture.version, notModified: true });
    expect(spies.createSearchIndexCalls).toBe(indexCallsBeforeSync);
  });

  it("createLazySearchIndex defers createSearchIndex until search() or warm() and only builds once", () => {
    const firstLine = `${decodeSnapshotFixture(fixture).trim().split("\n")[0]}\n`;
    const entries = parseSnapshotJsonl(firstLine, { validate: false });

    const lazy = createLazySearchIndex(entries, createSearchIndex);
    expect(lazy.size).toBe(entries.length);
    expect(spies.createSearchIndexCalls).toBe(0);

    const hits = lazy.search(entries[0]!.headword);
    expect(hits[0]?.entry.headword).toBe(entries[0]!.headword);
    expect(spies.createSearchIndexCalls).toBe(1);

    lazy.warm();
    expect(spies.createSearchIndexCalls).toBe(1);
  });

  it("normalizeQuery matches ASCII and diacritic inputs", () => {
    expect(normalizeQuery("  Hospital ")).toBe("hospital");
    expect(normalizeQuery("Café")).toBe("cafe");
    expect(normalizeQuery("चिकित्सालय")).toBe("चिकित्सालय");
  });
});
