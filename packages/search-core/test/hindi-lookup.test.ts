import { describe, expect, it } from "vitest";
import { createSearchIndex } from "../src/index.js";
import { baseForms, foldDevanagari, foldRoman, hasExtraMark } from "../src/hindi.js";
import { validEntry } from "../../schema/test/fixtures.js";
import type { Entry } from "@mool/schema";

type Form = [devanagari: string, roman: string];
let n = 0;
const base = validEntry.published_revision.payload.senses[0]!;
const formal = (devanagari: string, transliteration_simple: string) => ({
  devanagari,
  transliteration_simple,
  gender: null,
});
function entry(
  headword: string,
  rank: number,
  senses: Array<{ formal: Form; alt?: Form[]; heard?: Form[]; gloss?: string }>,
): Entry {
  return {
    ...validEntry,
    entry_id: `E${n++}`,
    headword,
    headword_norm: headword,
    tier: 1,
    freq_rank: rank,
    is_archived: false,
    published_revision: {
      ...validEntry.published_revision,
      payload: {
        schema_version: 1,
        headword,
        senses: senses.map((s, i) => ({
          ...base,
          sense_id: `s${i + 1}`,
          sense_order: i + 1,
          english_gloss: s.gloss ?? "zz",
          formal_hindi: formal(...s.formal),
          alt_formal_hindi: (s.alt ?? []).map((f) => formal(...f)),
          also_heard: (s.heard ?? []).map(([devanagari, roman]) => ({
            devanagari,
            roman,
            kind: "everyday" as const,
            note: "",
          })),
        })),
      },
    },
  };
}
const index = createSearchIndex([
  entry("market", 5, [{ formal: ["बाज़ार", "baazaar"] }]),
  entry("place", 1, [
    { formal: ["स्थान", "sthaan"] },
    { formal: ["जगह", "jagah"], heard: [["बाज़ार", "baazaar"]] },
  ]),
  entry("boy", 9, [{ formal: ["बालक", "baalak"], alt: [["लड़का", "ladka"]] }]),
  entry("big", 8, [{ formal: ["बड़ा", "bada"] }]),
  entry("buddy", 2, [{ formal: ["बडी", "buddy"] }]),
  entry("write", 7, [{ formal: ["लिखना", "likhna"] }]),
  entry("go", 3, [{ formal: ["जाना", "jaana"] }]),
  entry("husband", 6, [{ formal: ["पति", "pati"] }]),
  entry("two", 4, [{ formal: ["दो", "do"] }]),
  entry("do", 1, [{ formal: ["करना", "karna"] }]),
  entry("tax", 2, [{ formal: ["कर", "kar"] }]),
  entry("dog", 2, [{ formal: ["कुत्ता", "kutta"] }]),
  entry("door", 3, [{ formal: ["द्वार", "dvaar"] }]),
  entry("doctor", 4, [{ formal: ["चिकित्सक", "chikitsak"], heard: [["डॉक्टर", "doctor"]] }]),
  entry("wind", 5, [{ formal: ["हवा", "hava"], gloss: "air you have around you" }]),
  entry("wait", 5, [
    { formal: ["प्रतीक्षा करना", "prateeksha karna"], alt: [["इंतज़ार करना", "intazaar karna"]] },
  ]),
  entry("problem", 5, [{ formal: ["समस्या", "samasya"] }]),
  entry("time", 2, [{ formal: ["समय", "samay"] }]),
  entry("video", 3, [{ formal: ["वीडियो", "video"] }]),
  entry("school", 4, [{ formal: ["विद्यालय", "vidyalay"] }]),
]);
const top = (q: string) => {
  const h = index.search(q)[0];
  return h ? [h.entry.headword, h.hindi?.kind ?? h.matchType] : null;
};

describe("Hindi to English lookup", () => {
  it.each([
    ["बाज़ार", "market", "exact"],
    ["बाजार", "market", "spelling"],
    ["bazar", "market", "spelling"],
    ["लड़के", "boy", "form"],
    ["लड़कों", "boy", "form"],
    ["लडका", "boy", "spelling"],
    ["ladke", "boy", "form"],
    ["लिखता", "write", "form"],
    ["लिखूँगा", "write", "form"],
    ["गया", "go", "form"],
    ["पती", "husband", "close"],
    ["चिकि", "doctor", "prefix"],
    ["इंतजार", "wait", "phrase"],
    ["intazaar karna", "wait", "exact"],
  ])("%s finds %s (%s)", (q, word, kind) => expect(top(q)).toEqual([word, kind]));
  it("ranks a first-sense formal word above a later also-heard one", () => {
    expect(index.search("बाज़ार").map((h) => h.entry.headword)).toEqual(["market", "place"]);
    expect(index.search("बाज़ार")[1]?.hindi?.senseId).toBe("s2");
  });
  it("does not treat बड़ी as बडी", () =>
    expect(index.search("बड़ी").map((h) => h.entry.headword)).toEqual(["big", "buddy"]));
  it("keeps the first three English results ahead of roman Hindi", () => {
    expect(index.search("do").map((h) => h.entry.headword)).toEqual([
      "do",
      "dog",
      "door",
      "two",
      "doctor",
    ]);
  });
  it("keeps an English word used in a definition ahead of a Hindi guess", () => {
    expect(index.search("have")[0]).toMatchObject({ matchType: "gloss" });
  });
  it("never offers English typo guesses for unknown Hindi", () => {
    expect(index.search("अब")).toEqual([]);
    expect(index.search("छिपकली")).toEqual([]);
  });
  it("does not read पानी as a form of पाना", () => {
    const water = createSearchIndex([
      entry("get", 1, [{ formal: ["पाना", "paana"] }]),
      entry("water", 9, [{ formal: ["जल", "jal"], alt: [["पानी", "paani"]] }]),
    ]);
    for (const q of ["पानी", "paani", "pani"]) {
      expect(water.search(q).map((h) => h.entry.headword)).toEqual(["water"]);
    }
  });
  it("folds spellings and offers base forms", () => {
    expect(foldDevanagari("ज़िन्दगी")).toBe(foldDevanagari("जिंदगी"));
    expect(foldDevanagari("ज़मीन")).toBe(foldDevanagari("ज़मीन"));
    expect(foldRoman("achchha")).toBe(foldRoman("acha"));
    expect(foldRoman("sunna")).not.toBe(foldRoman("suna"));
    expect(hasExtraMark("बड़ी", "बडी")).toBe(true);
    expect(baseForms("किताबों", true)).toContain("किताब");
  });
  it("does not drop final -o/-e in roman rules to match unrelated roots", () => {
    expect(top("karo")).toEqual(["do", "form"]);
  });
  it("ranks Hindi prefixes ahead of 1-edit Hindi guesses and 2-edit English fuzzy matches", () => {
    expect(top("samas")).toEqual(["problem", "prefix"]);
    expect(top("vidy")).toEqual(["school", "prefix"]);
  });
  it("ignores folded Devanagari and Roman stop words in phrase matching", () => {
    const phrases = createSearchIndex([
      entry("kindness", 5, [{ formal: ["दया की भावना", "daya ki bhavna"] }]),
      entry("anyone", 6, [{ formal: ["कोई भी", "koi bhi"] }]),
    ]);
    expect(phrases.search("मन की")).toEqual([]);
    expect(phrases.search("kuch bhi")).toEqual([]);
    expect(phrases.search("bhi")).toEqual([]);
  });
  it("folds Roman keys separately from Devanagari keys for shared strings", () => {
    const loan = createSearchIndex([entry("cashpoint", 5, [{ formal: ["ATM", "ATM"] }])]);
    expect(loan.search("atm").map((h) => h.entry.headword)).toEqual(["cashpoint"]);
  });
});
