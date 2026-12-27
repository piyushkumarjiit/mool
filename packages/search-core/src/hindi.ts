/** How the typed Hindi relates to the dictionary form it matched, best first. */
export type HindiMatchKind = "exact" | "spelling" | "form" | "close" | "prefix" | "phrase";

export interface HindiMatch {
  kind: HindiMatchKind;
  devanagari: string;
  roman: string;
  senseId: string;
}

export interface HindiRef<T> {
  item: T;
  senseId: string;
  /** Lower is better: formal, then alternative, then also-heard; first sense before later ones. */
  weight: number;
  devanagari: string;
  roman: string;
}

export const DEVANAGARI_RE = /[\u0900-\u097f]/;

const NUKTA_LETTERS = "\u0958\u0959\u095a\u095b\u095c\u095d\u095e\u095f";
const NUKTA_BASES = "कखगजडढफय";

/** Spelling key for Devanagari: variants a Hindi reader treats as the same word. */
export function foldDevanagari(input: string): string {
  return input
    .replace(/[\u0958-\u095f]/g, (ch) => NUKTA_BASES[NUKTA_LETTERS.indexOf(ch)] ?? ch)
    .replace(/\u093c|\u200c|\u200d|\u0903/g, "")
    .replace(/\u0901/g, "\u0902")
    .replace(/ङ्(?=[क-घ])|ञ्(?=[च-झ])|ण्(?=[ट-ढ])|न्(?=[त-ध])|म्(?=[प-भ])/g, "\u0902")
    .replace(/\u0949/g, "\u093e")
    .replace(/ऑ/g, "आ")
    .replace(/\u0945/g, "\u0947")
    .replace(/यी/g, "ई")
    .replace(/ये/g, "ए")
    .replace(/[\s-]+/g, " ")
    .trim();
}

/** Index key: also ignores i/u vowel length, a common spelling mistake. */
export function looseDevanagari(folded: string): string {
  return folded
    .replace(/\u0940/g, "\u093f")
    .replace(/\u0942/g, "\u0941")
    .replace(/ई/g, "इ")
    .replace(/ऊ/g, "उ");
}

/** True when the typed word has a ड़, ढ़ or ऑ sound the dictionary form lacks (बड़ी is not बडी). */
export function hasExtraMark(typed: string, form: string): boolean {
  const marks = (s: string): number =>
    (s.normalize("NFD").match(/[डढ]\u093c|[\u0949ऑ]/g) ?? []).length;
  return marks(typed) > marks(form);
}

/** Spelling key for Hindi typed in roman letters. */
export function foldRoman(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\s-]+/g, " ")
    .replace(/[^a-z ]/g, "")
    .trim()
    .replace(/chh/g, "ch")
    .replace(/cch/g, "ch")
    .replace(/(ch)+/g, "ch")
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/q/g, "k")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/ei/g, "e")
    .replace(/([^n])\1+/g, "$1")
    .replace(/nn+/g, "nn")
    .replace(/[ae]h[ae]/g, "aha")
    .replace(/alaya\b/g, "alay")
    .replace(/ay\b/g, "ai");
}

const IRREGULAR: Record<string, string> = Object.fromEntries(
  (
    "गया:जाना गए:जाना गई:जाना गयी:जाना किया:करना किए:करना की:करना दिया:देना दिए:देना दी:देना " +
    "लिया:लेना लिए:लेना ली:लेना हुआ:होना हुए:होना हुई:होना था:होना है:होना हैं:होना पिया:पीना " +
    "gaya:jana gai:jana gayi:jana gaye:jana kiya:karna diya:dena liya:lena piya:pina " +
    "hua:hona hui:hona hue:hona"
  )
    .split(" ")
    .map((p) => p.split(":") as [string, string]),
);

type Rule = readonly [suffix: string, ...replacements: string[]];
// Longest suffix first; every rule that fits is tried and only forms in the dictionary survive.
const DEV_RULES: readonly Rule[] = [
  ["ियों", "ी", "ि"],
  ["ियां", "ी", "ि"],
  ["ुओं", "ू", "ु"],
  ["ुएं", "ू", "ु"],
  ["ाओं", "ा"],
  ["ाएं", "ा"],
  ["ओं", ""],
  ["एं", ""],
  ["ों", "", "ा"],
  ["ें", "", "ना"],
  ["े", "ा", "ना"],
  ["ी", "ा", "ना"],
  ["ई", "या", "ना"],
  ["ए", "या", "ना"],
  ["ूंगा", "ना"],
  ["ूंगी", "ना"],
  ["ऊंगा", "ना"],
  ["ऊंगी", "ना"],
  ["ेगा", "ना"],
  ["ेगी", "ना"],
  ["ेंगे", "ना"],
  ["एगा", "ना"],
  ["एगी", "ना"],
  ["एंगे", "ना"],
  ["ोगे", "ना"],
  ["ओगे", "ना"],
  ["ता", "ना"],
  ["ते", "ना"],
  ["ती", "ना"],
  ["या", "ना"],
  ["ा", "ना"],
  ["ो", "ना"],
  ["ओ", "ना"],
  ["ीं", "ना"],
  ["तीं", "ना"],
  ["िए", "ना"],
  ["इए", "ना"],
  ["कर", "ना"],
  ["ने", "ना"],
  ["नी", "ना"],
];
const ROMAN_RULES: readonly Rule[] = [
  ["iyon", "i"],
  ["iyan", "i"],
  ["iya", "i"],
  ["aon", "a"],
  ["aen", "a"],
  ["ayen", "a"],
  ["on", "", "a"],
  ["o", "na"],
  ["en", "", "na"],
  ["e", "a", "na"],
  ["i", "a", "na"],
  ["yi", "ya", "na"],
  ["ye", "ya", "na"],
  ["unga", "na"],
  ["ungi", "na"],
  ["ega", "na"],
  ["egi", "na"],
  ["enge", "na"],
  ["oge", "na"],
  ["ta", "na"],
  ["te", "na"],
  ["ti", "na"],
  ["ya", "na"],
  ["a", "na"],
  ["iye", "na"],
  ["kar", "na"],
  ["ne", "na"],
  ["ni", "na"],
];

/** Dictionary-form guesses for a folded query; the caller keeps only those that exist. */
export function baseForms(folded: string, devanagari: boolean): string[] {
  const out = new Set<string>();
  const irregular = IRREGULAR[folded];
  if (irregular) out.add(irregular);
  const minStem = devanagari ? 1 : 2;
  for (const [suffix, ...reps] of devanagari ? DEV_RULES : ROMAN_RULES) {
    if (!folded.endsWith(suffix) || folded.length - suffix.length < minStem) continue;
    const stem = folded.slice(0, folded.length - suffix.length);
    for (const r of reps) out.add(stem + r);
  }
  out.delete(folded);
  return [...out];
}
