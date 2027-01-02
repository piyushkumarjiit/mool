import type { Entry, Sense } from "@mool/schema";
import type { HindiMatch, SearchHit } from "@mool/search-core";

export type SearchViewState = "idle" | "typing" | "reverse" | "no-result";
export interface WordSection {
  title: string;
  data: Entry[];
}

/** Derive the M4 search screen state from the current query and search hits. */
export function resolveSearchState(query: string, hits: readonly SearchHit[]): SearchViewState {
  const trimmed = query.trim();
  if (!trimmed) return "idle";
  if (hits.length === 0) return "no-result";
  if (
    hits[0]?.matchType === "reverse" ||
    Boolean(hits[0]?.hindi) ||
    /[\u0900-\u097F]/.test(trimmed)
  ) {
    return "reverse";
  }
  return "typing";
}

/** True when the best hit is only near the typed Hindi, not the same word or a form of it. */
export function isLooseHindiMatch(hits: readonly SearchHit[]): boolean {
  const kind = hits[0]?.hindi?.kind;
  return kind === "close" || kind === "prefix" || kind === "phrase";
}

/** True when any search hit is an exact match (headword or matched Hindi). */
export function hasExactMatch(hits: readonly SearchHit[]): boolean {
  return hits.some((hit) => hit.matchType === "exact" || hit.hindi?.kind === "exact");
}

/** Split a headword into matched prefix and remainder for bold prefix highlighting. */
export function splitMatchedPrefix(
  headword: string,
  query: string,
): { prefix: string; rest: string } {
  const q = query.trim().toLowerCase();
  if (q && headword.toLowerCase().startsWith(q)) {
    return { prefix: headword.slice(0, q.length), rest: headword.slice(q.length) };
  }
  return { prefix: "", rest: headword };
}

export interface ReverseMatchInfo {
  /** Formal Hindi Devanagari of the matched sense (or first sense fallback) for the right-hand column. */
  formalDevanagari: string;
  /** Register label of the matched Hindi form. */
  registerLabel: "Formal" | "Other formal" | "Everyday" | "English loan";
  /** Matched Devanagari form for the subtitle, or "" when it matches formalDevanagari. */
  matchedDevanagari: string;
  /** Transliteration suffix following matchedDevanagari, or "" when deduplicated or hidden. */
  matchedSuffix: string;
}

/**
 * Resolve the matched sense's formal Hindi and register metadata for a reverse
 * Hindi search hit, deduplicating when the matched form equals the formal word.
 */
export function getReverseMatchInfo(
  entry: Entry,
  hindi: HindiMatch | undefined,
  showTransliteration = true,
): ReverseMatchInfo | null {
  const senses = entry.published_revision.payload.senses;
  const matchedSense =
    (hindi?.senseId ? senses.find((s) => s.sense_id === hindi.senseId) : undefined) ?? senses[0];
  if (!hindi || !matchedSense) return null;

  const formalDevanagari = matchedSense.formal_hindi.devanagari;
  const formalNorm = formalDevanagari.normalize("NFC");
  const target = hindi.devanagari.normalize("NFC");

  if (formalNorm === target) {
    return {
      formalDevanagari,
      registerLabel: "Formal",
      matchedDevanagari: "",
      matchedSuffix: "",
    };
  }

  const altMatch = matchedSense.alt_formal_hindi.find(
    (item) => item.devanagari.normalize("NFC") === target,
  );
  if (altMatch) {
    const deduplicate = altMatch.devanagari.normalize("NFC") === formalNorm;
    return {
      formalDevanagari,
      registerLabel: "Other formal",
      matchedDevanagari: deduplicate ? "" : altMatch.devanagari,
      matchedSuffix:
        !deduplicate && showTransliteration && altMatch.transliteration_simple
          ? ` ${altMatch.transliteration_simple}`
          : "",
    };
  }

  const heardMatch = matchedSense.also_heard.find(
    (item) => item.devanagari.normalize("NFC") === target,
  );
  if (heardMatch) {
    const deduplicate = heardMatch.devanagari.normalize("NFC") === formalNorm;
    return {
      formalDevanagari,
      registerLabel: heardMatch.kind === "english_loan" ? "English loan" : "Everyday",
      matchedDevanagari: deduplicate ? "" : heardMatch.devanagari,
      matchedSuffix:
        !deduplicate && showTransliteration && heardMatch.roman ? ` ${heardMatch.roman}` : "",
    };
  }

  const deduplicate = target === formalNorm;
  return {
    formalDevanagari,
    registerLabel: "Everyday",
    matchedDevanagari: deduplicate ? "" : hindi.devanagari,
    matchedSuffix: !deduplicate && showTransliteration && hindi.roman ? ` ${hindi.roman}` : "",
  };
}

/** Return a reverse-lookup subtitle (heard Hindi or formal Hindi) for a hit. */
export function getReverseSubtitle(
  entry: Entry,
  query: string,
  showTransliteration = true,
): string | null {
  const q = query.trim().normalize("NFC").toLowerCase();
  return (
    findReverseSubtitle(entry, (form) => form === q, showTransliteration) ??
    findReverseSubtitle(entry, (form) => form.includes(q), showTransliteration)
  );
}

function findReverseSubtitle(
  entry: Entry,
  matches: (form: string) => boolean,
  showTransliteration: boolean,
): string | null {
  for (const sense of entry.published_revision.payload.senses) {
    for (const ah of sense.also_heard) {
      if (
        matches(ah.devanagari.normalize("NFC").toLowerCase()) ||
        matches(ah.roman.toLowerCase())
      ) {
        return `${ah.devanagari}${showTransliteration ? ` ${ah.roman}` : ""}${ah.note ? ` · ${ah.note}` : ""}`;
      }
    }
    for (const fh of [sense.formal_hindi, ...sense.alt_formal_hindi]) {
      if (
        matches(fh.devanagari.normalize("NFC").toLowerCase()) ||
        matches(fh.transliteration_simple.toLowerCase())
      ) {
        return `${fh.devanagari}${showTransliteration ? ` ${fh.transliteration_simple}` : ""}`;
      }
    }
  }
  return null;
}

/** Group non-archived entries into A–Z sections sorted alphabetically by headword. */
export function buildAllWordsSections(entries: readonly Entry[]): WordSection[] {
  const sorted = entries
    .filter((e) => !e.is_archived)
    .slice()
    .sort((a, b) => a.headword.toLowerCase().localeCompare(b.headword.toLowerCase()));
  const groups = new Map<string, Entry[]>();
  for (const entry of sorted) {
    const first = entry.headword.trim().charAt(0).toUpperCase();
    const key = /^[A-Z]$/.test(first) ? first : "#";
    const list = groups.get(key);
    if (list) list.push(entry);
    else groups.set(key, [entry]);
  }
  return Array.from(groups.entries()).map(([title, data]) => ({ title, data }));
}

/** Pick the Word of the Day: local day number since epoch mod the active entries ordered by entry_id. */
export function pickWordOfTheDay(
  entries: readonly Entry[],
  date: Date = new Date(),
): Entry | undefined {
  const active = entries
    .filter((e) => !e.is_archived)
    .sort((a, b) => (a.entry_id < b.entry_id ? -1 : a.entry_id > b.entry_id ? 1 : 0));
  if (active.length === 0) return undefined;
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  return active[day % active.length];
}

/** Format a dictionary entry and sense for the native Share sheet. */
export function formatShareMessage(
  entry: Entry,
  sense: Sense,
  showTransliteration: boolean,
): string {
  const header = showTransliteration
    ? `${entry.headword} — ${sense.formal_hindi.devanagari} (${sense.formal_hindi.transliteration_simple})`
    : `${entry.headword} — ${sense.formal_hindi.devanagari}`;
  const lines = [header];
  if (sense.english_gloss) lines.push(sense.english_gloss);
  if (sense.example?.hindi_devanagari) {
    lines.push(`Example: ${sense.example.hindi_devanagari} — ${sense.example.english}`);
  }
  return lines.join("\n");
}
