import type { Entry } from "@mool/schema";
import type { SearchHit } from "@mool/search-core";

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
  if (hits[0]?.matchType === "reverse" || /[\u0900-\u097F]/.test(trimmed)) return "reverse";
  return "typing";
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

/** Return a reverse-lookup subtitle (heard Hindi or formal Hindi) for a hit. */
export function getReverseSubtitle(entry: Entry, query: string): string | null {
  const q = query.trim().normalize("NFC").toLowerCase();
  for (const sense of entry.published_revision.payload.senses) {
    for (const ah of sense.also_heard) {
      if (
        ah.devanagari.normalize("NFC").toLowerCase().includes(q) ||
        ah.roman.toLowerCase().includes(q)
      ) {
        return `${ah.devanagari} ${ah.roman}${ah.note ? ` · ${ah.note}` : ""}`;
      }
    }
    for (const fh of [sense.formal_hindi, ...sense.alt_formal_hindi]) {
      if (
        fh.devanagari.normalize("NFC").toLowerCase().includes(q) ||
        fh.transliteration_simple.toLowerCase().includes(q)
      ) {
        return `${fh.devanagari} ${fh.transliteration_simple}`;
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

export type SavedSort = "az" | "newest";

/**
 * Saved list (N3): resolve stored ids (newest first) to entries, apply the filter text
 * to the headword or formal Hindi, then group A–Z or keep newest-first order.
 */
export function buildSavedSections(
  savedIds: readonly string[],
  entries: readonly Entry[],
  filter: string,
  sort: SavedSort,
): WordSection[] {
  const byId = new Map(entries.map((e) => [e.entry_id, e]));
  const q = filter.trim().toLowerCase();
  const data = savedIds
    .map((id) => byId.get(id))
    .filter((e): e is Entry => !!e && !e.is_archived)
    .filter(
      (e) =>
        !q ||
        e.headword.toLowerCase().includes(q) ||
        e.published_revision.payload.senses.some((sn) => sn.formal_hindi.devanagari.includes(q)),
    );
  if (sort === "az") return buildAllWordsSections(data);
  return data.length ? [{ title: "Newest", data }] : [];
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
