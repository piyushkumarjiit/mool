import {
  computePayloadSha256,
  type Draft,
  type Entry,
  type EntryPayload,
  type Sense,
} from "@mool/schema";
import type { LintRuleId } from "../src/rules.js";

export interface RuleFixturePair {
  rule: LintRuleId;
  pass: EntryPayload;
  fail: EntryPayload;
}

const makeSense = (o?: Partial<Sense>): Sense => ({
  sense_id: "s1",
  sense_order: 1,
  pos: "noun",
  english_gloss: "water",
  formal_hindi: { devanagari: "जल", transliteration_simple: "jal", gender: "m" },
  alt_formal_hindi: [],
  also_heard: [],
  example: {
    hindi_devanagari: "जल ही जीवन है।",
    hindi_transliteration_simple: "jal hi jivan hai.",
    english: "Water is life.",
  },
  usage_note: "",
  ...o,
});

export const makePayload = (p?: Partial<EntryPayload>, s?: Partial<Sense>): EntryPayload => ({
  schema_version: 1,
  headword: "water",
  senses: [makeSense(s)],
  ...p,
});

const baseHeader = (payload: EntryPayload) => ({
  schema_version: 1 as const,
  entry_id: "en_water",
  headword: payload.headword,
  headword_norm: payload.headword.toLowerCase(),
  tier: 1 as const,
  freq_rank: 100,
});

const baseRev = (payload: EntryPayload, licenceSpdx: string) => ({
  revision_id: "rev_1",
  revision_number: 1,
  parent_revision_id: null,
  content_sha256: computePayloadSha256(payload),
  licence_spdx: licenceSpdx,
  self_approval_basis: null,
  change_summary: "",
  review_notes: null,
  created_at: "2026-01-01T00:00:00Z",
  payload,
});

export function makeDraft(payload: EntryPayload, licenceSpdx = "CC-BY-SA-4.0"): Draft {
  return {
    ...baseHeader(payload),
    draft_revision: {
      ...baseRev(payload, licenceSpdx),
      author_type: "ai_seed",
      author_handle: null,
      author_model: "test-model",
      reviewer_handle: null,
      review_status: "draft",
      reviewed_at: null,
      provenance: [{ source_type: "ai_seed", source_ref: "seed:test", licence_spdx: licenceSpdx }],
    },
    draft_meta: {
      draft_confidence: "high",
      reviewer_flag: null,
      lint_warnings: [],
      needs_second_opinion: false,
    },
  };
}

export function makeEntry(payload: EntryPayload, licenceSpdx = "CC-BY-SA-4.0"): Entry {
  return {
    ...baseHeader(payload),
    is_archived: false,
    published_revision: {
      ...baseRev(payload, licenceSpdx),
      author_type: "human",
      author_handle: "expert_1",
      author_model: null,
      reviewer_handle: "reviewer_1",
      review_status: "approved",
      reviewed_at: "2026-01-01T01:00:00Z",
      provenance: [
        { source_type: "human_original", source_ref: "human:expert_1", licence_spdx: licenceSpdx },
      ],
    },
    revision_history: [],
  };
}

const ex = (hindi_devanagari: string) => ({
  hindi_devanagari,
  hindi_transliteration_simple: "example",
  english: "Example sentence.",
});

export const RULE_FIXTURES: Record<LintRuleId, RuleFixturePair> = {
  "schema-nfc": {
    rule: "schema-nfc",
    pass: makePayload(
      { headword: "new" },
      {
        pos: "adjective",
        english_gloss: "new",
        formal_hindi: { devanagari: "\u0929या", transliteration_simple: "naya", gender: null },
        example: ex("यह \u0929या घर है।"),
      },
    ),
    fail: makePayload(
      { headword: "new" },
      {
        pos: "adjective",
        english_gloss: "new",
        formal_hindi: {
          devanagari: "\u0928\u093cया",
          transliteration_simple: "naya",
          gender: null,
        },
        example: ex("यह \u0929या घर है।"),
      },
    ),
  },
  "allowed-chars": {
    rule: "allowed-chars",
    pass: makePayload(
      { headword: "parents" },
      {
        english_gloss: "parents",
        formal_hindi: { devanagari: "माता-पिता", transliteration_simple: "mata-pita", gender: "m" },
        example: ex("माता-पिता का सम्मान करें।"),
      },
    ),
    fail: makePayload(
      { headword: "parents" },
      {
        english_gloss: "parents",
        formal_hindi: {
          devanagari: "माता-पिता1",
          transliteration_simple: "mata-pita",
          gender: "m",
        },
        example: ex("माता-पिता का सम्मान करें।"),
      },
    ),
  },
  "noun-gender": {
    rule: "noun-gender",
    pass: makePayload(
      { headword: "walk" },
      {
        pos: "verb",
        english_gloss: "to walk",
        formal_hindi: { devanagari: "चलना", transliteration_simple: "chalna", gender: null },
        example: ex("सुबह चलना अच्छा है।"),
      },
    ),
    fail: makePayload(
      { headword: "walk" },
      {
        pos: "verb",
        english_gloss: "to walk",
        formal_hindi: { devanagari: "चलना", transliteration_simple: "chalna", gender: "m" },
        example: ex("सुबह चलना अच्छा है।"),
      },
    ),
  },
  "alt-formal-hindi": {
    rule: "alt-formal-hindi",
    pass: makePayload(
      {},
      {
        alt_formal_hindi: [{ devanagari: "नीर", transliteration_simple: "neer", gender: "m" }],
      },
    ),
    fail: makePayload(
      {},
      {
        alt_formal_hindi: [{ devanagari: "जल", transliteration_simple: "jal", gender: "m" }],
      },
    ),
  },
  "also-heard": {
    rule: "also-heard",
    pass: makePayload(
      {},
      {
        also_heard: [
          { devanagari: "पानी", roman: "pani", kind: "everyday", note: "" },
          { devanagari: "वॉटर", roman: "water", kind: "english_loan", note: "" },
        ],
      },
    ),
    fail: makePayload(
      {},
      {
        also_heard: [
          { devanagari: "जल", roman: "jal", kind: "everyday", note: "duplicate" },
          { devanagari: "water", roman: "water", kind: "english_loan", note: "" },
        ],
      },
    ),
  },
  "example-loanword-ban": {
    rule: "example-loanword-ban",
    pass: makePayload(
      { headword: "cup" },
      {
        english_gloss: "cup",
        formal_hindi: { devanagari: "प्याला", transliteration_simple: "pyala", gender: "m" },
        also_heard: [{ devanagari: "कप", roman: "cup", kind: "english_loan", note: "" }],
        example: ex("प्याला मेज पर रखा है।"),
      },
    ),
    fail: makePayload(
      { headword: "cup" },
      {
        english_gloss: "cup",
        formal_hindi: { devanagari: "प्याला", transliteration_simple: "pyala", gender: "m" },
        also_heard: [{ devanagari: "कप", roman: "cup", kind: "english_loan", note: "" }],
        example: ex("प्याला और कप मेज पर हैं।"),
      },
    ),
  },
  "stem-check": {
    rule: "stem-check",
    pass: makePayload(
      { headword: "room" },
      {
        english_gloss: "room",
        formal_hindi: { devanagari: "कमरा", transliteration_simple: "kamra", gender: "m" },
        example: ex("कमरे में रोशनी है।"),
      },
    ),
    fail: makePayload(
      { headword: "room" },
      {
        english_gloss: "room",
        formal_hindi: { devanagari: "कमरा", transliteration_simple: "kamra", gender: "m" },
        example: ex("यह स्थान बहुत बड़ा है।"),
      },
    ),
  },
  "provenance-hygiene": {
    rule: "provenance-hygiene",
    pass: makePayload({}, { usage_note: "Common literary term for water." }),
    fail: makePayload({}, { usage_note: "See <b>details</b> at https://example.com" }),
  },
};
