import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  computePayloadSha256,
  normalizeNfc,
  normalizeNfcString,
  validateCreditsRegistry,
  validateDraft,
  validateEntry,
  validateEntryPayload,
  validateExpertsRegistry,
  validateMoolAcceptAttestedV1,
  validateMoolAcceptV1,
  validateProvenanceItem,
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

describe("canonical hashing, payload, provenance, registry, and mool-accept-v1 contracts", () => {
  it("produces identical NFC canonical JSON and SHA-256 across key order and NFD/NFC variants", () => {
    const nfcPayload = makePayload("water");
    const nfdPayload: EntryPayload = {
      senses: [
        {
          usage_note: "",
          example: {
            english: "Water is life.",
            hindi_transliteration_simple: "jal hi jivan hai.",
            hindi_devanagari: "जल ही जीवन है।",
          },
          also_heard: [],
          alt_formal_hindi: [],
          formal_hindi: {
            gender: "m",
            transliteration_simple: "jal",
            devanagari: "जल",
          },
          english_gloss: "water",
          pos: "noun",
          sense_order: 1,
          sense_id: "s1",
        },
      ],
      headword: "water",
      schema_version: 1,
    };
    // NFD decomposed Devanagari nukta (U+0928 + U+093C) vs NFC (U+0929)
    nfcPayload.senses[0]!.formal_hindi.devanagari = "\u0929";
    nfdPayload.senses[0]!.formal_hindi.devanagari = "\u0928\u093c";

    const normalized = normalizeNfc(nfdPayload);
    expect(normalized.senses[0]!.formal_hindi.devanagari).toBe("\u0929");

    const canonNfc = canonicalJson(nfcPayload);
    const canonNfd = canonicalJson(nfdPayload);
    expect(canonNfd).toBe(canonNfc);

    const expectedSha = createHash("sha256").update(canonNfc, "utf8").digest("hex");
    expect(computePayloadSha256(nfcPayload)).toBe(expectedSha);
    expect(computePayloadSha256(nfdPayload)).toBe(expectedSha);
  });

  it("enforces EntryPayload noun gender, sense count, and 500-char text limits", () => {
    const missingGender = makePayload();
    missingGender.senses[0]!.formal_hindi.gender = null;
    const genderRes = validateEntryPayload(missingGender);
    expect(genderRes.ok).toBe(false);
    if (!genderRes.ok) {
      expect(genderRes.errors).toContain(
        "payload.senses[0].formal_hindi.gender: required for noun",
      );
    }

    const tooManySenses = makePayload();
    const baseSense = tooManySenses.senses[0]!;
    tooManySenses.senses = Array.from({ length: 9 }, (_, i) => ({
      ...baseSense,
      sense_id: `s${i + 1}`,
      sense_order: i + 1,
    }));
    const countRes = validateEntryPayload(tooManySenses);
    expect(countRes.ok).toBe(false);
    if (!countRes.ok) {
      expect(countRes.errors).toContain("payload.senses: max 8 senses");
    }

    const longNote = makePayload();
    longNote.senses[0]!.usage_note = "a".repeat(501);
    const noteRes = validateEntryPayload(longNote);
    expect(noteRes.ok).toBe(false);
    if (!noteRes.ok) {
      expect(noteRes.errors).toContain("payload.senses[0].usage_note: exceeds max 500");
    }
  });

  it("enforces Entry and Draft lifecycle guards", () => {
    const entryWithDraftMeta = makeEntry() as unknown as Record<string, unknown>;
    entryWithDraftMeta["draft_meta"] = {
      draft_confidence: "high",
      reviewer_flag: null,
      lint_warnings: [],
      needs_second_opinion: false,
    };
    const entryMetaRes = validateEntry(entryWithDraftMeta);
    expect(entryMetaRes.ok).toBe(false);
    if (!entryMetaRes.ok) {
      expect(entryMetaRes.errors).toContain("entry: draft fields not allowed");
    }

    const unapprovedEntry = makeEntry();
    unapprovedEntry.published_revision.review_status = "submitted";
    const unapprovedRes = validateEntry(unapprovedEntry);
    expect(unapprovedRes.ok).toBe(false);
    if (!unapprovedRes.ok) {
      expect(unapprovedRes.errors).toContain(
        "published_revision.review_status: must be approved or ai_draft",
      );
    }

    const badDraft = makeDraft();
    (badDraft.draft_revision as unknown as Record<string, unknown>)["author_type"] = "human";
    (badDraft.draft_revision as unknown as Record<string, unknown>)["reviewer_handle"] = "rev_1";
    const badDraftRes = validateDraft(badDraft);
    expect(badDraftRes.ok).toBe(false);
    if (!badDraftRes.ok) {
      expect(badDraftRes.errors).toContain("draft_revision: invalid draft metadata");
    }
  });

  it("enforces Provenance, ExpertsRegistry, and CreditsRegistry constraints", () => {
    expect(
      validateProvenanceItem({
        source_type: "reader_feedback",
        source_ref: "feedback:fb_123",
        licence_spdx: "CC0-1.0",
      }).ok,
    ).toBe(true);

    const badProv = validateProvenanceItem({
      source_type: "reader_feedback",
      source_ref: "issue:123",
      licence_spdx: "CC0-1.0",
    });
    expect(badProv.ok).toBe(false);
    if (!badProv.ok) {
      expect(badProv.errors).toContain("provenance.source_ref: must match feedback:<opaque_id>");
    }

    const badExperts = validateExpertsRegistry({
      schema_version: 1,
      experts: [
        {
          handle: "exp_1",
          display_name: "https://example.com",
          github_username: "exp1",
          role: "expert_editor",
          is_hindi_expert: true,
          bio: "b".repeat(301),
          status: "active",
          anonymize_attribution: false,
          contributor_terms_version: "1",
          contributor_terms_accepted_at: "2026-01-01T00:00:00Z",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    expect(badExperts.ok).toBe(false);
    if (!badExperts.ok) {
      expect(badExperts.errors).toContain("experts[0].display_name: URLs not allowed");
      expect(badExperts.errors).toContain("experts[0].bio: exceeds max 300");
    }

    const badCredits = validateCreditsRegistry({
      schema_version: 1,
      credits: {
        bad_key: { name: "x".repeat(51), status: "active" },
      },
    });
    expect(badCredits.ok).toBe(false);
    if (!badCredits.ok) {
      expect(badCredits.errors).toContain("credits[bad_key]: invalid key");
      expect(badCredits.errors).toContain("credits[bad_key].name: exceeds max 50");
    }
  });

  it("validates mool-accept-v1 accept and accept_new_word payloads and rejects invalid ones", () => {
    const acceptEdit = validateMoolAcceptV1({
      v: 1,
      schema: "mool-accept-v1",
      action: "accept",
      feedback_id: "feedback:fb_42",
      entry_id: "en_water",
      base_revision_id: "rev_1",
      sense_id: "s1",
      patched_payload: makePayload("drinking water"),
      credit_name: "Asha",
    });
    expect(acceptEdit.ok).toBe(true);

    const acceptNewWord = validateMoolAcceptV1({
      v: 1,
      schema: "mool-accept-v1",
      action: "accept_new_word",
      feedback_id: "feedback:fb_43",
      headword: "river",
      credit_name: null,
    });
    expect(acceptNewWord.ok).toBe(true);

    const badAccept = validateMoolAcceptV1({
      v: 1,
      schema: "mool-accept-v1",
      action: "reject",
      feedback_id: "fb_43",
      credit_name: "www.example.com",
    });
    expect(badAccept.ok).toBe(false);
    if (!badAccept.ok) {
      expect(badAccept.errors).toContain("feedback_id: must match feedback:<opaque_id>");
      expect(badAccept.errors).toContain("credit_name: URLs not allowed");
      expect(badAccept.errors).toContain("action: expected accept or accept_new_word");
    }
  });

  it("allows null github_username for reviewers only and validates MoolAcceptAttestedV1", () => {
    const exp = (role: string, github_username: string | null) => ({
      schema_version: 1,
      experts: [
        {
          handle: "sunita",
          display_name: "Sunita K.",
          github_username,
          role,
          is_hindi_expert: true,
          bio: "",
          status: "active",
          anonymize_attribution: false,
          contributor_terms_version: "v1",
          contributor_terms_accepted_at: "2026-12-13T00:00:00Z",
          created_at: "2026-12-13T00:00:00Z",
        },
      ],
    });
    expect(validateExpertsRegistry(exp("reviewer", null)).ok).toBe(true);
    const ba = validateExpertsRegistry(exp("admin", null));
    expect(!ba.ok && ba.errors).toContain("experts[0].github_username: required for admin");
    const mkExpert = (handle: string) => ({
      ...exp("reviewer", null).experts[0]!,
      handle,
    });
    expect(
      validateExpertsRegistry({
        schema_version: 1,
        experts: [mkExpert("sunita"), mkExpert("piyush_1"), mkExpert("aunt-ji")],
      }).ok,
    ).toBe(true);
    const dup = validateExpertsRegistry({
      schema_version: 1,
      experts: [mkExpert("sunita"), mkExpert("sunita")],
    });
    expect(!dup.ok && dup.errors).toContain("experts[1].handle: duplicate handle 'sunita'");
    for (const badHandle of ["Sunita", "sun ita", "a", "a".repeat(33), "-sunita"]) {
      const r = validateExpertsRegistry({ schema_version: 1, experts: [mkExpert(badHandle)] });
      expect(!r.ok && r.errors).toContain(
        "experts[0].handle: must match /^[a-z0-9][a-z0-9_-]{1,31}$/",
      );
    }
    const att = {
      v: 1,
      schema: "mool-accept-attested-v1",
      issue_number: 42,
      reviewer_handle: "sunita",
      reviewer_device_id: "dev_1",
      attested_at: "2026-12-13T18:30:00.000Z",
      accept: {
        v: 1,
        schema: "mool-accept-v1",
        action: "accept_new_word",
        feedback_id: "feedback:fb_44",
        headword: "river",
        credit_name: null,
      },
      attestation_hmac: "a".repeat(64),
    };
    expect(validateMoolAcceptAttestedV1(att).ok).toBe(true);
    const bad = validateMoolAcceptAttestedV1({
      ...att,
      issue_number: 0,
      attested_at: "x",
      attestation_hmac: "z",
    });
    expect(!bad.ok && bad.errors).toEqual(
      expect.arrayContaining([
        "issue_number: expected positive int",
        "attested_at: invalid ISO timestamp",
        "attestation_hmac: expected 64-char lowercase hex",
      ]),
    );
  });

  it("validates ai_draft entry invariants and cstt/iitb_hindi_wordnet provenance", () => {
    const ai = makeEntry();
    const p = (source_type: string, source_ref: string, licence_spdx: string) => ({
      source_type,
      source_ref,
      licence_spdx,
    });
    Object.assign(ai.published_revision, {
      author_type: "ai_seed",
      author_handle: null,
      author_model: "m@draft-v3",
      reviewer_handle: null,
      reviewed_at: null,
      self_approval_basis: null,
      review_status: "ai_draft",
      provenance: [
        p("ai_seed", "m@draft-v3", "CC-BY-SA-4.0"),
        p("cstt", "cstt:shabd:water#s1", "LicenseRef-CSTT-Permission"),
        p("iitb_hindi_wordnet", "iitb-hwn:water#s1", "LicenseRef-IITB-HWN-Permission"),
      ],
    });
    expect(validateEntry(ai).ok).toBe(true);
    const bad = structuredClone(ai);
    bad.published_revision.author_type = "human";
    bad.revision_history = [{ ...ai.published_revision, review_status: "superseded" }];
    const res = validateEntry(bad);
    expect(!res.ok && res.errors).toEqual(
      expect.arrayContaining([
        "published_revision: invalid ai_draft metadata",
        "revision_history: must be empty for ai_draft",
      ]),
    );
  });

  it("rejects unknown keys on payload, sense, formal_hindi, alt_formal_hindi, also_heard, and example", () => {
    const payload = makePayload() as unknown as Record<string, unknown>;
    payload["extra_payload"] = 1;
    const sense = (payload["senses"] as Array<Record<string, unknown>>)[0]!;
    sense["extra_sense"] = "x";
    (sense["formal_hindi"] as Record<string, unknown>)["note"] = "extra";
    sense["alt_formal_hindi"] = [
      { devanagari: "पानी", transliteration_simple: "pani", gender: "m", extra_alt: 1 },
    ];
    sense["also_heard"] = [
      {
        devanagari: "वाटर",
        roman: "water",
        kind: "english_loan",
        note: "",
        transliteration_simple: "extra",
      },
    ];
    (sense["example"] as Record<string, unknown>)["extra_example"] = true;

    const res = validateEntryPayload(payload);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors).toEqual(
        expect.arrayContaining([
          "payload.extra_payload: unknown key",
          "payload.senses[0].extra_sense: unknown key",
          "payload.senses[0].formal_hindi.note: unknown key",
          "payload.senses[0].alt_formal_hindi[0].extra_alt: unknown key",
          "payload.senses[0].also_heard[0].transliteration_simple: unknown key",
          "payload.senses[0].example.extra_example: unknown key",
        ]),
      );
    }
  });

  it("validates real entries in data/entries and rejects unknown keys on real entries", () => {
    const entriesDir = resolve(repoRoot, "data/entries");
    const files = readdirSync(entriesDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .slice(0, 50);
    expect(files.length).toBe(50);
    for (const file of files) {
      const raw = JSON.parse(readFileSync(resolve(entriesDir, file), "utf8")) as Entry;
      expect(validateEntry(raw).ok, file).toBe(true);
    }

    const sample = JSON.parse(readFileSync(resolve(entriesDir, files[0]!), "utf8")) as Record<
      string,
      unknown
    >;
    const pub = sample["published_revision"] as Record<string, unknown>;
    const payload = pub["payload"] as Record<string, unknown>;
    payload["unexpected_field"] = "bad";
    const badRes = validateEntry(sample);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.errors).toContain("published_revision.payload.unexpected_field: unknown key");
    }
  });
});
