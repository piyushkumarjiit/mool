import { validateEntry, type Entry } from "@mool/schema";
import { createSearchIndex, type SearchIndex } from "@mool/search-core";
import bundledFixture from "../../assets/snapshot/fixture.json";

export interface BundledSnapshotFixture {
  schema_version: number;
  version: number;
  jsonl: string;
}

export interface BundledSnapshot {
  version: number;
  entries: Entry[];
  index: SearchIndex;
}

/** Parse and validate `tools/snapshot` JSONL output into Entry records. */
export function parseSnapshotJsonl(jsonl: string): Entry[] {
  const entries: Entry[] = [];
  for (const rawLine of jsonl.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const parsed: unknown = JSON.parse(line);
    const res = validateEntry(parsed);
    if (!res.ok) {
      throw new Error(`Invalid snapshot entry: ${res.errors.join("; ")}`);
    }
    entries.push(res.value);
  }
  return entries;
}

/** Load and hydrate the bundled offline fixture snapshot. */
export function loadBundledSnapshot(): BundledSnapshot {
  const fixture = bundledFixture as BundledSnapshotFixture;
  const entries = parseSnapshotJsonl(fixture.jsonl);
  return {
    version: fixture.version,
    entries,
    index: createSearchIndex(entries),
  };
}
