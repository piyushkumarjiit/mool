import { describe, expect, it } from "vitest";
import type { Entry } from "@mool/schema";
import { validEntry } from "../../schema/test/fixtures.js";
import {
  createSearchIndex,
  createSearchIndexFromJsonl,
  damerauLevenshtein,
  normalizeQuery,
} from "../src/index.js";
import vectors from "../vectors.json" with { type: "json" };

function toEntry(raw: (typeof vectors.entries)[number], idx: number): Entry {
  return {
    schema_version: 1,
    entry_id: `01J0000000000000000000000${idx}`,
    headword: raw.headword,
    headword_norm: raw.headword.toLowerCase(),
    tier: raw.tier as 1 | 2,
    freq_rank: raw.freq_rank,
    is_archived: false,
    published_revision: {
      ...validEntry.published_revision,
      payload: {
        schema_version: 1,
        headword: raw.headword,
        senses: [
          {
            sense_id: "s1",
            sense_order: 1,
            pos: raw.formal_hindi.gender ? "noun" : "verb",
            english_gloss: raw.english_gloss,
            formal_hindi:
              raw.formal_hindi as Entry["published_revision"]["payload"]["senses"][number]["formal_hindi"],
            alt_formal_hindi:
              raw.alt_formal_hindi as Entry["published_revision"]["payload"]["senses"][number]["alt_formal_hindi"],
            also_heard:
              raw.also_heard as Entry["published_revision"]["payload"]["senses"][number]["also_heard"],
            example: validEntry.published_revision.payload.senses[0]!.example,
            usage_note: "",
          },
        ],
      },
    },
    revision_history: [],
  };
}

describe("search-core vectors", () => {
  const entries = vectors.entries.map(toEntry);
  const index = createSearchIndex(entries);

  for (const vc of vectors.cases) {
    it(`vector: ${vc.name}`, () => {
      const hits = index.search(vc.query);
      expect(hits.map((h) => h.entry.headword)).toEqual(vc.expected);
    });
  }

  it("hydrates from JSONL and skips archived entries", () => {
    const archived: Entry = {
      ...entries[0]!,
      headword: "archived",
      headword_norm: "archived",
      is_archived: true,
    };
    const jsonl = [...entries, archived].map((e) => JSON.stringify(e)).join("\n") + "\n\n";
    const jsonlIndex = createSearchIndexFromJsonl(jsonl);
    expect(jsonlIndex.size).toBe(entries.length);
    expect(jsonlIndex.search("archived")).toEqual([]);
    expect(jsonlIndex.search("hospital")[0]?.matchType).toBe("exact");
  });

  it("respects limit option and normalizes NFC", () => {
    expect(index.search("h", { limit: 2 }).map((h) => h.entry.headword)).toEqual([
      "hospital",
      "hotel",
    ]);
    expect(normalizeQuery("  \u0958लम ")).toBe("क\u093cलम");
    expect(damerauLevenshtein("hospital", "hsopital", 2)).toBe(1);
    expect(damerauLevenshtein("hospital", "abcdef", 2)).toBe(3);
  });

  it("folds Latin diacritics in normalizeQuery and reverse search while preserving Devanagari", () => {
    expect(normalizeQuery("sāmān")).toBe("saman");
    expect(normalizeQuery("kārd")).toBe("kard");
    expect(normalizeQuery("आरक्षण")).toBe("आरक्षण");

    const iastEntry = toEntry(
      {
        headword: "baggage",
        tier: 1,
        freq_rank: 99,
        english_gloss: "luggage",
        formal_hindi: { devanagari: "सामान", transliteration_simple: "sāmān", gender: "m" },
        alt_formal_hindi: [],
        also_heard: [{ devanagari: "बोरा", roman: "bōrā", kind: "everyday", note: "" }],
      },
      99,
    );
    const iastIndex = createSearchIndex([iastEntry]);
    expect(iastIndex.search("saman").map((h) => h.entry.headword)).toEqual(["baggage"]);
    expect(iastIndex.search("bora").map((h) => h.entry.headword)).toEqual(["baggage"]);
  });
});
