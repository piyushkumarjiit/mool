import {
  validateDraft,
  validateEntry,
  validateEntryPayload,
  type Draft,
  type Entry,
} from "@mool/schema";
import { lintRevisionMeta, lintValidatedPayload, type LintIssue } from "./rules.js";

export interface LintResult {
  ok: boolean;
  errors: LintIssue[];
  warnings: LintIssue[];
}

function toResult(issues: LintIssue[]): LintResult {
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  return { ok: errors.length === 0, errors, warnings };
}

function schemaFailure(errors: string[]): LintResult {
  return toResult(
    errors.map((message) => ({
      rule: "schema-nfc",
      severity: "error",
      path: "schema",
      message,
    })),
  );
}

/** Lint a standalone EntryPayload against all applicable F12 rules. */
export function lintPayload(input: unknown): LintResult {
  const v = validateEntryPayload(input);
  if (!v.ok) return schemaFailure(v.errors);
  const issues: LintIssue[] = [];
  lintValidatedPayload(v.value, "payload", issues);
  return toResult(issues);
}

/** Lint an Entry (schema, provenance, and published_revision payload) against all F12 rules. */
export function lintEntry(input: unknown): LintResult {
  const v = validateEntry(input);
  if (!v.ok) return schemaFailure(v.errors);
  const entry: Entry = v.value;
  const issues: LintIssue[] = [];
  lintRevisionMeta(entry.published_revision, "published_revision", issues);
  lintValidatedPayload(entry.published_revision.payload, "published_revision.payload", issues);
  return toResult(issues);
}

/** Lint a Draft (schema, provenance, and draft_revision payload) against all F12 rules. */
export function lintDraft(input: unknown): LintResult {
  const v = validateDraft(input);
  if (!v.ok) return schemaFailure(v.errors);
  const draft: Draft = v.value;
  const issues: LintIssue[] = [];
  lintRevisionMeta(draft.draft_revision, "draft_revision", issues);
  lintValidatedPayload(draft.draft_revision.payload, "draft_revision.payload", issues);
  return toResult(issues);
}
