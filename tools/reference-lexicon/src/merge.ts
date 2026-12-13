import {
  canonicalDevanagariKey,
  cleanDevanagariCandidates,
  normalizeHeadword,
  preferDisplayForm,
  type ParsedLexiconRow,
  type ReferenceSource,
} from "./normalize.js";

export interface OfficialCandidate {
  devanagari: string;
  sources: ReferenceSource[];
  pos?: string[];
  domains?: string[];
  synset_ids?: string[];
}
export interface OfficialHintRecord {
  headword: string;
  headword_norm: string;
  candidates: OfficialCandidate[];
  kaikki_candidates?: string[];
  kaikki_source_ref?: string;
}
export interface CoverageSummary {
  total_seed_words: number;
  matched_any: number;
  matched_both: number;
  matched_cstt_only: number;
  matched_hwn_only: number;
  unmatched: number;
  tier1_matched_any: number;
  avg_candidates_per_matched_word: number;
  input_sha256: { cstt: string | null; hwn: string | null };
}

const GENERAL_RE = /^(?:general|common|basic|admin|administrative|everyday|core)$/i;
const addCap = (s: Set<string>, v: string | undefined, max: number) => {
  if (v && s.size < max && v.trim()) s.add(v.trim());
};
const priority = (m: { sources: Set<ReferenceSource>; domains: Set<string>; general: boolean }) =>
  m.sources.size >= 2 ? 0 : m.sources.has("cstt") ? (!m.domains.size || m.general ? 1 : 2) : 3;

/** Join, clean, deduplicate, and rank CSTT + IITB HWN candidates against the seed list. */
export function mergeReferenceLexicons(opts: {
  seedWords: Array<{ headword: string; headword_norm?: string; tier?: number }>;
  csttRows: ParsedLexiconRow[];
  hwnRows: ParsedLexiconRow[];
  kaikkiHints?: Array<{
    headword?: string;
    headword_norm?: string;
    source_ref?: string;
    hindi_candidates?: string[];
  }>;
  inputSha256?: { cstt: string | null; hwn: string | null };
}): { records: OfficialHintRecord[]; coverage: CoverageSummary } {
  const seedMap = new Map<string, { headword: string; headword_norm: string; tier: number }>();
  for (const s of opts.seedWords) {
    const norm = normalizeHeadword(s.headword_norm ?? s.headword);
    if (!seedMap.has(norm))
      seedMap.set(norm, { headword: s.headword, headword_norm: norm, tier: s.tier ?? 2 });
  }

  type Mut = {
    devanagari: string;
    sources: Set<ReferenceSource>;
    pos: Set<string>;
    domains: Set<string>;
    synset_ids: Set<string>;
    general: boolean;
  };
  const byHw = new Map<string, Map<string, Mut>>();
  for (const [src, rows] of [
    ["cstt", opts.csttRows],
    ["iitb_hindi_wordnet", opts.hwnRows],
  ] as const) {
    for (const r of rows) {
      if (!seedMap.has(r.headword_norm)) continue;
      const m = byHw.get(r.headword_norm) ?? new Map<string, Mut>();
      byHw.set(r.headword_norm, m);
      for (const c of cleanDevanagariCandidates(r.hindi_raw)) {
        const key = canonicalDevanagariKey(c);
        if (!key) continue;
        const prev = m.get(key);
        const cur: Mut = prev ?? {
          devanagari: c,
          sources: new Set([src]),
          pos: new Set(),
          domains: new Set(),
          synset_ids: new Set(),
          general: false,
        };
        if (prev) {
          cur.devanagari = preferDisplayForm(
            cur.devanagari,
            c,
            cur.sources.has("cstt"),
            src === "cstt",
          );
          cur.sources.add(src);
        } else m.set(key, cur);
        addCap(cur.pos, r.pos?.toLowerCase(), 4);
        addCap(cur.domains, r.domain?.toLowerCase(), 3);
        if (r.domain && GENERAL_RE.test(r.domain.trim())) cur.general = true;
        addCap(cur.synset_ids, r.synset_id, 3);
      }
    }
  }

  const kaikkiMap = new Map<string, { candidates: string[]; source_ref?: string }>();
  for (const k of opts.kaikkiHints ?? []) {
    const norm = normalizeHeadword(k.headword_norm ?? k.headword ?? "");
    const cands = (k.hindi_candidates ?? []).flatMap(cleanDevanagariCandidates).slice(0, 6);
    if (norm && seedMap.has(norm) && cands.length)
      kaikkiMap.set(norm, {
        candidates: cands,
        ...(k.source_ref ? { source_ref: k.source_ref } : {}),
      });
  }

  const records: OfficialHintRecord[] = [];
  let both = 0,
    csttOnly = 0,
    hwnOnly = 0,
    tier1 = 0,
    totalCands = 0;
  for (const seed of seedMap.values()) {
    const all = Array.from(byHw.get(seed.headword_norm)?.values() ?? []);
    const ranked = all
      .sort(
        (a, b) =>
          priority(a) - priority(b) ||
          (a.devanagari < b.devanagari ? -1 : a.devanagari > b.devanagari ? 1 : 0),
      )
      .slice(0, 12)
      .map((m): OfficialCandidate => ({
        devanagari: m.devanagari,
        sources: (["cstt", "iitb_hindi_wordnet"] as const).filter((s) => m.sources.has(s)),
        ...(m.pos.size ? { pos: [...m.pos] } : {}),
        ...(m.domains.size ? { domains: [...m.domains] } : {}),
        ...(m.synset_ids.size ? { synset_ids: [...m.synset_ids] } : {}),
      }));
    if (ranked.length) {
      totalCands += ranked.length;
      const c = all.some((x) => x.sources.has("cstt"));
      const h = all.some((x) => x.sources.has("iitb_hindi_wordnet"));
      if (c && h) both++;
      else if (c) csttOnly++;
      else hwnOnly++;
      if (seed.tier === 1) tier1++;
    }
    const kk = kaikkiMap.get(seed.headword_norm);
    if (ranked.length || kk) {
      const rec: OfficialHintRecord = {
        headword: seed.headword,
        headword_norm: seed.headword_norm,
        candidates: ranked,
      };
      if (kk) rec.kaikki_candidates = kk.candidates;
      if (kk?.source_ref) rec.kaikki_source_ref = kk.source_ref;
      records.push(rec);
    }
  }
  const matchedAny = both + csttOnly + hwnOnly;
  return {
    records,
    coverage: {
      total_seed_words: seedMap.size,
      matched_any: matchedAny,
      matched_both: both,
      matched_cstt_only: csttOnly,
      matched_hwn_only: hwnOnly,
      unmatched: seedMap.size - matchedAny,
      tier1_matched_any: tier1,
      avg_candidates_per_matched_word: matchedAny
        ? Number((totalCands / matchedAny).toFixed(2))
        : 0,
      input_sha256: opts.inputSha256 ?? { cstt: null, hwn: null },
    },
  };
}
