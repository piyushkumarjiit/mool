import type { Entry } from "@mool/schema";
import {
  DEVANAGARI_RE,
  baseForms,
  foldDevanagari,
  foldRoman,
  hasExtraMark,
  looseDevanagari,
  type HindiMatch,
  type HindiMatchKind,
  type HindiRef,
} from "./hindi.js";

export type { HindiMatch, HindiMatchKind } from "./hindi.js";

export type MatchType = "exact" | "prefix" | "reverse" | "gloss" | "fuzzy";

export interface SearchHit {
  entry: Entry;
  matchType: MatchType;
  /** The dictionary's Hindi form that matched, when the hit came from Hindi. */
  hindi?: HindiMatch;
}

export interface SearchOptions {
  limit?: number;
}

export interface SearchIndex {
  readonly size: number;
  search(query: string, options?: SearchOptions): SearchHit[];
}

export interface LazySearchIndex extends SearchIndex {
  /** Build the underlying search index ahead of the first query if not already built. */
  warm(): void;
}

interface IndexedEntry {
  entry: Entry;
  headwordNorm: string;
  tier: 1 | 2;
  rank: number;
}

type Ref = HindiRef<IndexedEntry>;

/** Roman Hindi never pushes these first English results down. */
const PROTECTED_ENGLISH = 3;
/** Shortest key tried for near spellings (one edit) and for roman first letters. */
const MIN_NEAR = 5;
const MIN_ROMAN_PREFIX = 3;
const toDevanagariKey = (s: string): string => looseDevanagari(foldDevanagari(s));
const toRomanKey = (s: string): string => foldRoman(normalizeQuery(s));

/** Words too common inside Hindi phrases to say which phrase was meant. */
const PHRASE_STOP = new Set([
  ..."करना होना देना लेना का की के को से में पर ने है हुआ रूप वाला ही भी".split(" ").map(toDevanagariKey),
  ..."karna hona dena lena ka ki ke ko se men me par ne hai hua rup vala hi bhi"
    .split(" ")
    .map(toRomanKey),
]);
const TOKEN_SPLIT_RE = /[\s,.;:!?()[\]"'/|।-]+/;

/** Normalize query or headword with Latin diacritic folding, Unicode NFC, and case-folding. */
export function normalizeQuery(input: string): string {
  const trimmed = input.trim();
  if (!/[^\t\n\r -~]/.test(trimmed)) return trimmed.toLowerCase();
  return trimmed
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .toLowerCase();
}

function tokenize(input: string): string[] {
  const norm = normalizeQuery(input);
  if (!norm) return [];
  return norm.split(TOKEN_SPLIT_RE).filter((t) => t.length > 0);
}

function compareRank(a: IndexedEntry, b: IndexedEntry): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.rank !== b.rank) return a.rank - b.rank;
  return a.headwordNorm < b.headwordNorm ? -1 : a.headwordNorm > b.headwordNorm ? 1 : 0;
}

let dlScratchA = new Int32Array(64);
let dlScratchB = new Int32Array(64);
let dlScratchC = new Int32Array(64);

/** Restricted Damerau-Levenshtein distance with early exit above maxDist. */
export function damerauLevenshtein(a: string, b: string, maxDist = 2): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m === 0) return n;
  if (n === 0) return m;

  if (n + 1 > dlScratchA.length) {
    const cap = n + 16;
    dlScratchA = new Int32Array(cap);
    dlScratchB = new Int32Array(cap);
    dlScratchC = new Int32Array(cap);
  }
  let prevPrev = dlScratchA;
  let prev = dlScratchB;
  let curr = dlScratchC;
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    const aPrev = i > 1 ? a.charCodeAt(i - 2) : -1;

    for (let j = 1; j <= n; j++) {
      const bj = b.charCodeAt(j - 1);
      const cost = ai === bj ? 0 : 1;
      let val = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aPrev === bj) {
        val = Math.min(val, (prevPrev[j - 2] ?? 0) + cost);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] ?? maxDist + 1;
}

function addToMap<T>(map: Map<string, T[]>, key: string, item: T): void {
  if (!key) return;
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(item);
}

/** Remember results by input; the caller owns the cache so it can be freed after the build. */
function memo<T>(cache: Map<string, T>, fn: (input: string) => T): (input: string) => T {
  return (input) => {
    let out = cache.get(input);
    if (out === undefined) {
      out = fn(input);
      cache.set(input, out);
    }
    return out;
  };
}

function compareRef(a: Ref, b: Ref): number {
  return a.weight - b.weight || compareRank(a.item, b.item);
}

function lowerBound<T>(arr: readonly T[], target: string, keyOf: (item: T) => string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const item = arr[mid];
    if (item !== undefined && keyOf(item) < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Build an in-memory search index from Entry records. */
export function createSearchIndex(entries: readonly Entry[]): SearchIndex {
  const exactMap = new Map<string, IndexedEntry[]>();
  const hindiMap = new Map<string, Ref[]>();
  const phraseMap = new Map<string, Ref[]>();
  const glossWords = new Set<string>();
  // The same Hindi forms recur across senses and entries, so each is folded once per build.
  const devanagariKeyCache = new Map<string, string>();
  const romanKeyCache = new Map<string, string>();
  const tokenCache = new Map<string, string[]>();
  const devanagariKey = memo(devanagariKeyCache, toDevanagariKey);
  const romanKey = memo(romanKeyCache, toRomanKey);
  const romanTokens = memo(tokenCache, tokenize);
  const tokenMap = new Map<string, IndexedEntry[]>();
  const sortedHeadwords: IndexedEntry[] = [];

  for (const entry of entries) {
    if (entry.is_archived) continue;
    const headwordNorm = normalizeQuery(entry.headword_norm || entry.headword);
    const item: IndexedEntry = {
      entry,
      headwordNorm,
      tier: entry.tier,
      rank: entry.freq_rank ?? Number.MAX_SAFE_INTEGER,
    };
    sortedHeadwords.push(item);
    addToMap(exactMap, headwordNorm, item);

    const tokKeys = new Set<string>();
    entry.published_revision.payload.senses.forEach((sense, senseIdx) => {
      const add = (source: number, devanagari: string, roman: string): void => {
        const ref: Ref = {
          item,
          senseId: sense.sense_id,
          weight: source + 2 * Math.min(senseIdx, 3),
          devanagari,
          roman,
        };
        const dKey = devanagariKey(devanagari);
        const rKey = romanKey(roman);
        addToMap(hindiMap, dKey, ref);
        addToMap(hindiMap, rKey, ref);
        if (dKey.includes(" ") || rKey.includes(" ")) {
          for (const tok of new Set([...dKey.split(" "), ...rKey.split(" ")])) {
            if (!PHRASE_STOP.has(tok)) addToMap(phraseMap, tok, ref);
          }
        }
        for (const tok of romanTokens(roman)) {
          if (!PHRASE_STOP.has(romanKey(tok))) tokKeys.add(tok);
        }
      };
      add(0, sense.formal_hindi.devanagari, sense.formal_hindi.transliteration_simple);
      for (const f of sense.alt_formal_hindi) add(1, f.devanagari, f.transliteration_simple);
      for (const ah of sense.also_heard) add(2, ah.devanagari, ah.roman);
      for (const tok of tokenize(sense.english_gloss)) {
        tokKeys.add(tok);
        glossWords.add(tok);
      }
    });
    for (const tk of tokKeys) addToMap(tokenMap, tk, item);
  }

  sortedHeadwords.sort((a, b) =>
    a.headwordNorm < b.headwordNorm ? -1 : a.headwordNorm > b.headwordNorm ? 1 : compareRank(a, b),
  );
  for (const list of exactMap.values()) list.sort(compareRank);
  for (const list of hindiMap.values()) list.sort(compareRef);
  for (const list of phraseMap.values()) list.sort(compareRef);
  const hindiKeys = [...hindiMap.keys()].sort();
  devanagariKeyCache.clear();
  romanKeyCache.clear();
  tokenCache.clear();
  for (const list of tokenMap.values()) list.sort(compareRank);

  return {
    size: sortedHeadwords.length,
    search(query: string, options?: SearchOptions): SearchHit[] {
      const limit = options?.limit ?? 20;
      const q = normalizeQuery(query);
      if (!q || limit <= 0) return [];

      const seen = new Set<IndexedEntry>();
      const hits: SearchHit[] = [];
      const push = (item: IndexedEntry, matchType: MatchType, hindi?: HindiMatch): void => {
        if (seen.has(item) || hits.length >= limit) return;
        seen.add(item);
        hits.push({ entry: item.entry, matchType, ...(hindi ? { hindi } : {}) });
      };
      const pushRefs = (refs: Iterable<Ref>, kind: HindiMatchKind): void => {
        for (const { item, devanagari, roman, senseId } of refs) {
          const type = kind === "phrase" ? "gloss" : "reverse";
          push(item, type, { kind, devanagari, roman, senseId });
        }
      };

      const isDevanagari = DEVANAGARI_RE.test(q);
      const isHeadword = exactMap.has(q);
      const folded = isDevanagari ? foldDevanagari(q) : foldRoman(q);
      const key = isDevanagari ? looseDevanagari(folded) : folded;

      const exact: Ref[] = [];
      const spelling: Ref[] = [];
      const close: Ref[] = [];
      const near: Ref[] = [];
      for (const r of hindiMap.get(key) ?? []) {
        if (normalizeQuery(isDevanagari ? r.devanagari : r.roman) === q) exact.push(r);
        else if (!isDevanagari) spelling.push(r);
        else if (foldDevanagari(r.devanagari) === folded && !hasExtraMark(q, r.devanagari))
          spelling.push(r);
        else close.push(r);
      }
      const forms: Ref[] = [];
      // पानी is a word of its own, not a form of पाना.
      const isOwnWord = exact.length + spelling.length > 0 && /(?:न[ीे]|n[ie])$/.test(folded);
      if (!isHeadword && !isOwnWord) {
        for (const base of baseForms(folded, isDevanagari)) {
          for (const r of hindiMap.get(isDevanagari ? looseDevanagari(base) : base) ?? []) {
            if (!isDevanagari || foldDevanagari(r.devanagari) === base) forms.push(r);
          }
        }
        forms.sort(compareRef);
        const found = exact.length + spelling.length + close.length + forms.length;
        if (found === 0 && key.length >= MIN_NEAR) {
          const initial = key.charAt(0);
          for (let i = lowerBound(hindiKeys, initial, (k) => k); i < hindiKeys.length; i++) {
            const k = hindiKeys[i] ?? "";
            if (!k.startsWith(initial)) break;
            if (damerauLevenshtein(key, k, 1) <= 1) near.push(...(hindiMap.get(k) ?? []));
          }
          near.sort(compareRef);
        }
      }

      // Spelling varies by writer and by entry, so sense order outranks an identical spelling.
      const pushSameWord = (): void => {
        const typed = new Set(exact);
        const same = [...exact, ...spelling].sort(
          (a, b) =>
            a.weight - b.weight ||
            Number(typed.has(b)) - Number(typed.has(a)) ||
            compareRank(a.item, b.item),
        );
        for (const r of same) pushRefs([r], typed.has(r) ? "exact" : "spelling");
      };
      const pushPrefixes = (): void => {
        const refs: Ref[] = [];
        for (let i = lowerBound(hindiKeys, key, (k) => k); i < hindiKeys.length; i++) {
          const k = hindiKeys[i] ?? "";
          if (!k.startsWith(key)) break;
          if (k !== key) refs.push(...(hindiMap.get(k) ?? []));
        }
        pushRefs(refs.sort(compareRef), "prefix");
      };
      const pushPhrases = (): void => {
        const words = new Set(key.split(" ").filter((w) => !PHRASE_STOP.has(w)));
        const best = new Map<IndexedEntry, { ref: Ref; words: number }>();
        for (const word of words) {
          const perItem = new Map<IndexedEntry, Ref>();
          const whole = key.includes(" ") ? (hindiMap.get(word) ?? []) : [];
          for (const r of [...whole, ...(phraseMap.get(word) ?? [])]) {
            if (!perItem.has(r.item)) perItem.set(r.item, r);
          }
          for (const [item, ref] of perItem) {
            const b = best.get(item);
            if (b) b.words++;
            else best.set(item, { ref, words: 1 });
          }
        }
        const ranked = [...best.values()].sort(
          (a, b) => b.words - a.words || compareRef(a.ref, b.ref),
        );
        pushRefs(
          ranked.map((r) => r.ref),
          "phrase",
        );
      };

      if (isDevanagari) {
        pushSameWord();
        pushRefs(forms, "form");
        pushRefs(close, "close");
        pushPhrases();
        if (key.length >= 2) pushPrefixes();
        pushRefs(near, "close");
        return hits;
      }

      let typos: Array<{ item: IndexedEntry; dist: number }> | null = null;
      const englishTypos = (): Array<{ item: IndexedEntry; dist: number }> => {
        if (typos) return typos;
        typos = [];
        for (const item of sortedHeadwords) {
          const dist = damerauLevenshtein(q, item.headwordNorm, 2);
          if (dist <= 2) typos.push({ item, dist });
        }
        return typos.sort((a, b) => a.dist - b.dist || compareRank(a.item, b.item));
      };
      const pushNearestTypo = (): void => {
        const best = englishTypos()[0];
        if (best?.dist === 1) push(best.item, "fuzzy");
      };
      const pushVariants = (): void => {
        if (exact.length + spelling.length + forms.length === 0) return;
        if (hits.length === 0 && exact.length === 0 && q.length >= MIN_NEAR) pushNearestTypo();
        pushSameWord();
        pushRefs(forms, "form");
      };

      for (const item of exactMap.get(q) ?? []) push(item, "exact");

      const prefixMatches: IndexedEntry[] = [];
      const first = lowerBound(sortedHeadwords, q, (item) => item.headwordNorm);
      for (let i = first; i < sortedHeadwords.length; i++) {
        const item = sortedHeadwords[i];
        if (!item || !item.headwordNorm.startsWith(q)) break;
        if (!seen.has(item)) prefixMatches.push(item);
      }
      prefixMatches.sort(compareRank);
      const lead = Math.max(0, PROTECTED_ENGLISH - hits.length);
      for (const item of prefixMatches.slice(0, lead)) push(item, "prefix");

      const isGlossWord = glossWords.has(q);
      const isEnglish = isHeadword || isGlossWord;
      if (isEnglish) pushRefs(exact, "exact");
      const beforeVariants = hits.length;
      if (!isEnglish) pushVariants();
      let variants = exact.length > 0 ? 0 : hits.length - beforeVariants;
      for (const item of prefixMatches.slice(lead)) push(item, "prefix");

      const qTokens = tokenize(q);
      const isKnownEnglish = (tok: string): boolean => exactMap.has(tok) || glossWords.has(tok);
      if (qTokens.length > 1 && !qTokens.every(isKnownEnglish)) pushPhrases();
      const counts = new Map<IndexedEntry, number>();
      for (const tok of new Set(qTokens)) {
        for (const item of tokenMap.get(tok) ?? []) {
          if (!seen.has(item)) counts.set(item, (counts.get(item) ?? 0) + 1);
        }
      }
      const phraseRefs = new Map<IndexedEntry, Ref>();
      for (const r of phraseMap.get(key) ?? []) {
        if (!phraseRefs.has(r.item)) phraseRefs.set(r.item, r);
      }
      const ranked = [...counts.entries()].sort(([a, ca], [b, cb]) => cb - ca || compareRank(a, b));
      for (const [item] of ranked) {
        const ref = phraseRefs.get(item);
        if (ref) pushRefs([ref], "phrase");
        else push(item, "gloss");
      }

      const beforeLoose = hits.length;
      if (isGlossWord && !isHeadword) pushVariants();
      variants += hits.length - beforeLoose;
      const needFuzzy = hits.length - variants < 3 && hits.length < limit;
      if (needFuzzy) {
        for (const f of englishTypos()) {
          if (f.dist === 1) push(f.item, "fuzzy");
        }
      }
      pushPhrases();
      if (key.length >= MIN_ROMAN_PREFIX) pushPrefixes();
      if (near.length > 0) pushRefs(near, "close");
      if (needFuzzy && hits.length < limit) {
        for (const f of englishTypos()) {
          if (f.dist > 1) push(f.item, "fuzzy");
        }
      }
      return hits;
    },
  };
}

/**
 * Defer building the full search index until the first `search()` call or `warm()`.
 * Lets the first UI frame render immediately after parsing entries.
 */
export function createLazySearchIndex(
  entries: readonly Entry[],
  buildIndex: (entries: readonly Entry[]) => SearchIndex = createSearchIndex,
): LazySearchIndex {
  let inner: SearchIndex | null = null;
  let activeCount: number | null = null;
  const ensure = (): SearchIndex => {
    if (!inner) inner = buildIndex(entries);
    return inner;
  };
  return {
    get size(): number {
      if (inner) return inner.size;
      if (activeCount === null) {
        let count = 0;
        for (const e of entries) {
          if (!e.is_archived) count++;
        }
        activeCount = count;
      }
      return activeCount;
    },
    warm(): void {
      ensure();
    },
    search(query: string, options?: SearchOptions): SearchHit[] {
      return ensure().search(query, options);
    },
  };
}
