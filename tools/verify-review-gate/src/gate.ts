import { lintEntry } from "@mool/lint";
import {
  canonicalJson,
  validateDraft,
  validateEntry,
  validateExpertsRegistry,
  type Entry,
  type Expert,
  type ExpertsRegistry,
} from "@mool/schema";

export type GateRule = "F1" | "F2" | "F6" | "F7" | "F8";
export interface GateViolation {
  rule: GateRule;
  path: string;
  message: string;
}
export interface GateResult {
  ok: boolean;
  violations: GateViolation[];
}
export interface GateInput {
  headEntries: Record<string, unknown>;
  baseEntries: Record<string, unknown>;
  baseDrafts: Record<string, unknown>;
  headDrafts: Record<string, unknown>;
  experts: unknown;
  changedFiles: string[];
  codeownersText?: string;
  prApproverLogins?: string[];
  prAuthorLogin?: string | null;
}

const PROTECTED = new Set([
  "/data/experts.json",
  "data/experts.json",
  "/CODEOWNERS",
  "CODEOWNERS",
  "*",
]);

function parseCodeownersHandles(text: string): Set<string> {
  const handles = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const [pattern = "", ...owners] = raw.trim().split(/\s+/);
    if (pattern && !pattern.startsWith("#") && PROTECTED.has(pattern)) {
      for (const t of owners) if (t.startsWith("@")) handles.add(t.slice(1).toLowerCase());
    }
  }
  return handles;
}

function hasRemovedAiSeedDraft(
  id: string,
  base: Record<string, unknown>,
  head: Record<string, unknown>,
): boolean {
  return Object.entries(base).some(([key, raw]) => {
    if (key in head) return false;
    const v = validateDraft(raw);
    return (
      v.ok &&
      v.value.draft_revision.revision_id === id &&
      v.value.draft_revision.author_type === "ai_seed"
    );
  });
}

function checkRegistry(input: GateInput, reg: ExpertsRegistry, out: GateViolation[]): void {
  if (!input.changedFiles.some((f) => f === "data/experts.json" || f === "CODEOWNERS")) return;
  const owners = parseCodeownersHandles(input.codeownersText ?? "");
  const admins = reg.experts.filter(
    (e) =>
      e.status === "active" && e.role === "admin" && owners.has(e.github_username.toLowerCase()),
  );
  if (input.prApproverLogins !== undefined) {
    const approvers = new Set(input.prApproverLogins.map((l) => l.toLowerCase()));
    if (!admins.some((a) => approvers.has(a.github_username.toLowerCase()))) {
      out.push({
        rule: "F7",
        path: "data/experts.json",
        message: "Requires approval by an active CODEOWNERS admin",
      });
    }
  } else if (reg.experts.length > 0 && admins.length === 0) {
    out.push({
      rule: "F7",
      path: "CODEOWNERS",
      message: "CODEOWNERS must list an active admin from experts.json",
    });
  }
}

function checkTransition(
  path: string,
  head: Entry,
  base: Entry | null,
  reviewer: Expert | undefined,
  experts: Map<string, Expert>,
  input: GateInput,
  out: GateViolation[],
): void {
  const fail = (rule: GateRule, message: string) => out.push({ rule, path, message });
  const rev = head.published_revision;

  if (base !== null) {
    if (head.revision_history.length < base.revision_history.length) {
      fail("F1", "revision_history cannot be truncated");
    } else {
      for (let i = 0; i < base.revision_history.length; i++) {
        if (canonicalJson(head.revision_history[i]) !== canonicalJson(base.revision_history[i])) {
          fail("F1", `revision_history[${i}] is immutable`);
        }
      }
    }
    if (canonicalJson(rev) === canonicalJson(base.published_revision)) {
      if (head.revision_history.length !== base.revision_history.length)
        fail("F1", "Unexpected revision_history growth");
      return;
    }
    if (rev.parent_revision_id !== base.published_revision.revision_id)
      fail("F6", "Stale parent_revision_id");
    if (rev.revision_number !== base.published_revision.revision_number + 1)
      fail("F1", "revision_number must increment");
    const archived = { ...base.published_revision, review_status: "superseded" as const };
    if (
      head.revision_history.length !== base.revision_history.length + 1 ||
      canonicalJson(head.revision_history[base.revision_history.length]) !== canonicalJson(archived)
    ) {
      fail("F1", "Prior published_revision must be archived verbatim as superseded");
    }
  }

  if (rev.author_type === "human" && rev.self_approval_basis === null) {
    if (!rev.author_handle || rev.author_handle === rev.reviewer_handle) {
      fail("F2", "Human edit requires author_handle !== reviewer_handle");
    } else {
      const author = experts.get(rev.author_handle);
      if (!author || author.status !== "active" || author.contributor_terms_version !== "v1") {
        fail(
          "F8",
          `author_handle '${rev.author_handle}' must be active with contributor_terms_version v1`,
        );
      }
    }
    if (
      input.prAuthorLogin &&
      reviewer?.github_username.toLowerCase() === input.prAuthorLogin.toLowerCase()
    ) {
      fail("F2", "PR author cannot review their own human edit");
    }
  } else if (rev.self_approval_basis === "ai_seed_edit") {
    if (
      !rev.parent_revision_id ||
      !hasRemovedAiSeedDraft(rev.parent_revision_id, input.baseDrafts, input.headDrafts)
    ) {
      fail(
        "F2",
        "ai_seed_edit requires parent_revision_id from an ai_seed draft removed in same PR",
      );
    }
  } else if (rev.author_type === "revert") {
    const ok = head.revision_history.some(
      (h) =>
        (h.review_status === "superseded" || h.review_status === "approved") &&
        h.content_sha256 === rev.content_sha256,
    );
    if (!ok) fail("F2", "Revert content_sha256 must match an earlier approved/superseded revision");
  } else if (rev.author_type === "ai_seed" && rev.self_approval_basis !== null) {
    fail("F2", "ai_seed revision cannot set self_approval_basis");
  }
}

/** Verify all v2 F1, F2, F6, F7, F8 review-gate invariants on base vs head state. */
export function verifyReviewGate(input: GateInput): GateResult {
  const out: GateViolation[] = [];
  const expertsRes = validateExpertsRegistry(input.experts);
  if (!expertsRes.ok) {
    return {
      ok: false,
      violations: expertsRes.errors.map((m) => ({
        rule: "F1",
        path: "data/experts.json",
        message: m,
      })),
    };
  }

  const experts = new Map(expertsRes.value.experts.map((e) => [e.handle, e]));
  checkRegistry(input, expertsRes.value, out);

  for (const basePath of Object.keys(input.baseEntries)) {
    if (!(basePath in input.headEntries))
      out.push({ rule: "F1", path: basePath, message: "Live entry cannot be deleted" });
  }

  for (const [path, rawHead] of Object.entries(input.headEntries)) {
    if (rawHead !== null && typeof rawHead === "object" && "draft_meta" in rawHead) {
      out.push({ rule: "F1", path, message: "draft_meta is forbidden in data/entries/" });
    }
    const headRes = validateEntry(rawHead);
    if (!headRes.ok) {
      for (const message of headRes.errors) out.push({ rule: "F1", path, message });
      continue;
    }
    const lintRes = lintEntry(rawHead);
    if (!lintRes.ok) {
      for (const e of lintRes.errors)
        out.push({ rule: "F1", path, message: `${e.rule}: ${e.message}` });
    }

    const head = headRes.value;
    const rh = head.published_revision.reviewer_handle;
    const rev = rh ? experts.get(rh) : undefined;
    if (!rev || rev.status !== "active" || (rev.role !== "reviewer" && rev.role !== "admin")) {
      out.push({
        rule: rev && rev.status !== "active" ? "F7" : "F1",
        path,
        message: `reviewer_handle '${rh ?? "null"}' must be an active reviewer or admin`,
      });
    }

    let base: Entry | null = null;
    if (path in input.baseEntries) {
      const baseRes = validateEntry(input.baseEntries[path]);
      if (!baseRes.ok) {
        out.push({ rule: "F1", path, message: "Base entry failed schema validation" });
        continue;
      }
      base = baseRes.value;
    }
    checkTransition(path, head, base, rev, experts, input, out);
  }

  return { ok: out.length === 0, violations: out };
}
