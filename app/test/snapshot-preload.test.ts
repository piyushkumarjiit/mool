import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const validateEntry = vi.hoisted(() => ({ calls: 0 }));

vi.mock("@mool/schema", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mool/schema")>();
  return {
    ...actual,
    validateEntry: (value: unknown) => {
      validateEntry.calls++;
      return actual.validateEntry(value);
    },
  };
});

import { preloadBundledSnapshot } from "../src/snapshot/loader.js";

const DATA_ENTRIES = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/entries");

describe("preloadBundledSnapshot", () => {
  it("returns before decoding and then resolves every merged entry", async () => {
    const mergedCount = readdirSync(DATA_ENTRIES).filter((f) => f.endsWith(".json")).length;

    const pending = preloadBundledSnapshot();
    expect(validateEntry.calls).toBe(0);

    const snapshot = await pending;
    expect(validateEntry.calls).toBe(mergedCount);
    expect(snapshot.entries).toHaveLength(mergedCount);
    expect(snapshot.index.size).toBe(mergedCount);
    expect(snapshot.index.search("hospital")[0]?.entry.headword).toBe("hospital");
  });
});
