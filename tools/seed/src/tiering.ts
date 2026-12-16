import type { FrequencyBranch } from "./licence.js";

export interface FrequencyItem {
  headword: string;
  rank: number;
  pos?: string | undefined;
  lowercase?: boolean | undefined;
}
export interface SeedWordEntry {
  headword: string;
  headword_norm: string;
  tier: 1 | 2;
  freq_rank: number | null;
  curated: boolean;
  source: FrequencyBranch | "curated";
}
export interface KaikkiHint {
  headword: string;
  headword_norm: string;
  source_ref: string;
  licence_spdx: "CC-BY-SA-4.0";
  glosses: string[];
  hindi_candidates: string[];
}
export interface BuildSeedOptions {
  curated: string[];
  stoplist: string[];
  frequencyList: FrequencyItem[];
  branch: FrequencyBranch;
  totalCount?: number;
  tier1Count?: number;
  isEligible?: (headword: string, item: FrequencyItem) => boolean;
}
export interface KaikkiWordData {
  glosses: Set<string>;
  hindi: Set<string>;
  coreSenses: Set<string>;
  commonSenses: Set<string>;
  properName: boolean;
}

const HEADWORD_RE = /^[a-z]+(?:-[a-z]+)*$/;
const TIER1_POS = new Set(["noun", "verb", "adjective"]);
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const LEXICAL_POS = new Set([
  "noun",
  "verb",
  "adj",
  "adv",
  "pron",
  "prep",
  "conj",
  "det",
  "intj",
  "article",
  "particle",
  "num",
  "postp",
  "contraction",
]);
const NON_HEADWORD_TAGS = new Set([
  "abbreviation",
  "initialism",
  "acronym",
  "form-of",
  "letter",
  "misspelling",
  "pronunciation-spelling",
]);
const NON_HEADWORD_TOPICS = new Set(["heraldry"]);
const SYNONYM_OF_RE = /^Synonym of /;
const LETTER_CASE_FORM_RE = /^Alternative letter-case form of /;
const RADIOTELEPHONY_RE = /\b(?:NATO|ICAO|phonetic alphabet|spelling alphabet|radiotelephony)\b/i;
const ABBREVIATION_GLOSS_RE =
  /^(?:Abbreviation|Initialism|Acronym|Clipping|Contraction|Ellipsis|Short for)\b/i;
const MINOR_SENSE_TAGS = new Set(["rare", "obsolete", "archaic", "dated"]);
const ROMAN_NUMERAL_RE = /^[ivx]{2,}$/;
const SHORT_WORD_MIN_CORE_SENSES = 12;

export function normalizeHeadword(word: string): string {
  return word.normalize("NFC").trim().toLowerCase();
}

export function parseWordList(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map(normalizeHeadword)
    .filter((w) => w.length > 0 && !w.startsWith("#") && HEADWORD_RE.test(w));
}

type RawFreqEntry = string | { word?: string; headword?: string; rank?: number; pos?: string };

export function parseFrequencyList(raw: string): FrequencyItem[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const lines = trimmed
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith("#"));
  const entries: RawFreqEntry[] = trimmed.startsWith("[")
    ? (JSON.parse(trimmed) as RawFreqEntry[])
    : lines[0]?.trim().startsWith("{")
      ? lines.map((l) => JSON.parse(l) as RawFreqEntry)
      : lines.map((l) => l.split(/[\t,]/)[0] ?? "");
  const items: FrequencyItem[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const rawHw = typeof e === "string" ? e : (e?.headword ?? e?.word ?? "");
    const hw = normalizeHeadword(rawHw);
    if (!HEADWORD_RE.test(hw)) continue;
    const rank = typeof e === "object" && typeof e.rank === "number" ? e.rank : i + 1;
    const pos =
      typeof e === "object" && typeof e.pos === "string" ? e.pos.toLowerCase() : undefined;
    items.push({ headword: hw, rank, pos, lowercase: rawHw.trim() === rawHw.trim().toLowerCase() });
  }
  return items.sort(
    (a, b) => a.rank - b.rank || (a.headword < b.headword ? -1 : a.headword > b.headword ? 1 : 0),
  );
}

export function buildSeedList(options: BuildSeedOptions): SeedWordEntry[] {
  const totalCount = options.totalCount ?? 3000;
  const tier1Count = options.tier1Count ?? Math.min(1000, totalCount);
  if (!Number.isInteger(totalCount) || totalCount < 0)
    throw new Error(`Invalid totalCount (${totalCount}): expected a non-negative integer`);
  if (!Number.isInteger(tier1Count) || tier1Count < 0)
    throw new Error(`Invalid tier1Count (${tier1Count}): expected a non-negative integer`);
  if (tier1Count > totalCount)
    throw new Error(`Invalid tier1Count (${tier1Count}): exceeds totalCount (${totalCount})`);
  const stopSet = new Set(options.stoplist.map(normalizeHeadword));
  const rankByNorm = new Map<string, FrequencyItem>();
  for (const item of options.frequencyList) {
    const norm = normalizeHeadword(item.headword);
    if (HEADWORD_RE.test(norm) && !rankByNorm.has(norm))
      rankByNorm.set(norm, { ...item, headword: norm });
  }
  const seen = new Set<string>();
  const tier1: SeedWordEntry[] = [];
  const push = (
    t: SeedWordEntry[],
    w: string,
    tier: 1 | 2,
    rank: number | null,
    curated: boolean,
    src: SeedWordEntry["source"],
  ) => {
    seen.add(w);
    t.push({ headword: w, headword_norm: w, tier, freq_rank: rank, curated, source: src });
  };
  for (const rawWord of options.curated) {
    const norm = normalizeHeadword(rawWord);
    if (!HEADWORD_RE.test(norm) || seen.has(norm)) continue;
    const freq = rankByNorm.get(norm);
    push(tier1, norm, 1, freq ? freq.rank : null, true, freq ? options.branch : "curated");
  }
  if (tier1.length > tier1Count)
    throw new Error(`Curated word count (${tier1.length}) exceeds tier1Count (${tier1Count})`);
  const candidates = [...rankByNorm.values()].filter(
    (i) =>
      !seen.has(i.headword) &&
      !stopSet.has(i.headword) &&
      (options.isEligible?.(i.headword, i) ?? true),
  );
  const deferred: FrequencyItem[] = [];
  for (const item of candidates) {
    if (tier1.length >= tier1Count) break;
    if (!item.pos || TIER1_POS.has(item.pos))
      push(tier1, item.headword, 1, item.rank, false, options.branch);
    else deferred.push(item);
  }
  for (const item of deferred) {
    if (tier1.length >= tier1Count) break;
    push(tier1, item.headword, 1, item.rank, false, options.branch);
  }
  const tier2: SeedWordEntry[] = [];
  for (const item of candidates) {
    if (tier1.length + tier2.length >= totalCount) break;
    if (!seen.has(item.headword)) push(tier2, item.headword, 2, item.rank, false, options.branch);
  }
  return [...tier1, ...tier2];
}

interface RawKaikkiSense {
  glosses?: string[];
  tags?: string[];
  topics?: string[];
  form_of?: unknown[];
  alt_of?: Array<{ word?: string }>;
}

interface RawKaikkiLine {
  word?: string;
  lang_code?: string;
  pos?: string;
  senses?: RawKaikkiSense[];
  translations?: Array<{ code?: string; lang_code?: string; word?: string }>;
}

function normalizedWord(entry: RawKaikkiLine): string {
  return entry.word?.normalize("NFC").trim() ?? "";
}

function firstSenseGloss(sense: RawKaikkiSense): string {
  return (sense.glosses?.[0] ?? "").normalize("NFC").trim();
}

export function indexKaikki(
  headwords: Iterable<string>,
  kaikkiJsonl: string | Iterable<string>,
): Map<string, KaikkiWordData> {
  const wanted = new Set([...headwords].map(normalizeHeadword));
  const entriesByNorm = new Map<string, RawKaikkiLine[]>();
  const lines = typeof kaikkiJsonl === "string" ? kaikkiJsonl.split(/\r?\n/) : kaikkiJsonl;
  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as RawKaikkiLine;
    if (entry.lang_code && entry.lang_code !== "en") continue;
    const word = normalizedWord(entry);
    const norm = word.toLowerCase();
    if (!word || !wanted.has(norm)) continue;
    const entries = entriesByNorm.get(norm) ?? [];
    entries.push(entry);
    entriesByNorm.set(norm, entries);
  }

  const byWord = new Map<string, KaikkiWordData>();
  for (const [norm, entries] of entriesByNorm) {
    const b: KaikkiWordData = {
      glosses: new Set<string>(),
      hindi: new Set<string>(),
      coreSenses: new Set<string>(),
      commonSenses: new Set<string>(),
      properName: false,
    };
    byWord.set(norm, b);
    for (const entry of entries) {
      if (normalizedWord(entry) !== norm) {
        if (entry.pos === "name") b.properName = true;
        continue;
      }
      const lexical = LEXICAL_POS.has(entry.pos ?? "");
      for (const sense of entry.senses ?? []) {
        const tags = sense.tags ?? [];
        const topics = sense.topics ?? [];
        const glosses = (sense.glosses ?? [])
          .map((g) => g.normalize("NFC").trim())
          .filter((g) => g.length > 0);
        const first = firstSenseGloss(sense);
        const hasFormOf = (sense.form_of?.length ?? 0) > 0;
        const hasAltOf =
          (sense.alt_of?.length ?? 0) > 0 || tags.includes("alt-of") || tags.includes("alt_of");
        const letterCase = LETTER_CASE_FORM_RE.test(first) || RADIOTELEPHONY_RE.test(first);
        const abbreviation = ABBREVIATION_GLOSS_RE.test(first);
        const synonym = SYNONYM_OF_RE.test(first);
        const nonHeadwordTag = tags.some((t) => NON_HEADWORD_TAGS.has(t));
        const heraldic = topics.some((t) => NON_HEADWORD_TOPICS.has(t));
        const redirect = letterCase || abbreviation || synonym || hasAltOf;
        const core = lexical && !hasFormOf && !nonHeadwordTag && !heraldic && !redirect;
        const common = core && !tags.some((t) => MINOR_SENSE_TAGS.has(t));
        for (const gloss of glosses) {
          b.glosses.add(gloss);
          if (core) b.coreSenses.add(gloss);
          if (common) b.commonSenses.add(gloss);
        }
      }
      for (const tr of entry.translations ?? []) {
        if ((tr.lang_code ?? tr.code) === "hi" && tr.word && DEVANAGARI_RE.test(tr.word))
          b.hindi.add(tr.word.normalize("NFC").trim());
      }
    }
  }
  return byWord;
}

export function isSeedHeadword(
  headword: string,
  kaikki: KaikkiWordData | undefined,
  lowercaseFrequency = true,
): boolean {
  if (headword.length === 1 && headword !== "a" && headword !== "i") return false;
  if (ROMAN_NUMERAL_RE.test(headword)) return false;
  if (kaikki?.properName && !(lowercaseFrequency && kaikki.commonSenses.size > 0)) return false;
  const core = kaikki?.coreSenses.size ?? 0;
  return headword.length <= 2 ? core >= SHORT_WORD_MIN_CORE_SENSES : core > 0;
}

export function kaikkiHints(
  seedWords: SeedWordEntry[],
  index: Map<string, KaikkiWordData>,
): KaikkiHint[] {
  return seedWords.flatMap((s) => {
    const b = index.get(s.headword_norm);
    return b && b.glosses.size > 0
      ? [
          {
            headword: s.headword,
            headword_norm: s.headword_norm,
            source_ref: `https://en.wiktionary.org/wiki/${encodeURIComponent(s.headword)}`,
            licence_spdx: "CC-BY-SA-4.0" as const,
            glosses: [...b.glosses],
            hindi_candidates: [...b.hindi],
          },
        ]
      : [];
  });
}

export function extractKaikkiHints(
  seedWords: SeedWordEntry[],
  kaikkiJsonl: string | Iterable<string>,
): KaikkiHint[] {
  return kaikkiHints(
    seedWords,
    indexKaikki(
      seedWords.map((w) => w.headword_norm),
      kaikkiJsonl,
    ),
  );
}

export function toJsonl(rows: readonly unknown[]): string {
  return rows.length === 0 ? "" : rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
}
