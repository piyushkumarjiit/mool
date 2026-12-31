import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs, runSeedCli } from "../src/cli.js";
import {
  renderLicenceAudit,
  selectFrequencyBranch,
  sha256Hex,
  verifyNgslLicence,
  verifySha256,
  type SourcesManifest,
} from "../src/licence.js";
import {
  buildSeedList,
  indexKaikki,
  kaikkiHints,
  parseFrequencyList,
  parseWordList,
  toJsonl,
} from "../src/tiering.js";

const seedDir = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(
  readFileSync(resolve(seedDir, "sources.json"), "utf8"),
) as SourcesManifest;
const allowed = manifest.allowed_data_licences;

function writeFixtureSources(dir: string): string {
  const copy = JSON.parse(
    readFileSync(resolve(seedDir, "sources.json"), "utf8"),
  ) as SourcesManifest;
  copy.sources.kaikki_en_wiktionary!.sha256 = null;
  const path = join(dir, "sources.json");
  writeFileSync(path, JSON.stringify(copy, null, 2));
  return path;
}

describe("tools/seed", () => {
  it("accepts NGSL CC BY / CC BY-SA <= 4.0 and falls back to wordfreq otherwise", () => {
    const ccBy4 = "Creative Commons Attribution 4.0 International (CC BY 4.0)";
    expect(verifyNgslLicence(ccBy4, manifest.sources.ngsl, allowed).detectedLicence).toBe(
      "CC-BY-4.0",
    );
    expect(verifyNgslLicence("CC-BY-SA 3.0", manifest.sources.ngsl, allowed).allowed).toBe(true);
    expect(
      verifyNgslLicence("SPDX-License-Identifier: CC-BY-SA-4.0", manifest.sources.ngsl, allowed),
    ).toMatchObject({ allowed: true, detectedLicence: "CC-BY-SA-4.0" });
    expect(verifyNgslLicence("CC-BY-4.0", manifest.sources.ngsl, allowed)).toMatchObject({
      allowed: true,
      detectedLicence: "CC-BY-4.0",
    });
    expect(selectFrequencyBranch(manifest, ccBy4, true).branch).toBe("ngsl");
    for (const bad of [
      "GPL-3.0",
      "CC BY-NC 4.0",
      "CC BY 4.0 and CC BY-NC 4.0",
      "CC-BY-SA 2.0",
      null,
    ]) {
      expect(verifyNgslLicence(bad, manifest.sources.ngsl, allowed).allowed).toBe(false);
      expect(selectFrequencyBranch(manifest, bad, true).branch).toBe("wordfreq");
    }
    expect(
      verifyNgslLicence(
        "Creative Commons Attribution 4.0 for stand-alone, end-user, second-hand use",
        manifest.sources.ngsl,
        allowed,
      ).allowed,
    ).toBe(true);
    expect(selectFrequencyBranch(manifest, ccBy4, false).branch).toBe("wordfreq");
  });

  it("verifies sha256 against FIPS 180-4 vectors and throws on mismatch", () => {
    const emptyDigest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    const abcDigest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    expect(sha256Hex("")).toBe(emptyDigest);
    expect(sha256Hex("abc")).toBe(abcDigest);
    expect(() => verifySha256("abc", abcDigest, "ok")).not.toThrow();
    expect(() => verifySha256("abc", null, "unpinned")).not.toThrow();
    expect(() => verifySha256("abc", "0".repeat(64), "bad")).toThrow(/SHA-256 mismatch/);
  });

  it("prioritizes curated terms, applies stoplist exceptions, deduplicates, and tiers", () => {
    const raw = [
      '{"headword":"the","rank":1,"pos":"article"}',
      '{"headword":"and","rank":2,"pos":"conjunction"}',
      '{"headword":"Water","rank":3,"pos":"noun"}',
      '{"headword":"quickly","rank":4,"pos":"adverb"}',
      '{"headword":"run","rank":5,"pos":"verb"}',
      '{"headword":"receipt","rank":6,"pos":"noun"}',
      '{"headword":"water","rank":7,"pos":"noun"}',
      '{"headword":"good","rank":8,"pos":"adjective"}',
    ].join("\n");
    const res = buildSeedList({
      curated: ["receipt", "the", "hospital", "custom-term"],
      stoplist: ["the", "and", "of"],
      frequencyList: parseFrequencyList(raw),
      branch: "wordfreq",
      totalCount: 8,
      tier1Count: 6,
    });
    const byTier = (t: 1 | 2) =>
      res
        .filter((w) => w.tier === t)
        .map((w) => w.headword_norm)
        .join(",");
    expect(byTier(1)).toBe("receipt,the,hospital,custom-term,water,run");
    expect(byTier(2)).toBe("quickly,good");
    expect(res.find((w) => w.headword_norm === "receipt")?.freq_rank).toBe(6);
    expect(res.find((w) => w.headword_norm === "custom-term")?.freq_rank).toBeNull();
  });

  it("kaikkiHints emits source_ref and NFC Hindi candidates", () => {
    const seed = buildSeedList({
      curated: ["water", "receipt"],
      stoplist: [],
      frequencyList: [],
      branch: "wordfreq",
    });
    const k =
      '{"word":"water","lang_code":"en","senses":[{"glosses":["Clear liquid"]}],"translations":[{"lang_code":"hi","word":"\u0958\u0932\u092e"},{"lang_code":"fr","word":"eau"}]}';
    const index = indexKaikki(
      seed.map((w) => w.headword_norm),
      k,
    );
    expect(kaikkiHints(seed, index)).toEqual([
      {
        headword: "water",
        headword_norm: "water",
        source_ref: "https://en.wiktionary.org/wiki/water",
        licence_spdx: "CC-BY-SA-4.0",
        glosses: ["Clear liquid"],
        hindi_candidates: ["\u0915\u093c\u0932\u092e"],
      },
    ]);
  });

  it("reproduces byte-identical outputs across repeated CLI runs on fixtures", () => {
    const tmp = mkdtempSync(join(tmpdir(), "mool-seed-test-"));
    try {
      const curated = parseWordList(
        readFileSync(resolve(seedDir, "curated-everyday-terms.txt"), "utf8"),
      );
      const [wf, ngsl, ngslLic, k] = ["wf.txt", "ngsl.txt", "LIC", "k.jsonl"].map((f) =>
        join(tmp, f),
      );
      const ch = (n: number) => String.fromCharCode(97 + (n % 26));
      const words = Array.from(
        { length: 1200 },
        (_, i) => `term-${ch(i / 676)}${ch(i / 26)}${ch(i)}`,
      );
      writeFileSync(wf!, words.join("\n") + "\n");
      writeFileSync(ngsl!, words.slice(0, 100).join("\n") + "\n");
      writeFileSync(ngslLic!, "All rights reserved.");
      writeFileSync(
        k!,
        '{"word":"receipt","lang_code":"en","senses":[{"glosses":["Ack"]}],"translations":[{"lang_code":"hi","word":"रसीद"}]}\n',
      );
      const base = {
        sourcesPath: writeFixtureSources(tmp),
        curatedPath: resolve(seedDir, "curated-everyday-terms.txt"),
        stoplistPath: resolve(seedDir, "stoplist-function-words.txt"),
        ngslPath: ngsl!,
        ngslLicencePath: ngslLic!,
        wordfreqPath: wf!,
        kaikkiPath: k!,
        totalCount: 1200,
        tier1Count: 500,
        writeAudit: true,
      };
      const [o1, o2] = [join(tmp, "o1"), join(tmp, "o2")];
      const [s1, s2] = [runSeedCli({ ...base, outDir: o1 }), runSeedCli({ ...base, outDir: o2 })];
      expect(s1).toMatchObject({
        branch: "wordfreq",
        totalWords: 1200,
        tier1Words: 500,
        tier2Words: 700,
        kaikkiHints: 1,
      });
      expect(s2.totalWords).toBe(s1.totalWords);
      expect(curated.length).toBeGreaterThan(250);
      for (const f of ["seed-words-v1.jsonl", "kaikki-hints-v1.jsonl", "LICENCE-AUDIT.md"]) {
        expect(readFileSync(join(o1, f), "utf8")).toBe(readFileSync(join(o2, f), "utf8"));
      }
      const p = parseCliArgs([
        "--wordfreq",
        wf!,
        "--out-dir",
        join(tmp, "o3"),
        "--total",
        "400",
        "--tier1",
        "300",
        "--no-audit",
      ]);
      expect(p.writeAudit).toBe(false);
      expect(runSeedCli(p)).toMatchObject({
        branch: "wordfreq",
        totalWords: 400,
        tier1Words: 300,
        tier2Words: 100,
        auditPath: null,
      });
      expect(() => parseCliArgs(["--total", "abc"])).toThrow(/Invalid --total/);
      expect(() => parseCliArgs(["--total", "100", "--tier1", "200"])).toThrow(/Invalid --tier1/);
      expect(() =>
        buildSeedList({
          curated: ["a", "b", "c"],
          stoplist: [],
          frequencyList: [],
          branch: "wordfreq",
          totalCount: 10,
          tier1Count: 2,
        }),
      ).toThrow(/Curated word count/);
      expect(toJsonl([{ a: 1 }])).toBe('{"a":1}\n');
      const sel = {
        branch: "wordfreq" as const,
        sourceName: "wordfreq",
        licenceSpdx: "CC-BY-SA-4.0",
        reason: "ok",
      };
      expect(renderLicenceAudit(manifest, sel, 3000, 1000)).toContain("Total headwords: 3000");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("drops non-headword frequency tokens via Kaikki and backfills from eligible lemmas", () => {
    const tmp = mkdtempSync(join(tmpdir(), "mool-seed-filter-"));
    try {
      const [wf, cur, stop, k] = ["wf.txt", "cur.txt", "stop.txt", "k.jsonl"].map((f) =>
        join(tmp, f),
      );
      const freq = [
        "t",
        "re",
        "go",
        "london",
        "iii",
        "water",
        "la",
        "iv",
        "mr",
        "games",
        "monday",
        "george",
        "david",
        "june",
        "rose",
        "favorite",
        "gules",
        "washington",
      ];
      writeFileSync(wf!, freq.join("\n") + "\n");
      writeFileSync(cur!, "wifi\n");
      writeFileSync(stop!, "the\n");
      const goSenses = Array.from({ length: 12 }, (_, i) => ({ glosses: [`To move (${i + 1})`] }));
      const kaikki = [
        { word: "t", lang_code: "en", pos: "character", senses: [{ glosses: ["The letter T"] }] },
        {
          word: "t",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["Abbreviation of ton."], tags: ["abbreviation"] }],
        },
        {
          word: "re",
          lang_code: "en",
          pos: "prep",
          senses: [{ glosses: ["About, regarding."] }],
        },
        {
          word: "re",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["The second note of a major scale."] }],
        },
        { word: "go", lang_code: "en", pos: "verb", senses: goSenses },
        {
          word: "London",
          lang_code: "en",
          pos: "name",
          senses: [{ glosses: ["The capital city of the United Kingdom."] }],
        },
        {
          word: "water",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["Clear liquid"] }],
          translations: [{ lang_code: "hi", word: "पानी" }],
        },
        {
          word: "la",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["The sixth note of a major scale."] }],
        },
        {
          word: "IV",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["Intravenous drip"], tags: ["abbreviation", "initialism"] }],
        },
        {
          word: "Mr",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["Mister"], tags: ["abbreviation"] }],
        },
        {
          word: "games",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["plural of game"], form_of: [{ word: "game" }] }],
        },
        {
          word: "Monday",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["The day of the week after Sunday."] }],
        },
        {
          word: "George",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["The letter G in the ICAO spelling alphabet."] }],
        },
        {
          word: "David",
          lang_code: "en",
          pos: "name",
          senses: [{ glosses: ["The second king of Israel."] }],
        },
        {
          word: "June",
          lang_code: "en",
          pos: "name",
          senses: [{ glosses: ["The sixth month of the Gregorian calendar."] }],
        },
        {
          word: "june",
          lang_code: "en",
          pos: "verb",
          senses: [{ glosses: ["To rush."], tags: ["Southern-US", "dated", "slang"] }],
        },
        {
          word: "Rose",
          lang_code: "en",
          pos: "name",
          senses: [{ glosses: ["A female given name."] }],
        },
        {
          word: "rose",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["A shrub of the genus Rosa, or its flower."] }],
        },
        {
          word: "favorite",
          lang_code: "en",
          pos: "adj",
          senses: [
            {
              glosses: ["US standard spelling of favourite."],
              tags: ["US", "alt-of", "standard"],
              alt_of: [{ word: "favourite" }],
            },
          ],
        },
        {
          word: "gules",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["The colour red."], topics: ["heraldry"] }],
        },
        {
          word: "washington",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["Synonym of agawan base (a team game)"], tags: ["uncountable"] }],
        },
        { word: "water", lang_code: "fr", pos: "noun", senses: [{ glosses: ["toilet"] }] },
      ];
      writeFileSync(k!, kaikki.map((e) => JSON.stringify(e)).join("\n") + "\n");
      const outDir = join(tmp, "out");
      const res = runSeedCli({
        sourcesPath: writeFixtureSources(tmp),
        curatedPath: cur!,
        stoplistPath: stop!,
        wordfreqPath: wf!,
        kaikkiPath: k!,
        outDir,
        totalCount: 5,
        tier1Count: 3,
        writeAudit: false,
        headwordFilter: true,
      });
      const seed = readFileSync(join(outDir, "seed-words-v1.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { headword: string; tier: number });
      expect(seed.map((w) => `${w.tier}:${w.headword}`)).toEqual([
        "1:wifi",
        "1:go",
        "1:water",
        "2:rose",
        "2:favorite",
      ]);
      expect(res).toMatchObject({ totalWords: 5, tier1Words: 3, kaikkiHints: 4 });
      const hints = readFileSync(join(outDir, "kaikki-hints-v1.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { headword: string; glosses: string[] });
      expect(hints.map((h) => h.headword)).toEqual(["go", "water", "rose", "favorite"]);
      expect(hints[1]?.glosses).toEqual(["Clear liquid"]);
      expect(hints[2]?.glosses).toEqual(["A shrub of the genus Rosa, or its flower."]);

      const unfiltered = runSeedCli({
        sourcesPath: writeFixtureSources(tmp),
        curatedPath: cur!,
        stoplistPath: stop!,
        wordfreqPath: wf!,
        kaikkiPath: k!,
        outDir: join(tmp, "raw"),
        totalCount: 5,
        tier1Count: 3,
        writeAudit: false,
      });
      expect(unfiltered.totalWords).toBe(5);

      expect(parseCliArgs(["--kaikki", k!]).headwordFilter).toBe(true);
      expect(parseCliArgs(["--kaikki", k!, "--no-headword-filter"]).headwordFilter).toBe(false);
      expect(parseCliArgs([]).headwordFilter).toBe(false);
      expect(() =>
        runSeedCli({ ...parseCliArgs(["--wordfreq", wf!, "--headword-filter"]), outDir }),
      ).toThrow(/requires a --kaikki path/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("drops reviewed proper-name denylist tokens from every tier and keeps common homographs", () => {
    const tmp = mkdtempSync(join(tmpdir(), "mool-seed-deny-"));
    try {
      const names = [
        "john",
        "york",
        "david",
        "china",
        "george",
        "paul",
        "jesus",
        "texas",
        "facebook",
        "google",
        "microsoft",
        "india",
        "washington",
        "canada",
        "barry",
        "peter",
        "steve",
        "joe",
        "jim",
        "victoria",
        "lee",
        "japan",
        "warren",
        "english",
        "carl",
        "laura",
        "nelson",
        "steven",
        "terry",
        "anna",
        "san",
        "jean",
        "dutch",
        "greek",
        "spanish",
      ];
      const freq = [...names, "rose", "may", "bill", "water"];
      const [wf, cur, stop, k] = ["wf.txt", "cur.txt", "stop.txt", "k.jsonl"].map((f) =>
        join(tmp, f),
      );
      writeFileSync(wf!, freq.join("\n") + "\n");
      writeFileSync(cur!, "");
      writeFileSync(stop!, "the\n");
      writeFileSync(
        k!,
        freq
          .map((w) =>
            JSON.stringify({
              word: w,
              lang_code: "en",
              pos: "noun",
              senses: [{ glosses: [`A common sense of ${w}.`] }],
            }),
          )
          .join("\n") + "\n",
      );
      const base = {
        sourcesPath: writeFixtureSources(tmp),
        curatedPath: cur!,
        stoplistPath: stop!,
        denylistPath: resolve(seedDir, "data/proper-name-denylist.txt"),
        wordfreqPath: wf!,
        kaikkiPath: k!,
        totalCount: 30,
        tier1Count: 2,
        writeAudit: false,
      };
      for (const headwordFilter of [true, false]) {
        const outDir = join(tmp, `out-${headwordFilter}`);
        runSeedCli({ ...base, outDir, headwordFilter });
        const seed = readFileSync(join(outDir, "seed-words-v1.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((l) => (JSON.parse(l) as { headword: string }).headword);
        expect(seed).toEqual(["rose", "may", "bill", "water"]);
      }
      expect(parseCliArgs([]).denylistPath).toBe(
        resolve("tools/seed/data/proper-name-denylist.txt"),
      );
      expect(parseCliArgs([]).editorialStoplistPath).toBe(
        resolve("tools/seed/stoplist-editorial.txt"),
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("drops editorial stoplist words (profanity, bound prefixes, informal slang) from Tier 1 and Tier 2 while keeping sex", () => {
    const tmp = mkdtempSync(join(tmpdir(), "mool-seed-editorial-"));
    try {
      const editorial = parseWordList(
        readFileSync(resolve(seedDir, "stoplist-editorial.txt"), "utf8"),
      );
      const kept = ["water", "sex", "post", "self", "table", "chair"];
      const freq = [...editorial, ...kept];
      const [wf, cur, stop] = ["wf.txt", "cur.txt", "stop.txt"].map((f) => join(tmp, f));
      writeFileSync(wf!, freq.join("\n") + "\n");
      writeFileSync(cur!, "");
      writeFileSync(stop!, "the\n");

      const outDir = join(tmp, "out");
      runSeedCli({
        ...parseCliArgs(["--wordfreq", wf!, "--curated", cur!, "--stoplist", stop!]),
        outDir,
        totalCount: 10,
        tier1Count: 3,
        writeAudit: false,
      });

      const entries = readFileSync(join(outDir, "seed-words-v1.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { headword: string; tier: 1 | 2 });
      const headwords = entries.map((e) => e.headword);
      const editorialSet = new Set(editorial);
      expect(headwords.filter((w) => editorialSet.has(w))).toEqual([]);
      expect(headwords).toEqual(kept);
      expect(entries.filter((e) => e.tier === 1).map((e) => e.headword)).toEqual([
        "water",
        "sex",
        "post",
      ]);
      expect(entries.filter((e) => e.tier === 2).map((e) => e.headword)).toEqual([
        "self",
        "table",
        "chair",
      ]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("admits common alt-of spelling variants while excluding case-only, dotted, capitalised, and pronunciation-spelling alt-of forms", () => {
    const tmp = mkdtempSync(join(tmpdir(), "mool-seed-altof-"));
    try {
      const freq = [
        "favorite",
        "okay",
        "labor",
        "anymore",
        "healthcare",
        "neighbor",
        "humor",
        "november",
        "indian",
        "christian",
        "christ",
        "santa",
        "charlie",
        "liverpool",
        "oxford",
        "hamilton",
        "philippine",
        "nazi",
        "albert",
        "http",
        "inc",
        "dna",
        "ceo",
        "corp",
        "fuckin",
        "washington",
        "india",
        "japan",
        "water",
      ];
      const [wf, cur, stop, k] = ["wf.txt", "cur.txt", "stop.txt", "k.jsonl"].map((f) =>
        join(tmp, f),
      );
      writeFileSync(wf!, freq.join("\n") + "\n");
      writeFileSync(cur!, "");
      writeFileSync(stop!, "the\n");
      const kaikki = [
        {
          word: "favorite",
          lang_code: "en",
          pos: "adj",
          senses: [
            {
              glosses: ["US standard spelling of favourite."],
              tags: ["US", "alt-of", "standard"],
              alt_of: [{ word: "favourite" }],
            },
          ],
        },
        {
          word: "okay",
          lang_code: "en",
          pos: "intj",
          senses: [
            {
              glosses: ["Alternative spelling of OK."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "OK" }],
            },
          ],
        },
        {
          word: "labor",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["US standard spelling of labour."],
              tags: ["US", "alt-of", "standard"],
              alt_of: [{ word: "labour" }],
            },
          ],
        },
        {
          word: "anymore",
          lang_code: "en",
          pos: "adv",
          senses: [
            {
              glosses: ["Alternative form of any more."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "any more" }],
            },
          ],
        },
        {
          word: "healthcare",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative form of health care."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "health care" }],
            },
          ],
        },
        {
          word: "neighbor",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["US standard spelling of neighbour."],
              tags: ["US", "alt-of", "standard"],
              alt_of: [{ word: "neighbour" }],
            },
          ],
        },
        {
          word: "humor",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["US standard spelling of humour."],
              tags: ["US", "alt-of", "standard"],
              alt_of: [{ word: "humour" }],
            },
          ],
        },
        {
          word: "november",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: [
                "Alternative letter-case form of November from the NATO/ICAO Phonetic Alphabet.",
              ],
              tags: ["alt-of"],
              alt_of: [{ word: "November from the NATO/ICAO Phonetic Alphabet" }],
            },
          ],
        },
        {
          word: "indian",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative letter-case form of Indian."],
              tags: ["alt-of"],
              alt_of: [{ word: "Indian" }],
            },
          ],
        },
        {
          word: "christian",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Uncommon spelling of Christian."],
              tags: ["alt-of", "uncommon"],
              alt_of: [{ word: "Christian" }],
            },
          ],
        },
        {
          word: "christ",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative form of Christ."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "Christ" }],
            },
          ],
        },
        {
          word: "santa",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative letter-case form of Santa."],
              tags: ["alt-of", "informal"],
              alt_of: [{ word: "Santa" }],
            },
          ],
        },
        {
          word: "charlie",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative letter-case form of Charlie."],
              tags: ["alt-of"],
              alt_of: [{ word: "Charlie" }],
            },
          ],
        },
        {
          word: "liverpool",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative form of Liverpool."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "Liverpool" }],
            },
          ],
        },
        {
          word: "oxford",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative letter-case form of Oxford."],
              tags: ["alt-of"],
              alt_of: [{ word: "Oxford" }],
            },
          ],
        },
        {
          word: "hamilton",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative letter-case form of Hamilton."],
              tags: ["alt-of"],
              alt_of: [{ word: "Hamilton" }],
            },
          ],
        },
        {
          word: "philippine",
          lang_code: "en",
          pos: "adj",
          senses: [
            {
              glosses: ["Alternative spelling of Philippine."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "Philippine" }],
            },
          ],
        },
        {
          word: "nazi",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative form of Nazi."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "Nazi" }],
            },
          ],
        },
        {
          word: "albert",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative form of Albert."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "Albert" }],
            },
          ],
        },
        {
          word: "http",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative spelling of HTTP."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "HTTP" }],
            },
          ],
        },
        {
          word: "inc",
          lang_code: "en",
          pos: "adj",
          senses: [
            {
              glosses: ["Alternative spelling of Inc."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "Inc" }],
            },
          ],
        },
        {
          word: "dna",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative form of DNA."],
              tags: ["alt-of", "alternative", "countable", "uncountable"],
              alt_of: [{ word: "DNA" }],
            },
          ],
        },
        {
          word: "ceo",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative letter-case form of CEO."],
              tags: ["alt-of"],
              alt_of: [{ word: "CEO" }],
            },
          ],
        },
        {
          word: "corp",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: ["Alternative form of corp.."],
              tags: ["alt-of", "alternative"],
              alt_of: [{ word: "corp." }],
            },
          ],
        },
        {
          word: "fuckin",
          lang_code: "en",
          pos: "adj",
          senses: [
            {
              glosses: ["Pronunciation spelling of fucking."],
              tags: ["alt-of", "colloquial", "pronunciation-spelling", "slang", "vulgar"],
              alt_of: [{ word: "fucking" }],
            },
          ],
        },
        {
          word: "washington",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["Synonym of agawan base (a team game)"], tags: ["uncountable"] }],
        },
        {
          word: "india",
          lang_code: "en",
          pos: "noun",
          senses: [
            {
              glosses: [
                "Alternative letter-case form of India from the NATO/ICAO Phonetic Alphabet.",
              ],
              tags: ["alt-of"],
              alt_of: [{ word: "India from the NATO/ICAO Phonetic Alphabet" }],
            },
          ],
        },
        {
          word: "japan",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["A hard black enamel varnish containing asphalt."] }],
        },
        {
          word: "water",
          lang_code: "en",
          pos: "noun",
          senses: [{ glosses: ["Clear liquid"] }],
        },
      ];
      writeFileSync(k!, kaikki.map((e) => JSON.stringify(e)).join("\n") + "\n");
      const outDir = join(tmp, "out");
      const res = runSeedCli({
        sourcesPath: writeFixtureSources(tmp),
        curatedPath: cur!,
        stoplistPath: stop!,
        denylistPath: resolve(seedDir, "data/proper-name-denylist.txt"),
        wordfreqPath: wf!,
        kaikkiPath: k!,
        outDir,
        totalCount: 30,
        tier1Count: 5,
        writeAudit: false,
        headwordFilter: true,
      });
      const seed = readFileSync(join(outDir, "seed-words-v1.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((l) => (JSON.parse(l) as { headword: string }).headword);
      expect(seed).toEqual([
        "favorite",
        "okay",
        "labor",
        "anymore",
        "healthcare",
        "neighbor",
        "humor",
        "water",
      ]);
      expect(res).toMatchObject({ totalWords: 8, kaikkiHints: 8 });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("renders Reference Lexicon Blessings section in licence audit", () => {
    const sel = {
      branch: "wordfreq" as const,
      sourceName: "wordfreq",
      licenceSpdx: "CC-BY-SA-4.0",
      reason: "ok",
    };
    const audit = renderLicenceAudit(manifest, sel, 3000, 1000);
    expect(audit).toContain("## Reference Lexicon Blessings (Non-Redistributed Helpers)");
    expect(audit).toContain("**cstt**");
    expect(audit).toContain("**iitb_hindi_wordnet**");
    expect(audit).toContain("Blessing date: 2026-12-13");
    expect(audit).toContain("Conditions stated: None stated");
    expect(audit).toContain("lookup_filter_only_no_bulk_copy");

    const withoutRefs: SourcesManifest = {
      allowed_data_licences: manifest.allowed_data_licences,
      sources: manifest.sources,
    };
    expect(renderLicenceAudit(withoutRefs, sel, 3000, 1000)).not.toContain(
      "Reference Lexicon Blessings",
    );
  });
});
