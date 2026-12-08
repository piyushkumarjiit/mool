import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface SourceEntry {
  role: string;
  name: string;
  version: string;
  url: string;
  licence_spdx: string;
  sha256: string | null;
  requires_source_ref?: boolean;
}

interface SourcesManifest {
  schema_version: number;
  allowed_data_licences: string[];
  excluded_sources: string[];
  sources: Record<string, SourceEntry>;
}

const seedDir = import.meta.dirname;
const HEADWORD_RE = /^[a-z]+(?:-[a-z]+)*$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function loadWordList(filename: string): string[] {
  const raw = readFileSync(resolve(seedDir, filename), "utf8");
  expect(raw.endsWith("\n"), `${filename} must end with LF`).toBe(true);
  expect(raw.includes("\r"), `${filename} must not contain CR`).toBe(false);
  const lines = raw.slice(0, -1).split("\n");
  for (const [idx, line] of lines.entries()) {
    expect(line, `${filename}:${idx + 1} invalid headword`).toMatch(HEADWORD_RE);
  }
  const unique = new Set(lines);
  expect(unique.size, `${filename} contains duplicates`).toBe(lines.length);
  const sorted = [...lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  expect(lines, `${filename} must be sorted`).toEqual(sorted);
  return lines;
}

describe("seed inputs (PR 5a)", () => {
  it("validates tools/seed/sources.json", () => {
    const raw = readFileSync(resolve(seedDir, "sources.json"), "utf8");
    const manifest = JSON.parse(raw) as SourcesManifest;
    expect(manifest.schema_version).toBe(1);
    expect(manifest.allowed_data_licences).toEqual(
      expect.arrayContaining(["CC-BY-4.0", "CC-BY-SA-4.0"]),
    );
    expect(manifest.excluded_sources).toEqual(
      expect.arrayContaining(["shabdanjali", "freedict", "tatoeba", "cstt", "iitb_hindi_wordnet"]),
    );
    expect(Object.keys(manifest.sources)).toEqual(
      expect.arrayContaining(["ngsl", "wordfreq", "kaikki_en_wiktionary"]),
    );
    for (const [key, src] of Object.entries(manifest.sources)) {
      expect(src.url, `${key} url`).toMatch(/^https:\/\//);
      expect(src.version, `${key} version`).toBeTruthy();
      expect(manifest.allowed_data_licences, `${key} licence`).toContain(src.licence_spdx);
      if (src.sha256 !== null) {
        expect(src.sha256, `${key} sha256`).toMatch(SHA256_RE);
      }
    }
    expect(manifest.sources.wordfreq?.sha256).toMatch(SHA256_RE);
    expect(manifest.sources.kaikki_en_wiktionary?.requires_source_ref).toBe(true);
  });

  it("validates curated-everyday-terms.txt and stoplist-function-words.txt", () => {
    const curated = loadWordList("curated-everyday-terms.txt");
    const stoplist = loadWordList("stoplist-function-words.txt");

    expect(curated.length).toBeGreaterThanOrEqual(250);
    expect(curated.length).toBeLessThanOrEqual(350);
    expect(stoplist.length).toBeGreaterThanOrEqual(120);
    expect(stoplist.length).toBeLessThanOrEqual(180);

    const stopSet = new Set(stoplist);
    const overlap = curated.filter((w) => stopSet.has(w));
    expect(overlap).toEqual([]);

    expect(curated).toEqual(
      expect.arrayContaining([
        "receipt",
        "insurance",
        "schedule",
        "password",
        "hospital",
        "privacy",
      ]),
    );
    expect(stoplist).toEqual(
      expect.arrayContaining(["the", "a", "an", "of", "to", "in", "is", "are"]),
    );
  });
});
