import {
  computePayloadSha256,
  type Draft,
  type Entry,
  type Expert,
  type ExpertsRegistry,
} from "@mool/schema";
import { validEntry, validPayload } from "../../../packages/schema/test/fixtures.js";
import type { GateInput } from "../src/gate.js";

export const basePayload = validPayload;
export const updatedPayload = {
  ...basePayload,
  senses: [{ ...basePayload.senses[0]!, usage_note: "Updated note." }],
};

const mkExpert = (
  handle: string,
  github_username: string,
  role: Expert["role"],
  status: Expert["status"] = "active",
): Expert => ({
  handle,
  display_name: handle,
  github_username,
  role,
  is_hindi_expert: true,
  bio: "",
  status,
  anonymize_attribution: false,
  contributor_terms_version: "v1",
  contributor_terms_accepted_at: "2026-12-01T00:00:00Z",
  created_at: "2026-12-01T00:00:00Z",
});

export const expertsFixture: ExpertsRegistry = {
  schema_version: 1,
  experts: [
    mkExpert("admin_user", "piyushkumarjiit", "admin"),
    mkExpert("rev_user", "rev-gh", "reviewer"),
    mkExpert("ed_user", "ed-gh", "expert_editor"),
    mkExpert("susp_user", "susp-gh", "reviewer", "suspended"),
  ],
};

export const baseEntry: Entry = {
  ...structuredClone(validEntry),
  published_revision: {
    ...structuredClone(validEntry.published_revision),
    author_handle: "ed_user",
    reviewer_handle: "rev_user",
    self_approval_basis: null,
    provenance: [
      { source_type: "human_original", source_ref: "pr:1", licence_spdx: "CC-BY-SA-4.0" },
    ],
  },
};

export const draftFixture: Draft = {
  schema_version: 1,
  entry_id: "01J00000000000000000000010",
  headword: "hospital",
  headword_norm: "hospital",
  tier: 1,
  freq_rank: 412,
  draft_revision: {
    ...structuredClone(baseEntry.published_revision),
    revision_id: "01J00000000000000000000011",
    author_type: "ai_seed",
    author_handle: null,
    author_model: "fake-model",
    reviewer_handle: null,
    review_status: "draft",
    reviewed_at: null,
    provenance: [
      { source_type: "ai_seed", source_ref: "model:fake", licence_spdx: "CC-BY-SA-4.0" },
    ],
    content_sha256: computePayloadSha256(basePayload),
  },
  draft_meta: {
    draft_confidence: "high",
    reviewer_flag: null,
    lint_warnings: [],
    needs_second_opinion: false,
  },
};

export const makeInput = (overrides: Partial<GateInput> = {}): GateInput => ({
  headEntries: { "data/entries/hospital.json": structuredClone(baseEntry) },
  baseEntries: { "data/entries/hospital.json": structuredClone(baseEntry) },
  baseDrafts: {},
  headDrafts: {},
  experts: structuredClone(expertsFixture),
  changedFiles: [],
  codeownersText: "/CODEOWNERS @piyushkumarjiit\n/data/experts.json @piyushkumarjiit\n",
  ...overrides,
});
