import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  computePayloadSha256,
  normalizeNfc,
  sha256Hex,
  validateEntry,
  type Entry,
  type Revision,
} from "@mool/schema";

const writeJson = (p: string, d: unknown): void =>
  writeFileSync(p, `${JSON.stringify(d, null, 2)}\n`, "utf8");

function findEntryFile(rootDir: string, word: string): string | null {
  const entriesDir = join(rootDir, "data", "entries");
  if (!existsSync(entriesDir)) return null;

  const trimmed = word.trim();
  if (!trimmed) return null;

  if (!/[/\\]/.test(trimmed) && trimmed !== "." && trimmed !== "..") {
    const direct = join(entriesDir, `${trimmed}.json`);
    if (existsSync(direct) && !lstatSync(direct).isSymbolicLink()) return direct;
  }

  const targetNorm = normalizeNfc(trimmed).toLowerCase();
  const stack = [entriesDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        stack.push(full);
      } else if (name.endsWith(".json")) {
        try {
          const parsed = JSON.parse(readFileSync(full, "utf8")) as Partial<Entry>;
          if (parsed.headword === trimmed || parsed.headword_norm?.toLowerCase() === targetNorm) {
            return full;
          }
        } catch {
          // Ignore unreadable or malformed JSON when scanning for a headword match.
        }
      }
    }
  }
  return null;
}

function loadValidatedEntry(filePath: string): Entry {
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  const res = validateEntry(parsed);
  if (!res.ok) {
    throw new Error(`Invalid entry ${filePath}: ${res.errors.join("; ")}`);
  }
  return res.value;
}

function buildUpdatedEntry(entry: Entry, newRevision: Revision, isArchived: boolean): Entry {
  const archivedPrior: Revision = {
    ...entry.published_revision,
    review_status: "superseded",
  };
  const updated: Entry = {
    ...entry,
    is_archived: isArchived,
    published_revision: newRevision,
    revision_history: [...entry.revision_history, archivedPrior],
  };
  const res = validateEntry(updated);
  if (!res.ok) {
    throw new Error(`Updated entry failed validation: ${res.errors.join("; ")}`);
  }
  return res.value;
}

/**
 * Archive an entry by creating a new approved revision with `is_archived: true`.
 */
export function withdrawEntry(opts: {
  rootDir: string;
  word: string;
  reviewer: string;
  reason: string;
  nowIso?: string;
}): { filePath: string; entry: Entry } {
  const reviewer = opts.reviewer.trim();
  const reason = opts.reason.trim();
  if (!reviewer) throw new Error("--reviewer is required");
  if (!reason) throw new Error("--reason is required");

  const filePath = findEntryFile(opts.rootDir, opts.word);
  if (!filePath) throw new Error(`Unknown word: ${opts.word}`);

  const entry = loadValidatedEntry(filePath);
  const oldRev = entry.published_revision;
  const isAiDraft = oldRev.review_status === "ai_draft";
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const nextNumber = oldRev.revision_number + 1;

  const newRevision: Revision = {
    revision_id: sha256Hex(`rev:${entry.headword_norm}:${nextNumber}:${nowIso}`)
      .slice(0, 26)
      .toUpperCase(),
    revision_number: nextNumber,
    parent_revision_id: oldRev.revision_id,
    content_sha256: computePayloadSha256(oldRev.payload),
    licence_spdx: oldRev.licence_spdx,
    author_type: isAiDraft ? "human" : "revert",
    author_handle: reviewer,
    author_model: null,
    reviewer_handle: reviewer,
    self_approval_basis: isAiDraft ? "ai_seed_edit" : null,
    review_status: "approved",
    change_summary: normalizeNfc(`Withdrawn: ${reason}`).slice(0, 500),
    review_notes: normalizeNfc(reason).slice(0, 500),
    created_at: nowIso,
    reviewed_at: nowIso,
    provenance: oldRev.provenance,
    payload: oldRev.payload,
  };

  const updated = buildUpdatedEntry(entry, newRevision, true);
  writeJson(filePath, updated);
  return { filePath, entry: updated };
}

/**
 * Restore an entry to an earlier revision's payload with `is_archived: false`.
 */
export function restoreEntry(opts: {
  rootDir: string;
  word: string;
  revisionId: string;
  reviewer: string;
  reviewed?: boolean;
  nowIso?: string;
}): { filePath: string; entry: Entry; markedAiAsReviewed: boolean } {
  const reviewer = opts.reviewer.trim();
  const revisionId = opts.revisionId.trim();
  if (!reviewer) throw new Error("--reviewer is required");
  if (!revisionId) throw new Error("--revision is required");

  const filePath = findEntryFile(opts.rootDir, opts.word);
  if (!filePath) throw new Error(`Unknown word: ${opts.word}`);

  const entry = loadValidatedEntry(filePath);
  const allRevisions = [...entry.revision_history, entry.published_revision];
  const chosen = allRevisions.find((r) => r.revision_id === revisionId);
  if (!chosen) throw new Error(`Unknown revision '${revisionId}' for word '${opts.word}'`);

  const unreviewedAiHashes = new Set(
    allRevisions
      .filter((r) => r.author_type === "ai_seed" && r.reviewer_handle === null)
      .map((r) => r.content_sha256),
  );
  const wasAiDraft =
    chosen.review_status === "ai_draft" || unreviewedAiHashes.has(chosen.content_sha256);

  if (wasAiDraft && !opts.reviewed) {
    throw new Error(
      `Revision '${revisionId}' was an ai_draft; pass --reviewed to mark AI text as reviewed by ${reviewer}`,
    );
  }

  const oldRev = entry.published_revision;
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const nextNumber = oldRev.revision_number + 1;

  const newRevision: Revision = {
    revision_id: sha256Hex(`rev:${entry.headword_norm}:${nextNumber}:${nowIso}`)
      .slice(0, 26)
      .toUpperCase(),
    revision_number: nextNumber,
    parent_revision_id: oldRev.revision_id,
    content_sha256: computePayloadSha256(chosen.payload),
    licence_spdx: chosen.licence_spdx,
    author_type: "revert",
    author_handle: reviewer,
    author_model: null,
    reviewer_handle: reviewer,
    self_approval_basis: null,
    review_status: "approved",
    change_summary: normalizeNfc(`Restored revision ${chosen.revision_id}`).slice(0, 500),
    review_notes: null,
    created_at: nowIso,
    reviewed_at: nowIso,
    provenance: chosen.provenance,
    payload: chosen.payload,
  };

  const updated = buildUpdatedEntry(entry, newRevision, false);
  writeJson(filePath, updated);

  if (wasAiDraft) {
    console.log(`restoring ${entry.headword} marks AI text as reviewed by ${reviewer}`);
  }
  return { filePath, entry: updated, markedAiAsReviewed: wasAiDraft };
}

/**
 * CLI entrypoint for `entry-fix withdraw|restore`.
 */
export function runEntryFixCli(argv: string[] = process.argv.slice(2)): number {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        reviewer: { type: "string" },
        reason: { type: "string" },
        revision: { type: "string" },
        reviewed: { type: "boolean", default: false },
        root: { type: "string", default: process.cwd() },
      },
    });

    const [command, word] = positionals;
    if (!command || !word) {
      throw new Error(
        "Usage: entry-fix <withdraw|restore> <word> --reviewer <handle> [--reason <text> | --revision <id> [--reviewed]]",
      );
    }

    const rootDir = resolve(values.root);
    if (command === "withdraw") {
      if (!values.reviewer) throw new Error("--reviewer is required");
      if (!values.reason) throw new Error("--reason is required");
      const res = withdrawEntry({
        rootDir,
        word,
        reviewer: values.reviewer,
        reason: values.reason,
      });
      console.log(`withdrew ${res.entry.headword} (${res.filePath})`);
      return 0;
    }

    if (command === "restore") {
      if (!values.reviewer) throw new Error("--reviewer is required");
      if (!values.revision) throw new Error("--revision is required");
      const res = restoreEntry({
        rootDir,
        word,
        revisionId: values.revision,
        reviewer: values.reviewer,
        reviewed: values.reviewed,
      });
      console.log(`restored ${res.entry.headword} (${res.filePath})`);
      return 0;
    }

    throw new Error(`Unknown command: ${command}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
