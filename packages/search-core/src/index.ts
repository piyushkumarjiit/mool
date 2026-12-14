import type { Entry } from "@mool/schema";

export type MatchType = "exact" | "prefix" | "reverse" | "gloss" | "fuzzy";

export interface SearchHit {
  entry: Entry;
  matchType: MatchType;
}

export interface SearchOptions {
  limit?: number;
}

export interface SearchIndex {
  readonly size: number;
  search(query: string, options?: SearchOptions): SearchHit[];
}

interface IndexedEntry {
  entry: Entry;
  headwordNorm: string;
  tier: 1 | 2;
  rank: number;
}

const TOKEN_SPLIT_RE = /[\s,.;:!?()[\]"'/|।-]+/;

/** Normalize query or headword with Latin diacritic folding, Unicode NFC, and case-folding. */
export function normalizeQuery(input: string): string {
  return input
    .trim()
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

function addToMap(map: Map<string, IndexedEntry[]>, key: string, item: IndexedEntry): void {
  if (!key) return;
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(item);
}

function lowerBound(arr: readonly IndexedEntry[], target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const item = arr[mid];
    if (item && item.headwordNorm < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Build an in-memory search index from Entry records. */
export function createSearchIndex(entries: readonly Entry[]): SearchIndex {
  const exactMap = new Map<string, IndexedEntry[]>();
  const reverseMap = new Map<string, IndexedEntry[]>();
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

    const revKeys = new Set<string>();
    const tokKeys = new Set<string>();
    for (const sense of entry.published_revision.payload.senses) {
      for (const f of [sense.formal_hindi, ...sense.alt_formal_hindi]) {
        revKeys.add(normalizeQuery(f.devanagari));
        revKeys.add(normalizeQuery(f.transliteration_simple));
      }
      for (const ah of sense.also_heard) {
        revKeys.add(normalizeQuery(ah.devanagari));
        revKeys.add(normalizeQuery(ah.roman));
      }
      for (const tok of tokenize(sense.english_gloss)) tokKeys.add(tok);
      for (const rk of revKeys) {
        for (const tok of tokenize(rk)) tokKeys.add(tok);
      }
    }
    for (const rk of revKeys) addToMap(reverseMap, rk, item);
    for (const tk of tokKeys) addToMap(tokenMap, tk, item);
  }

  sortedHeadwords.sort((a, b) =>
    a.headwordNorm < b.headwordNorm ? -1 : a.headwordNorm > b.headwordNorm ? 1 : compareRank(a, b),
  );
  for (const list of exactMap.values()) list.sort(compareRank);
  for (const list of reverseMap.values()) list.sort(compareRank);
  for (const list of tokenMap.values()) list.sort(compareRank);

  return {
    size: sortedHeadwords.length,
    search(query: string, options?: SearchOptions): SearchHit[] {
      const limit = options?.limit ?? 20;
      const q = normalizeQuery(query);
      if (!q || limit <= 0) return [];

      const seen = new Set<IndexedEntry>();
      const hits: SearchHit[] = [];
      const push = (item: IndexedEntry, matchType: MatchType): void => {
        if (seen.has(item) || hits.length >= limit) return;
        seen.add(item);
        hits.push({ entry: item.entry, matchType });
      };

      for (const item of exactMap.get(q) ?? []) push(item, "exact");

      const prefixMatches: IndexedEntry[] = [];
      for (let i = lowerBound(sortedHeadwords, q); i < sortedHeadwords.length; i++) {
        const item = sortedHeadwords[i];
        if (!item || !item.headwordNorm.startsWith(q)) break;
        if (!seen.has(item)) prefixMatches.push(item);
      }
      prefixMatches.sort(compareRank);
      for (const item of prefixMatches) push(item, "prefix");

      for (const item of reverseMap.get(q) ?? []) push(item, "reverse");

      const qTokens = tokenize(q);
      if (qTokens.length === 1) {
        const tok = qTokens[0] ?? "";
        for (const item of tokenMap.get(tok) ?? []) push(item, "gloss");
      } else if (qTokens.length > 1) {
        const counts = new Map<IndexedEntry, number>();
        for (const tok of new Set(qTokens)) {
          for (const item of tokenMap.get(tok) ?? []) {
            if (!seen.has(item)) counts.set(item, (counts.get(item) ?? 0) + 1);
          }
        }
        const ranked = [...counts.entries()].sort(
          ([a, ca], [b, cb]) => cb - ca || compareRank(a, b),
        );
        for (const [item] of ranked) push(item, "gloss");
      }

      if (hits.length < 3 && hits.length < limit) {
        const fuzzy: Array<{ item: IndexedEntry; dist: number }> = [];
        for (const item of sortedHeadwords) {
          if (seen.has(item)) continue;
          const dist = damerauLevenshtein(q, item.headwordNorm, 2);
          if (dist <= 2) fuzzy.push({ item, dist });
        }
        fuzzy.sort((a, b) => a.dist - b.dist || compareRank(a.item, b.item));
        for (const f of fuzzy) push(f.item, "fuzzy");
      }

      return hits;
    },
  };
}

/** Hydrate a SearchIndex from snapshot JSONL content. */
export function createSearchIndexFromJsonl(jsonl: string): SearchIndex {
  const entries: Entry[] = [];
  for (const line of jsonl.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) entries.push(JSON.parse(trimmed) as Entry);
  }
  return createSearchIndex(entries);
}
