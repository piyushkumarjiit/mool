import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  computePayloadSha256,
  normalizeNfcString,
  validateCreditsRegistry,
  validateDraft,
  validateEntry,
  validateExpertsRegistry,
  type Draft,
  type Entry,
  type EntryPayload,
} from "../src/index.js";

const repoRoot = resolve(import.meta.dirname, "../../..");

describe("@mool/schema smoke", () => {
  it("normalizes NFC, canonicalizes JSON, and validates repo registries", () => {
    expect(normalizeNfcString("\u0928\u093c")).toBe("\u0929");
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(
      validateExpertsRegistry(
        JSON.parse(readFileSync(resolve(repoRoot, "data/experts.json"), "utf8")),
      ).ok,
    ).toBe(true);
    expect(
      validateCreditsRegistry(
        JSON.parse(readFileSync(resolve(repoRoot, "data/credits.json"), "utf8")),
      ).ok,
    ).toBe(true);
  });
});

function makePayload(englishGloss = "water"): EntryPayload {
  return {
    schema_version: 1,
    headword: "water",
    senses: [
      {
        sense_id: "s1",
        sense_order: 1,
        pos: "noun",
        english_gloss: englishGloss,
        formal_hindi: { devanagari: "जल", transliteration_simple: "jal", gender: "m" },
        alt_formal_hindi: [],
        also_heard: [],
        example: {
          hindi_devanagari: "जल ही जीवन है।",
          hindi_transliteration_simple: "jal hi jivan hai.",
          english: "Water is life.",
        },
        usage_note: "",
      },
    ],
  };
}

function makeEntry(overrides?: Partial<Entry>): Entry {
  const payload = makePayload();
  return {
    schema_version: 1,
    entry_id: "en_water",
    headword: "water",
    headword_norm: "water",
    tier: 1,
    freq_rank: 100,
    is_archived: false,
    published_revision: {
      revision_id: "rev_1",
      revision_number: 1,
      parent_revision_id: null,
      content_sha256: computePayloadSha256(payload),
      licence_spdx: "CC-BY-SA-4.0",
      author_type: "human",
      author_handle: "expert_1",
      author_model: null,
      reviewer_handle: "reviewer_1",
      self_approval_basis: null,
      review_status: "approved",
      change_summary: "",
      review_notes: "",
      created_at: "2026-01-01T00:00:00Z",
      reviewed_at: "2026-01-01T01:00:00Z",
      provenance: [
        {
          source_type: "human_original",
          source_ref: "human:expert_1",
          dump_date: null,
          licence_spdx: "CC-BY-SA-4.0",
        },
      ],
      payload,
    },
    revision_history: [],
    ...overrides,
  };
}

function makeDraft(overrides?: Partial<Draft>): Draft {
  const payload = makePayload();
  return {
    schema_version: 1,
    entry_id: "en_water",
    headword: "water",
    headword_norm: "water",
    tier: 1,
    freq_rank: 100,
    draft_revision: {
      revision_id: "rev_d1",
      revision_number: 1,
      parent_revision_id: null,
      content_sha256: computePayloadSha256(payload),
      licence_spdx: "CC-BY-SA-4.0",
      author_type: "ai_seed",
      author_handle: null,
      author_model: "gemini-2.5",
      reviewer_handle: null,
      self_approval_basis: null,
      review_status: "draft",
      change_summary: "",
      review_notes: null,
      created_at: "2026-01-01T00:00:00Z",
      reviewed_at: null,
      provenance: [
        {
          source_type: "ai_seed",
          source_ref: "seed:1",
          dump_date: null,
          licence_spdx: "CC-BY-SA-4.0",
        },
      ],
      payload,
    },
    draft_meta: {
      draft_confidence: "high",
      reviewer_flag: null,
      lint_warnings: [],
      needs_second_opinion: false,
    },
    ...overrides,
  };
}

describe("validateEntry and validateDraft edge cases", () => {
  it("accepts valid entry and draft with empty review_notes", () => {
    expect(validateEntry(makeEntry())).toEqual({ ok: true, value: makeEntry() });
    expect(validateDraft(makeDraft())).toEqual({ ok: true, value: makeDraft() });
  });

  it("rejects whitespace-only nullable identifier and timestamp fields", () => {
    const entry = makeEntry();
    entry.published_revision.reviewer_handle = "   ";
    entry.published_revision.reviewed_at = " ";
    entry.published_revision.author_handle = "";
    const entryRes = validateEntry(entry);
    expect(entryRes.ok).toBe(false);
    if (!entryRes.ok) {
      expect(entryRes.errors).toContain("published_revision.reviewer_handle: must be non-empty");
      expect(entryRes.errors).toContain("published_revision.reviewed_at: must be non-empty");
      expect(entryRes.errors).toContain("published_revision.author_handle: must be non-empty");
    }

    const draft = makeDraft();
    draft.draft_revision.author_model = " \t ";
    const draftRes = validateDraft(draft);
    expect(draftRes.ok).toBe(false);
    if (!draftRes.ok) {
      expect(draftRes.errors).toContain("draft_revision.author_model: must be non-empty");
    }
  });

  it("returns validation errors instead of throwing on non-string reviewer_handle or author_model", () => {
    const entry = makeEntry();
    (entry.published_revision as unknown as Record<string, unknown>)["reviewer_handle"] = 123;
    const entryRes = validateEntry(entry);
    expect(entryRes.ok).toBe(false);
    if (!entryRes.ok) {
      expect(entryRes.errors).toContain("published_revision.reviewer_handle: expected string");
    }

    const draft = makeDraft();
    (draft.draft_revision as unknown as Record<string, unknown>)["author_model"] = 123;
    const draftRes = validateDraft(draft);
    expect(draftRes.ok).toBe(false);
    if (!draftRes.ok) {
      expect(draftRes.errors).toContain("draft_revision.author_model: expected string");
    }
  });

  it("rejects mismatched content_sha256 in Entry and Draft revisions", () => {
    const entry = makeEntry();
    entry.published_revision.content_sha256 = "0".repeat(64);
    const entryRes = validateEntry(entry);
    expect(entryRes.ok).toBe(false);
    if (!entryRes.ok) {
      expect(entryRes.errors).toContain("published_revision.content_sha256: mismatch");
    }

    const draft = makeDraft();
    draft.draft_revision.content_sha256 = "0".repeat(64);
    const draftRes = validateDraft(draft);
    expect(draftRes.ok).toBe(false);
    if (!draftRes.ok) {
      expect(draftRes.errors).toContain("draft_revision.content_sha256: mismatch");
    }
  });

  it("reports payload byte-size error even when prior fields have errors", () => {
    const entry = makeEntry({ entry_id: "" });
    entry.published_revision.payload = makePayload("x".repeat(17000));
    const res = validateEntry(entry);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors).toContain("entry_id: must be non-empty");
      expect(res.errors).toContain("published_revision.payload: exceeds 16384 bytes");
    }
  });
});
