# Mool Data Model

This document owns the canonical schemas, Unicode normalization, and payload hashing rules in `packages/schema`.

## Schemas

- **Entry (`data/entries/<headword_norm>.json`)**: `schema_version: 1`, `entry_id`, `headword`, `headword_norm`, `tier` (`1 | 2`), `freq_rank`, `is_archived`, `published_revision` (`review_status: "approved"`, non-null `reviewer_handle`, zero `draft_meta`), and `revision_history` (`"superseded" | "approved"`).
- **EntryPayload**: `schema_version: 1`, `headword`, `senses` (1–8 senses, max 16 KB canonical UTF-8). Each sense has `sense_id`, `sense_order`, `pos`, `english_gloss`, `formal_hindi` (`gender` required non-null `m | f | mf` for `noun`), `alt_formal_hindi`, `also_heard` (`kind: "everyday" | "english_loan"`), `example`, and `usage_note` (max 500 chars on text fields).
- **Draft (`data/drafts/<headword_norm>.json`)**: headword header plus `draft_revision` (`author_type: "ai_seed"`, `author_handle: null`, `author_model`, `reviewer_handle: null`, `review_status: "draft"`) and `draft_meta` (`draft_confidence`, `reviewer_flag`, `lint_warnings`, `needs_second_opinion`).
- **Provenance**: non-empty array of `{ source_type, source_ref, dump_date?, licence_spdx }`, where `source_type` is `"wiktionary_kaikki" | "human_original" | "ai_seed" | "reader_feedback"`. `reader_feedback` requires `source_ref: "feedback:<opaque_id>"`; `self_approval_basis` is `null | "ai_seed_edit" | "reader_feedback"`.
- **Expert Registry (`data/experts.json`)**: `schema_version: 1`, `experts` array (`github_username: string | null`, required non-null for `admin`, `role: "expert_editor" | "reviewer" | "admin"`, `status: "active" | "suspended" | "anonymized"`, `display_name` <= 50 chars, `bio` <= 300 chars, no URLs, zero PII).
- **Credits Registry (`data/credits.json`)**: `schema_version: 1`, `credits` keyed by `"feedback:<opaque_id>"` to `{ name, status }` (`name` <= 50 chars, no URLs, `status: "active" | "anonymized"`).
- **Reviewer Accept (`mool-accept-v1`)**: pure-JSON comment on `mool-feedback` with `v: 1`, `schema: "mool-accept-v1"`, `feedback_id`, `credit_name`, and either `action: "accept"` (`entry_id`, `base_revision_id`, `sense_id`, `patched_payload`) or `action: "accept_new_word"` (`headword`).
- **Attested Accept (`mool-accept-attested-v1`)**: relay-signed envelope wrapping `mool-accept-v1` with `v: 1`, `schema: "mool-accept-attested-v1"`, `issue_number`, `reviewer_handle`, `reviewer_device_id`, `attested_at` (ISO timestamp), `accept`, and `attestation_hmac` (64-char lowercase hex HMAC-SHA256, keyed with `RELAY_ATTEST_SECRET`, over the string `mool-accept-attested-v1:` followed by `canonicalJson` of the envelope without `attestation_hmac`).
- **Reject Audit (`mool-reject-v1`)**: relay-posted JSON comment on `mool-feedback` with `v: 1`, `schema: "mool-reject-v1"`, `issue_number`, `feedback_id`, `reviewer_handle`, `reviewer_device_id`, and `attested_at` (ISO timestamp); it is not signed.

## Unicode NFC & Canonical Hashing

- `normalizeNfc` / `normalizeNfcString` normalize all strings to Unicode NFC.
- `canonicalJson` normalizes to NFC and recursively sorts object keys with compact JSON output.
- `computePayloadSha256` computes lowercase hex SHA-256 of `canonicalJson(payload)`, stable across key-order permutations and NFD/NFC variants; revision validation verifies `content_sha256` matches `computePayloadSha256(payload)`.
