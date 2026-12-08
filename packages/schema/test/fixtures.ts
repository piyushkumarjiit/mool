import { computePayloadSha256 } from "../src/canonical.js";
import type { CreditsRegistry, Entry, EntryPayload, ExpertsRegistry } from "../src/types.js";

export const validPayload: EntryPayload = {
  schema_version: 1,
  headword: "hospital",
  senses: [
    {
      sense_id: "s1",
      sense_order: 1,
      pos: "noun",
      english_gloss: "Institution providing medical treatment",
      formal_hindi: {
        devanagari: "चिकित्सालय",
        transliteration_simple: "chikitsaalay",
        gender: "m",
      },
      alt_formal_hindi: [
        { devanagari: "रुग्णालय", transliteration_simple: "rugnaalay", gender: "m" },
      ],
      also_heard: [
        { devanagari: "अस्पताल", roman: "aspataal", kind: "everyday", note: "Everyday Hindi" },
        {
          devanagari: "हॉस्पिटल",
          roman: "hospital",
          kind: "english_loan",
          note: "English loanword",
        },
      ],
      example: {
        hindi_devanagari: "रोगी को तुरंत चिकित्सालय ले जाया गया।",
        hindi_transliteration_simple: "rogi ko turant chikitsaalay le jaaya gaya.",
        english: "The patient was taken to the hospital immediately.",
      },
      usage_note: "Standard formal term.",
    },
  ],
};

export const validNonNounPayload: EntryPayload = {
  schema_version: 1,
  headword: "walk",
  senses: [
    {
      sense_id: "s1",
      sense_order: 1,
      pos: "verb",
      english_gloss: "Move at a regular pace by lifting and setting down each foot",
      formal_hindi: {
        devanagari: "चलना",
        transliteration_simple: "chalna",
        gender: null,
      },
      alt_formal_hindi: [],
      also_heard: [],
      example: {
        hindi_devanagari: "वह रोज़ सुबह पार्क में चलती है।",
        hindi_transliteration_simple: "vah roz subah park mein chalti hai.",
        english: "She walks in the park every morning.",
      },
      usage_note: "",
    },
  ],
};

const sha = computePayloadSha256(validPayload);

export const validEntry: Entry = {
  schema_version: 1,
  entry_id: "01J00000000000000000000001",
  headword: "hospital",
  headword_norm: "hospital",
  tier: 1,
  freq_rank: 412,
  is_archived: false,
  published_revision: {
    revision_id: "01J00000000000000000000002",
    revision_number: 1,
    parent_revision_id: null,
    content_sha256: sha,
    licence_spdx: "CC-BY-SA-4.0",
    author_type: "human",
    author_handle: null,
    author_model: null,
    reviewer_handle: "captain_handle",
    self_approval_basis: "reader_feedback",
    review_status: "approved",
    change_summary: "Initial entry.",
    review_notes: null,
    created_at: "2026-12-10T10:00:00Z",
    reviewed_at: "2026-12-10T12:15:00Z",
    provenance: [
      {
        source_type: "wiktionary_kaikki",
        source_ref: "https://en.wiktionary.org/wiki/hospital",
        dump_date: "2026-10-01",
        licence_spdx: "CC-BY-SA-4.0",
      },
      {
        source_type: "reader_feedback",
        source_ref: "feedback:fb_01JXYZ",
        licence_spdx: "CC-BY-SA-4.0",
      },
    ],
    payload: validPayload,
  },
  revision_history: [],
};

export const validExperts: ExpertsRegistry = {
  schema_version: 1,
  experts: [
    {
      handle: "asha_sharma",
      display_name: "Asha Sharma",
      github_username: "ashasharma",
      role: "reviewer",
      is_hindi_expert: true,
      bio: "Hindi translator and editor.",
      status: "active",
      anonymize_attribution: false,
      contributor_terms_version: "v1",
      contributor_terms_accepted_at: "2026-12-09T08:00:00Z",
      created_at: "2026-12-09T08:00:00Z",
    },
  ],
};

export const validCredits: CreditsRegistry = {
  schema_version: 1,
  credits: {
    "feedback:fb_01JXYZ": { name: "Ravi K.", status: "active" },
    "feedback:fb_01JABC": { name: "Anon", status: "anonymized" },
  },
};
