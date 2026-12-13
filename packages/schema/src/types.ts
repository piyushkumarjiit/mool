export const POS_VALUES = [
  "noun",
  "verb",
  "adjective",
  "adverb",
  "pronoun",
  "preposition",
  "conjunction",
  "interjection",
  "phrase",
] as const;
export type PartOfSpeech = (typeof POS_VALUES)[number];
export const GENDER_VALUES = ["m", "f", "mf"] as const;
export type Gender = (typeof GENDER_VALUES)[number];
export const ALSO_HEARD_KINDS = ["everyday", "english_loan"] as const;
export type AlsoHeardKind = (typeof ALSO_HEARD_KINDS)[number];
export const AUTHOR_TYPES = ["ai_seed", "human", "revert"] as const;
export type AuthorType = (typeof AUTHOR_TYPES)[number];
export const SELF_APPROVAL_BASES = ["ai_seed_edit", "reader_feedback"] as const;
export type SelfApprovalBasis = (typeof SELF_APPROVAL_BASES)[number];
export const REVIEW_STATUSES = [
  "draft",
  "ai_draft",
  "submitted",
  "approved",
  "superseded",
  "changes_requested",
  "rejected",
  "withdrawn",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const SOURCE_TYPES = [
  "wiktionary_kaikki",
  "human_original",
  "ai_seed",
  "reader_feedback",
  "cstt",
  "iitb_hindi_wordnet",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const DRAFT_CONFIDENCE_VALUES = ["high", "medium", "low"] as const;
export type DraftConfidence = (typeof DRAFT_CONFIDENCE_VALUES)[number];
export const EXPERT_ROLES = ["expert_editor", "reviewer", "admin"] as const;
export type ExpertRole = (typeof EXPERT_ROLES)[number];
export const EXPERT_STATUSES = ["active", "suspended", "anonymized"] as const;
export type ExpertStatus = (typeof EXPERT_STATUSES)[number];
export const CREDIT_STATUSES = ["active", "anonymized"] as const;
export type CreditStatus = (typeof CREDIT_STATUSES)[number];

export interface FormalHindi {
  devanagari: string;
  transliteration_simple: string;
  gender: Gender | null;
}
export interface AlsoHeard {
  devanagari: string;
  roman: string;
  kind: AlsoHeardKind;
  note: string;
}
export interface ExampleSentence {
  hindi_devanagari: string;
  hindi_transliteration_simple: string;
  english: string;
}
export interface Sense {
  sense_id: string;
  sense_order: number;
  pos: PartOfSpeech;
  english_gloss: string;
  formal_hindi: FormalHindi;
  alt_formal_hindi: FormalHindi[];
  also_heard: AlsoHeard[];
  example: ExampleSentence;
  usage_note: string;
}
export interface EntryPayload {
  schema_version: 1;
  headword: string;
  senses: Sense[];
}
export interface ProvenanceItem {
  source_type: SourceType;
  source_ref: string;
  dump_date?: string | null;
  licence_spdx: string;
}
export interface Revision {
  revision_id: string;
  revision_number: number;
  parent_revision_id: string | null;
  content_sha256: string;
  licence_spdx: string;
  author_type: AuthorType;
  author_handle: string | null;
  author_model: string | null;
  reviewer_handle: string | null;
  self_approval_basis: SelfApprovalBasis | null;
  review_status: ReviewStatus;
  change_summary: string;
  review_notes: string | null;
  created_at: string;
  reviewed_at: string | null;
  provenance: ProvenanceItem[];
  payload: EntryPayload;
}
export interface Entry {
  schema_version: 1;
  entry_id: string;
  headword: string;
  headword_norm: string;
  tier: 1 | 2;
  freq_rank: number | null;
  is_archived: boolean;
  published_revision: Revision;
  revision_history: Revision[];
}
export interface DraftMeta {
  draft_confidence: DraftConfidence;
  reviewer_flag: string | null;
  lint_warnings: string[];
  needs_second_opinion: boolean;
}
export interface DraftRevision extends Revision {
  author_type: "ai_seed";
  author_handle: null;
  author_model: string;
  reviewer_handle: null;
  review_status: "draft";
}
export interface Draft {
  schema_version: 1;
  entry_id: string;
  headword: string;
  headword_norm: string;
  tier: 1 | 2;
  freq_rank: number | null;
  is_archived?: boolean;
  draft_revision: DraftRevision;
  draft_meta: DraftMeta;
}
export interface Expert {
  handle: string;
  display_name: string;
  github_username: string | null;
  role: ExpertRole;
  is_hindi_expert: boolean;
  bio: string;
  status: ExpertStatus;
  anonymize_attribution: boolean;
  contributor_terms_version: string;
  contributor_terms_accepted_at: string;
  created_at: string;
}
export interface ExpertsRegistry {
  schema_version: 1;
  experts: Expert[];
}
export interface CreditEntry {
  name: string;
  status: CreditStatus;
}
export interface CreditsRegistry {
  schema_version: 1;
  credits: Record<string, CreditEntry>;
}
export interface MoolAcceptEntryEdit {
  v: 1;
  schema: "mool-accept-v1";
  action: "accept";
  feedback_id: string;
  entry_id: string;
  base_revision_id: string;
  sense_id: string;
  patched_payload: EntryPayload;
  credit_name: string | null;
}
export interface MoolAcceptNewWord {
  v: 1;
  schema: "mool-accept-v1";
  action: "accept_new_word";
  feedback_id: string;
  headword: string;
  credit_name: string | null;
}
export type MoolAcceptV1 = MoolAcceptEntryEdit | MoolAcceptNewWord;
export interface MoolAcceptAttestedV1 {
  v: 1;
  schema: "mool-accept-attested-v1";
  issue_number: number;
  reviewer_handle: string;
  reviewer_device_id: string;
  attested_at: string;
  accept: MoolAcceptV1;
  attestation_hmac: string;
}
