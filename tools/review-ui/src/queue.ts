import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { lintDraft, lintEntry } from "@mool/lint";
import {
  canonicalJson,
  computePayloadSha256,
  normalizeNfc,
  sha256Hex,
  validateDraft,
  validateEntry,
  validateExpertsRegistry,
  type Draft,
  type Entry,
  type EntryPayload,
} from "@mool/schema";

export type ReviewAction = "approve" | "edit" | "second_opinion" | "reject";
export type ReviewDecision = {
  filename: string;
  action: ReviewAction;
  reviewerHandle: string;
  nonCopyingConfirmed: boolean;
  notes?: string;
  changeSummary?: string;
  editedPayload?: EntryPayload;
};

const readJson = (p: string): unknown => JSON.parse(readFileSync(p, "utf8")) as unknown;
const writeJson = (p: string, d: unknown) =>
  writeFileSync(p, `${JSON.stringify(d, null, 2)}\n`, "utf8");
const existsOrSymlink = (p: string): boolean => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
const isSymlink = (p: string): boolean => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/** Load active reviewers/admins from data/experts.json. */
export function loadReviewers(rootDir: string) {
  const p = join(rootDir, "data", "experts.json");
  if (!existsSync(p)) return [];
  try {
    const res = validateExpertsRegistry(readJson(p));
    return res.ok
      ? res.value.experts.filter(
          (e) =>
            e.status === "active" &&
            (e.role === "reviewer" || e.role === "admin") &&
            e.contributor_terms_version === "v1",
        )
      : [];
  } catch {
    return [];
  }
}

/** Load and sort the Tier 1 -> Tier 2 review queue from data/drafts/. */
export function loadQueue(rootDir: string) {
  const draftsDir = join(rootDir, "data", "drafts");
  const entriesDir = join(rootDir, "data", "entries");
  const reviewers = loadReviewers(rootDir);
  const items: Array<{
    filename: string;
    draft: Draft;
    existingPayload: EntryPayload | null;
    lintOk: boolean;
    lintErrors: ReturnType<typeof lintDraft>["errors"];
  }> = [];
  const invalidFiles: Array<{ filename: string; error: string }> = [];
  if (!existsSync(draftsDir)) return { items, reviewers, invalidFiles };

  for (const filename of readdirSync(draftsDir).sort()) {
    if (!filename.endsWith(".json")) continue;
    const full = join(draftsDir, filename);
    if (lstatSync(full).isSymbolicLink() || !lstatSync(full).isFile()) continue;
    try {
      const parsed = validateDraft(readJson(full));
      if (!parsed.ok) {
        invalidFiles.push({ filename, error: parsed.errors.join("; ") });
        continue;
      }
      const draft = parsed.value;
      const lint = lintDraft(draft);
      const ep = join(entriesDir, filename);
      const er = existsSync(ep) && lstatSync(ep).isFile() ? validateEntry(readJson(ep)) : null;
      items.push({
        filename,
        draft,
        existingPayload: er?.ok ? er.value.published_revision.payload : null,
        lintOk: lint.ok,
        lintErrors: lint.errors,
      });
    } catch (err) {
      invalidFiles.push({ filename, error: err instanceof Error ? err.message : String(err) });
    }
  }
  items.sort(
    (a, b) =>
      a.draft.tier - b.draft.tier ||
      (a.draft.freq_rank ?? 1e9) - (b.draft.freq_rank ?? 1e9) ||
      a.draft.headword_norm.localeCompare(b.draft.headword_norm),
  );
  return { items, reviewers, invalidFiles };
}

/** Apply a review action to a draft, producing review-gate-compliant artifacts. */
export function applyReviewDecision(
  rootDir: string,
  d: ReviewDecision,
  now: () => string = () => new Date().toISOString(),
): { ok: true; outPath: string } | { ok: false; error: string; status?: number } {
  if (!d || typeof d !== "object" || Array.isArray(d))
    return { ok: false, error: "Invalid review decision", status: 400 };
  if (
    d.action !== "approve" &&
    d.action !== "edit" &&
    d.action !== "second_opinion" &&
    d.action !== "reject"
  )
    return { ok: false, error: "Invalid review action", status: 400 };
  if (
    typeof d.filename !== "string" ||
    !d.filename ||
    /[/\\]/.test(d.filename) ||
    !d.filename.endsWith(".json")
  )
    return { ok: false, error: "Invalid draft filename", status: 400 };
  if (typeof d.reviewerHandle !== "string")
    return { ok: false, error: "Select an active reviewer handle", status: 400 };
  if (d.notes !== undefined && typeof d.notes !== "string")
    return { ok: false, error: "Invalid notes", status: 400 };
  if (d.changeSummary !== undefined && typeof d.changeSummary !== "string")
    return { ok: false, error: "Invalid change summary", status: 400 };

  const draftPath = join(rootDir, "data", "drafts", d.filename);
  if (!existsSync(draftPath) || lstatSync(draftPath).isSymbolicLink())
    return { ok: false, error: `Draft not found: ${d.filename}`, status: 404 };
  const parsed = validateDraft(readJson(draftPath));
  if (!parsed.ok) return { ok: false, error: parsed.errors.join("; "), status: 400 };
  const draft = parsed.value;
  const reviewer = loadReviewers(rootDir).find((r) => r.handle === d.reviewerHandle);
  if (!reviewer) return { ok: false, error: "Select an active reviewer handle", status: 400 };

  const nowIso = now();
  const notes = d.notes?.trim() ? normalizeNfc(d.notes.trim()) : null;
  const rev = draft.draft_revision;
  if (d.action === "second_opinion") {
    const updatedDraft = {
      ...draft,
      draft_revision: { ...rev, review_notes: notes ?? rev.review_notes },
      draft_meta: { ...draft.draft_meta, needs_second_opinion: true },
    };
    const vDraft = validateDraft(updatedDraft);
    if (!vDraft.ok) return { ok: false, error: vDraft.errors.join("; "), status: 400 };
    writeJson(draftPath, vDraft.value);
    return { ok: true, outPath: draftPath };
  }
  if (d.action === "reject") {
    const dir = join(rootDir, "data", "rejected");
    const outPath = join(dir, d.filename);
    if (isSymlink(outPath))
      return { ok: false, error: `Refusing to overwrite symlink: ${d.filename}`, status: 409 };
    const reviewNotes = notes ?? "Rejected in review.";
    if (reviewNotes.length > 500)
      return { ok: false, error: "review_notes must be at most 500 characters", status: 400 };
    const updatedDraft = {
      ...draft,
      draft_revision: {
        ...rev,
        reviewer_handle: reviewer.handle,
        review_status: "rejected" as const,
        review_notes: reviewNotes,
        reviewed_at: nowIso,
      },
    };
    mkdirSync(dir, { recursive: true });
    writeJson(outPath, updatedDraft);
    unlinkSync(draftPath);
    return { ok: true, outPath };
  }
  if (d.nonCopyingConfirmed !== true)
    return { ok: false, error: "Non-copying confirmation required.", status: 400 };

  const dir = join(rootDir, "data", "entries");
  const outPath = join(dir, d.filename);
  if (existsOrSymlink(outPath))
    return { ok: false, error: `Entry already exists: ${d.filename}`, status: 409 };

  const payload = normalizeNfc(
    d.action === "edit" && d.editedPayload ? d.editedPayload : rev.payload,
  );
  const unchanged = d.action !== "edit" || canonicalJson(payload) === canonicalJson(rev.payload);
  const published_revision = unchanged
    ? {
        ...rev,
        reviewer_handle: reviewer.handle,
        review_status: "approved" as const,
        review_notes: notes,
        reviewed_at: nowIso,
      }
    : {
        ...rev,
        revision_id: sha256Hex(`rev:${draft.headword_norm}:${nowIso}`).slice(0, 26).toUpperCase(),
        parent_revision_id: rev.revision_id,
        content_sha256: computePayloadSha256(payload),
        author_type: "human" as const,
        author_handle: reviewer.handle,
        author_model: null,
        reviewer_handle: reviewer.handle,
        self_approval_basis: "ai_seed_edit" as const,
        review_status: "approved" as const,
        change_summary: normalizeNfc(
          d.changeSummary?.trim() || "Edited and approved AI seed draft.",
        ),
        review_notes: notes,
        created_at: nowIso,
        reviewed_at: nowIso,
        provenance: [
          ...rev.provenance,
          {
            source_type: "human_original" as const,
            source_ref: reviewer.handle,
            licence_spdx: "CC-BY-SA-4.0",
          },
        ],
        payload,
      };
  const entry: Entry = {
    schema_version: 1,
    entry_id: draft.entry_id,
    headword: draft.headword,
    headword_norm: draft.headword_norm,
    tier: draft.tier,
    freq_rank: draft.freq_rank,
    is_archived: draft.is_archived ?? false,
    published_revision,
    revision_history: [],
  };
  const vRes = validateEntry(entry);
  if (!vRes.ok) return { ok: false, error: vRes.errors.join("; "), status: 400 };
  const lRes = lintEntry(entry);
  if (!lRes.ok)
    return {
      ok: false,
      error: lRes.errors.map((e) => `${e.rule}: ${e.message}`).join("; "),
      status: 400,
    };

  mkdirSync(dir, { recursive: true });
  writeJson(outPath, entry);
  unlinkSync(draftPath);
  return { ok: true, outPath };
}
