import { performance } from "node:perf_hooks";
import type { Entry } from "@mool/schema";
import { createSearchIndex } from "./index.js";

function makeSyntheticEntries(count: number): Entry[] {
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    const hw = `word${i.toString(36)}_${i}`;
    entries.push({
      schema_version: 1,
      entry_id: `id_${i}`,
      headword: hw,
      headword_norm: hw,
      tier: i % 5 === 0 ? 1 : 2,
      freq_rank: i + 1,
      is_archived: false,
      published_revision: {
        revision_id: `rev_${i}`,
        revision_number: 1,
        parent_revision_id: null,
        content_sha256: "0".repeat(64),
        licence_spdx: "CC-BY-SA-4.0",
        author_type: "ai_seed",
        author_handle: null,
        author_model: "bench",
        reviewer_handle: "rev",
        self_approval_basis: null,
        review_status: "approved",
        change_summary: "",
        review_notes: null,
        created_at: "2026-01-01T00:00:00Z",
        reviewed_at: "2026-01-01T00:00:00Z",
        provenance: [],
        payload: {
          schema_version: 1,
          headword: hw,
          senses: [
            {
              sense_id: "s1",
              sense_order: 1,
              pos: "noun",
              english_gloss: `gloss term${i % 100} meaning`,
              formal_hindi: {
                devanagari: `शब्द${i}`,
                transliteration_simple: `shabd${i}`,
                gender: "m",
              },
              alt_formal_hindi: [],
              also_heard: [{ devanagari: `बोल${i}`, roman: `bol${i}`, kind: "everyday", note: "" }],
              example: { hindi_devanagari: "", hindi_transliteration_simple: "", english: "" },
              usage_note: "",
            },
          ],
        },
      },
      revision_history: [],
    });
  }
  return entries;
}

export function runBenchmark(size: number, iterations = 200): { p50: number; p95: number } {
  const entries = makeSyntheticEntries(size);
  const index = createSearchIndex(entries);
  const queries = [
    `word${Math.floor(size / 2).toString(36)}_${Math.floor(size / 2)}`,
    "w",
    "wo",
    "word1",
    `शब्द${Math.floor(size / 3)}`,
    `shabd${Math.floor(size / 4)}`,
    "term42",
    "wrod1_1",
    "zzzzqqqq",
    "शब",
    `शब्दों${Math.floor(size / 3)}`,
    `शब्द${Math.floor(size / 3)}x9`,
    "shab",
    `shabdon${Math.floor(size / 4)}`,
    "shabdkoshon",
  ];
  // Warmup
  for (const q of queries) index.search(q);

  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const q = queries[i % queries.length] ?? "word1";
    const t0 = performance.now();
    index.search(q);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length * 0.5)] ?? 0;
  const p95 = times[Math.floor(times.length * 0.95)] ?? 0;
  return { p50, p95 };
}

for (const size of [3000, 30000]) {
  const { p50, p95 } = runBenchmark(size);
  console.log(`size=${size}: p50=${p50.toFixed(3)}ms p95=${p95.toFixed(3)}ms`);
  if (p95 >= 50) throw new Error(`p95 ${p95.toFixed(3)}ms >= 50ms for size=${size}`);
}
