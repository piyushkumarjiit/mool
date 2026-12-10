import { validateEntry, type Entry } from "@mool/schema";
import { createSearchIndex, type SearchIndex } from "@mool/search-core";
import bundledFixture from "../../assets/snapshot/fixture.json";

export interface BundledSnapshotFixture {
  schema_version: number;
  version: number;
  jsonl: string;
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
    if (!res.value.is_archived && res.value.published_revision.review_status === "approved") {
      entries.push(res.value);
    }
  }
  return entries;
}

/** Hydrate a `@mool/search-core` SearchIndex from snapshot JSONL text. */
export function hydrateSearchIndex(jsonl: string): SearchIndex {
  return createSearchIndex(parseSnapshotJsonl(jsonl));
}

/** Load and hydrate the bundled offline fixture snapshot. */
export function loadBundledSnapshot(): { version: number; entries: Entry[]; index: SearchIndex } {
  const fixture = bundledFixture as BundledSnapshotFixture;
  const entries = parseSnapshotJsonl(fixture.jsonl);
  return {
    version: fixture.version,
    entries,
    index: createSearchIndex(entries),
  };
}
