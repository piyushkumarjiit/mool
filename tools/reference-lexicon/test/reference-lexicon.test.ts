import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canonicalDevanagariKey,
  cleanDevanagariCandidates,
  mergeReferenceLexicons,
  parseReferenceFile,
  runReferenceLexiconCli,
  type OfficialHintRecord,
} from "../src/index.js";

describe("tools/reference-lexicon", () => {
  it("filters collectionSource strictly and cleans multi-term / Kruti Dev noise", () => {
    const csv =
      'srcLanguage,tgtLanguage,srcText,tgtText,domain,collectionSource\nen,hi,hospital,"चिकित्सालय, रुग्णालय",medical,CSTT\nen,hi,hospital,अस्पताल,general,Bharatavani\nfr,hi,hopital,अस्पताल,general,CSTT\nen,hi,hospital,अस्पताल,general,IndoWordNet';
    expect(parseReferenceFile(csv, "cstt", "indic.csv")).toHaveLength(1);
    expect(parseReferenceFile(csv, "iitb_hindi_wordnet", "indic.csv")[0]?.hindi_raw).toBe("अस्पताल");
    expect(
      cleanDevanagariCandidates(
        `1. चिकित्सालय (अस्पताल); रुग्णालय [संज्ञा] / KrutiDev010 | http://x | ${"अ".repeat(81)}`,
      ),
    ).toEqual(["चिकित्सालय", "रुग्णालय"]);
  });

  it("collapses nukta/anusvara variants and ranks both > cstt (general > tech) > hwn (cap 12)", () => {
    expect(canonicalDevanagariKey("दफ़्तर")).toBe(canonicalDevanagariKey("दफ्तर"));
    expect(canonicalDevanagariKey("अन्त")).toBe(canonicalDevanagariKey("अंत"));
    const mk = (hw: string, hi: string, extra?: { domain?: string; synset_id?: string }) => ({
      headword: hw,
      headword_norm: hw.toLowerCase(),
      hindi_raw: hi,
      ...extra,
    });
    const extra = Array.from({ length: 14 }, (_, i) =>
      mk("water", `जल${String.fromCharCode(0x0915 + i)}`, { domain: "chemistry" }),
    );
    const res = mergeReferenceLexicons({
      seedWords: [
        { headword: "Hospital", tier: 1 },
        { headword: "office", tier: 1 },
        { headword: "end", tier: 1 },
        { headword: "water", tier: 1 },
        { headword: "wifi", tier: 2 },
      ],
      csttRows: [
        mk("hospital", "चिकित्सालय", { domain: "medical" }),
        mk("hospital", "आवास", { domain: "general" }),
        mk("office", "दफ्तर", { domain: "admin" }),
        mk("end", "अन्त", { domain: "general" }),
        mk("quantum", "प्रमात्रा"),
        ...extra,
      ],
      hwnRows: [
        mk("hospital", "अस्पताल", { synset_id: "4821" }),
        mk("hospital", "चिकित्सालय", { synset_id: "4822" }),
        mk("office", "दफ़्तर", { synset_id: "101" }),
        mk("end", "अंत", { synset_id: "102" }),
      ],
    });
    expect(res.records.map((r) => r.headword_norm)).toEqual(["hospital", "office", "end", "water"]);
    expect(res.records[0]!.candidates.map((c) => c.devanagari)).toEqual([
      "चिकित्सालय",
      "आवास",
      "अस्पताल",
    ]);
    expect(res.records[1]!.candidates[0]).toMatchObject({
      devanagari: "दफ़्तर",
      sources: ["cstt", "iitb_hindi_wordnet"],
    });
    expect(res.records[2]!.candidates[0]?.devanagari).toBe("अंत");
    expect(res.records[3]!.candidates).toHaveLength(12);
    expect(res.coverage).toMatchObject({
      total_seed_words: 5,
      matched_any: 4,
      matched_both: 3,
      matched_cstt_only: 1,
      unmatched: 1,
      tier1_matched_any: 4,
    });
  });

  it("keeps the main term when a parenthetical note contains separators, and strips Devanagari numbering", () => {
    expect(cleanDevanagariCandidates("चिकित्सालय (अस्पताल, रुग्णालय)")).toEqual(["चिकित्सालय"]);
    expect(cleanDevanagariCandidates("कार्यालय [संज्ञा; पुल्लिंग]")).toEqual(["कार्यालय"]);
    expect(cleanDevanagariCandidates("१. जल; २) पानी")).toEqual(["जल", "पानी"]);
  });

  it("labels coverage from all candidates, not only the 12 kept, and ranks a late 'general' domain as general", () => {
    const mk = (hw: string, hi: string, domain?: string) => ({
      headword: hw,
      headword_norm: hw,
      hindi_raw: hi,
      ...(domain ? { domain } : {}),
    });
    const res = mergeReferenceLexicons({
      seedWords: [{ headword: "water" }, { headword: "office" }],
      csttRows: [
        ...Array.from({ length: 14 }, (_, i) =>
          mk("water", `जल${String.fromCharCode(0x0915 + i)}`, "chemistry"),
        ),
        mk("office", "आगार", "admin"),
        mk("office", "कार्यालय", "law"),
        mk("office", "कार्यालय", "finance"),
        mk("office", "कार्यालय", "commerce"),
        mk("office", "कार्यालय", "general"),
        mk("office", "आलय", "physics"),
      ],
      hwnRows: [mk("water", "पानी")],
    });
    expect(res.records[0]!.candidates).toHaveLength(12);
    expect(res.coverage).toMatchObject({
      matched_both: 1,
      matched_cstt_only: 1,
      matched_hwn_only: 0,
      avg_candidates_per_matched_word: 9,
    });
    expect(res.records[1]!.candidates.map((c) => c.devanagari)).toEqual(["आगार", "कार्यालय", "आलय"]);
  });

  it("runs CLI end-to-end on TSV/JSONL fixtures without emitting glosses or examples", () => {
    const dir = mkdtempSync(join(tmpdir(), "mool-ref-lex-"));
    try {
      const p = (f: string) => join(dir, f);
      writeFileSync(
        p("seed.jsonl"),
        '{"headword":"hospital","headword_norm":"hospital","tier":1}\n{"headword":"wifi","headword_norm":"wifi","tier":2}\n',
      );
      writeFileSync(
        p("cstt.jsonl"),
        '{"headword":"hospital","hindi":"चिकित्सालय","domain":"medical","gloss":"NO","example":"NO"}\n',
      );
      writeFileSync(p("hwn.tsv"), "english\thindi\tpos\tsynset_id\nhospital\tअस्पताल\tnoun\t4821\n");
      writeFileSync(
        p("kaikki.jsonl"),
        '{"headword_norm":"hospital","source_ref":"https://en.wiktionary.org/wiki/hospital","hindi_candidates":["अस्पताल","चिकित्सालय"]}\n',
      );
      const cov = runReferenceLexiconCli({
        seedPath: p("seed.jsonl"),
        csttPaths: [p("cstt.jsonl")],
        hwnPaths: [p("hwn.tsv")],
        kaikkiPath: p("kaikki.jsonl"),
        outPath: p("out.jsonl"),
        coverageOutPath: p("cov.json"),
      });
      expect(cov.matched_both).toBe(1);
      expect(cov.input_sha256.cstt).toMatch(/^[0-9a-f]{64}$/);
      const outRaw = readFileSync(p("out.jsonl"), "utf8");
      expect(outRaw).not.toContain("gloss");
      expect((JSON.parse(outRaw.trim()) as OfficialHintRecord).kaikki_candidates).toEqual([
        "अस्पताल",
        "चिकित्सालय",
      ]);
      expect(JSON.parse(readFileSync(p("cov.json"), "utf8")).total_seed_words).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
