import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Entry } from "@mool/schema";

const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const CSV_HEADER =
  "headword,tier,pos,english_gloss,formal_hindi,transliteration_simple,gender,everyday_hindi,english_loanwords,example_hindi,example_english,licence_spdx,review_status,attested_sources,contributors";

function attestedSources(entry: Entry): string[] {
  const out: string[] = [];
  if (entry.published_revision.provenance.some((p) => p.source_type === "cstt")) out.push("cstt");
  if (entry.published_revision.provenance.some((p) => p.source_type === "iitb_hindi_wordnet"))
    out.push("iitb_hindi_wordnet");
  return out;
}

/** Neutralize spreadsheet formula triggers and apply RFC 4180 CSV quoting. */
export function escapeCsvCell(raw: string): string {
  const safe = FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function collectContributors(
  entry: Entry,
  anon: (h: string | null) => string | null,
): string[] {
  const handles = new Set<string>();
  for (const rev of [entry.published_revision, ...entry.revision_history]) {
    for (const raw of [rev.author_handle, rev.reviewer_handle]) {
      const h = anon(raw);
      if (h) handles.add(h);
    }
  }
  return [...handles].sort();
}

/** Build a flattened sense-per-row CSV export with formula-injection protection. */
export function buildCsv(entries: Entry[], anon: (h: string | null) => string | null): string {
  const lines = [CSV_HEADER];
  for (const e of entries) {
    const rev = e.published_revision;
    const contributors = collectContributors(e, anon).join("; ");
    for (const s of [...rev.payload.senses].sort((a, b) => a.sense_order - b.sense_order)) {
      const heard = (k: "everyday" | "english_loan") =>
        s.also_heard
          .filter((a) => a.kind === k)
          .map((a) => `${a.devanagari} (${a.roman})`)
          .join("; ");
      const cells = [
        e.headword,
        String(e.tier),
        s.pos,
        s.english_gloss,
        s.formal_hindi.devanagari,
        s.formal_hindi.transliteration_simple,
        s.formal_hindi.gender ?? "",
        heard("everyday"),
        heard("english_loan"),
        s.example.hindi_devanagari,
        s.example.english,
        rev.licence_spdx,
        rev.review_status,
        attestedSources(e).join("; "),
        contributors,
      ];
      lines.push(cells.map(escapeCsvCell).join(","));
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Build a ready-to-query SQLite database buffer with `_meta`, `entries`, and `senses`. */
export function buildSqliteBuffer(
  entries: Entry[],
  version: number,
  builtAt: string,
  anon: (h: string | null) => string | null,
): Buffer {
  const dbPath = join(tmpdir(), `mool-snapshot-${randomUUID()}.sqlite`);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      "CREATE TABLE _meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);" +
        "CREATE TABLE entries (entry_id TEXT PRIMARY KEY, headword TEXT NOT NULL, headword_norm TEXT NOT NULL, tier INTEGER NOT NULL, freq_rank INTEGER, licence_spdx TEXT NOT NULL, review_status TEXT NOT NULL, contributors TEXT NOT NULL, payload_json TEXT NOT NULL);" +
        "CREATE TABLE senses (entry_id TEXT NOT NULL, sense_id TEXT NOT NULL, sense_order INTEGER NOT NULL, pos TEXT NOT NULL, english_gloss TEXT NOT NULL, formal_hindi TEXT NOT NULL, transliteration_simple TEXT NOT NULL, gender TEXT, example_hindi TEXT NOT NULL, example_english TEXT NOT NULL, PRIMARY KEY (entry_id, sense_id));",
    );
    const insMeta = db.prepare("INSERT INTO _meta (key, value) VALUES (?, ?)");
    const insEntry = db.prepare("INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insSense = db.prepare("INSERT INTO senses VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    let reviewedCount = 0;
    let aiDraftCount = 0;
    let csttCount = 0;
    let hwnCount = 0;
    for (const e of entries) {
      if (e.published_revision.review_status === "ai_draft") aiDraftCount++;
      else reviewedCount++;
      const att = attestedSources(e);
      if (att.includes("cstt")) csttCount++;
      if (att.includes("iitb_hindi_wordnet")) hwnCount++;
    }
    db.exec("BEGIN");
    insMeta.run("version", String(version));
    insMeta.run("built_at", builtAt);
    insMeta.run("licence_spdx", "CC-BY-SA-4.0");
    insMeta.run("entry_count", String(entries.length));
    insMeta.run("reviewed_count", String(reviewedCount));
    insMeta.run("ai_draft_count", String(aiDraftCount));
    insMeta.run("cstt_attested_count", String(csttCount));
    insMeta.run("hwn_attested_count", String(hwnCount));
    for (const e of entries) {
      const rev = e.published_revision;
      insEntry.run(
        e.entry_id,
        e.headword,
        e.headword_norm,
        e.tier,
        e.freq_rank,
        rev.licence_spdx,
        rev.review_status,
        collectContributors(e, anon).join(", "),
        JSON.stringify(rev.payload),
      );
      for (const s of rev.payload.senses) {
        insSense.run(
          e.entry_id,
          s.sense_id,
          s.sense_order,
          s.pos,
          s.english_gloss,
          s.formal_hindi.devanagari,
          s.formal_hindi.transliteration_simple,
          s.formal_hindi.gender,
          s.example.hindi_devanagari,
          s.example.english,
        );
      }
    }
    db.exec("COMMIT");
    db.close();
    return readFileSync(dbPath);
  } finally {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    rmSync(dbPath, { force: true });
  }
}
