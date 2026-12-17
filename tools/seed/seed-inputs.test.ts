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

interface ReferenceSourceEntry {
  role: string;
  name: string;
  organization: string;
  url: string;
  licence_spdx: string;
  blessing_date: string;
  blessing_channel: string;
  conditions_stated: string;
  redistribution_mode: string;
}

interface SourcesManifest {
  schema_version: number;
  allowed_data_licences: string[];
  excluded_sources: string[];
  sources: Record<string, SourceEntry>;
  reference_sources?: Record<string, ReferenceSourceEntry>;
}

const seedDir = import.meta.dirname;
const HEADWORD_RE = /^[a-z]+(?:-[a-z]+)*$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const COMPATIBLE_DATA_LICENCES = ["CC-BY-4.0", "CC-BY-3.0", "CC-BY-SA-4.0", "CC-BY-SA-3.0"];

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
    expect(manifest.allowed_data_licences.length).toBeGreaterThan(0);
    for (const licence of manifest.allowed_data_licences) {
      expect(COMPATIBLE_DATA_LICENCES, `unsupported licence ${licence}`).toContain(licence);
    }
    expect(manifest.allowed_data_licences).toEqual(
      expect.arrayContaining(["CC-BY-4.0", "CC-BY-SA-4.0"]),
    );
    expect(manifest.excluded_sources).toEqual(
      expect.arrayContaining(["shabdanjali", "freedict", "tatoeba", "coca", "bnc", "subtlex"]),
    );
    expect(manifest.excluded_sources).not.toContain("cstt");
    expect(manifest.excluded_sources).not.toContain("iitb_hindi_wordnet");
    const excludedSet = new Set(manifest.excluded_sources);
    expect(Object.keys(manifest.reference_sources ?? {})).toEqual(
      expect.arrayContaining(["cstt", "iitb_hindi_wordnet"]),
    );
    for (const [key, ref] of Object.entries(manifest.reference_sources ?? {})) {
      expect(excludedSet.has(key), `${key} must not be in excluded_sources`).toBe(false);
      expect(ref.url, `${key} url`).toMatch(/^https:\/\//);
      expect(ref.blessing_date, `${key} blessing_date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(ref.redistribution_mode, `${key} redistribution_mode`).toBe(
        "lookup_filter_only_no_bulk_copy",
      );
      expect(ref.licence_spdx, `${key} licence_spdx`).toMatch(/^LicenseRef-/);
    }
    expect(Object.keys(manifest.sources)).toEqual(
      expect.arrayContaining(["ngsl", "wordfreq", "kaikki_en_wiktionary"]),
    );
    for (const [key, src] of Object.entries(manifest.sources)) {
      expect(excludedSet.has(key), `${key} must not be in excluded_sources`).toBe(false);
      expect(src.url, `${key} url`).toMatch(/^https:\/\//);
      expect(src.version, `${key} version`).toBeTruthy();
      expect(COMPATIBLE_DATA_LICENCES, `${key} compatible licence`).toContain(src.licence_spdx);
      expect(manifest.allowed_data_licences, `${key} licence`).toContain(src.licence_spdx);
      if (src.sha256 !== null) {
        expect(src.sha256, `${key} sha256`).toMatch(SHA256_RE);
      }
    }
    expect(manifest.sources.wordfreq?.sha256).toMatch(SHA256_RE);
    expect(manifest.sources.kaikki_en_wiktionary?.sha256).toMatch(SHA256_RE);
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
        "ticket",
        "wallet",
        "warranty",
        "wifi",
      ]),
    );
    expect(stoplist).toEqual(
      expect.arrayContaining([
        "the",
        "a",
        "an",
        "of",
        "to",
        "in",
        "is",
        "are",
        "that",
        "this",
        "they",
        "was",
        "with",
        "you",
      ]),
    );
  });

  it("validates stoplist-editorial.txt", () => {
    const curated = new Set(loadWordList("curated-everyday-terms.txt"));
    const fnStop = new Set(loadWordList("stoplist-function-words.txt"));
    const editorial = loadWordList("stoplist-editorial.txt");

    expect(editorial.length).toBeGreaterThanOrEqual(20);
    expect(editorial.filter((w) => curated.has(w))).toEqual([]);
    expect(editorial.filter((w) => fnStop.has(w))).toEqual([]);

    expect(editorial).toEqual(
      expect.arrayContaining([
        "fuck",
        "fucking",
        "shit",
        "non",
        "pre",
        "anti",
        "sub",
        "un",
        "re",
        "mis",
        "lol",
        "wanna",
        "gonna",
        "gotta",
      ]),
    );
    expect(editorial).not.toContain("sex");
  });
});
