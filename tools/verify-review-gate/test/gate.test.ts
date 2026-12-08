import { computePayloadSha256, type Entry } from "@mool/schema";
import { describe, expect, it } from "vitest";
import { verifyReviewGate, type GateInput } from "../src/gate.js";
import {
  baseEntry,
  basePayload,
  draftFixture,
  expertsFixture,
  makeInput,
  updatedPayload,
} from "./fixtures.js";

const K = "data/entries/hospital.json";
const DK = "data/drafts/hospital.json";
const check = (o: Partial<GateInput>) => verifyReviewGate(makeInput(o));
const firstRule = (o: Partial<GateInput>) => check(o).violations[0]?.rule;
const hasRule = (o: Partial<GateInput>, r: string) => check(o).violations.some((v) => v.rule === r);

function v2Entry(): Entry {
  const e = structuredClone(baseEntry);
  e.revision_history = [
    { ...structuredClone(baseEntry.published_revision), review_status: "superseded" },
  ];
  Object.assign(e.published_revision, {
    revision_id: "01J00000000000000000000003",
    revision_number: 2,
    parent_revision_id: baseEntry.published_revision.revision_id,
    content_sha256: computePayloadSha256(updatedPayload),
    payload: updatedPayload,
  });
  return e;
}

describe("verifyReviewGate", () => {
  it("passes on valid human edit with independent active reviewer (F1, F2, F6, F8)", () => {
    expect(check({ headEntries: { [K]: v2Entry() } }).ok).toBe(true);
  });

  it("rejects draft_meta, non-reviewer role, and deleted entries (F1)", () => {
    expect(
      firstRule({ headEntries: { [K]: { ...structuredClone(baseEntry), draft_meta: {} } } }),
    ).toBe("F1");
    const edRev = structuredClone(baseEntry);
    edRev.published_revision.reviewer_handle = "ed_user";
    expect(firstRule({ headEntries: { [K]: edRev } })).toBe("F1");
    expect(firstRule({ headEntries: {} })).toBe("F1");
  });

  it("enforces immutable revision_history and superseded archiving (F1)", () => {
    const v2NoHist = v2Entry();
    v2NoHist.revision_history = [];
    expect(hasRule({ headEntries: { [K]: v2NoHist } }, "F1")).toBe(true);

    const v2Mut = v2Entry();
    v2Mut.revision_history[0]!.change_summary = "tampered";
    expect(firstRule({ baseEntries: { [K]: v2Entry() }, headEntries: { [K]: v2Mut } })).toBe("F1");
  });

  it("rejects self-approval on human edit and matching PR author login (F2)", () => {
    const selfApproved = structuredClone(baseEntry);
    selfApproved.published_revision.author_handle = "rev_user";
    expect(firstRule({ baseEntries: {}, headEntries: { [K]: selfApproved } })).toBe("F2");
    expect(firstRule({ baseEntries: {}, prAuthorLogin: "rev-gh" })).toBe("F2");
  });

  it("allows ai_seed_edit only when matching ai_seed draft is removed in same PR (F2)", () => {
    const entry = structuredClone(baseEntry);
    Object.assign(entry.published_revision, {
      author_handle: "rev_user",
      self_approval_basis: "ai_seed_edit",
      parent_revision_id: draftFixture.draft_revision.revision_id,
    });
    const baseDrafts = { [DK]: structuredClone(draftFixture) };
    expect(
      check({ baseEntries: {}, headEntries: { [K]: entry }, baseDrafts, headDrafts: {} }).ok,
    ).toBe(true);
    expect(
      firstRule({
        baseEntries: {},
        headEntries: { [K]: entry },
        baseDrafts,
        headDrafts: baseDrafts,
      }),
    ).toBe("F2");
  });

  it("allows revert matching historical content_sha256 and rejects non-matching revert (F2)", () => {
    const v2 = v2Entry();
    const v3 = structuredClone(v2);
    v3.revision_history.push({
      ...structuredClone(v2.published_revision),
      review_status: "superseded",
    });
    Object.assign(v3.published_revision, {
      revision_id: "01J00000000000000000000004",
      revision_number: 3,
      parent_revision_id: v2.published_revision.revision_id,
      content_sha256: computePayloadSha256(basePayload),
      author_type: "revert",
      author_handle: "rev_user",
      payload: basePayload,
    });
    expect(check({ baseEntries: { [K]: v2 }, headEntries: { [K]: v3 } }).ok).toBe(true);
    const bad = structuredClone(v3);
    bad.published_revision.payload = { ...basePayload, headword: "clinic" };
    bad.published_revision.content_sha256 = computePayloadSha256(bad.published_revision.payload);
    expect(firstRule({ baseEntries: { [K]: v2 }, headEntries: { [K]: bad } })).toBe("F2");
  });

  it("rejects stale parent_revision_id (F6) and missing contributor_terms v1 (F8)", () => {
    const stale = v2Entry();
    stale.published_revision.parent_revision_id = "01J00000000000000000000999";
    expect(hasRule({ headEntries: { [K]: stale } }, "F6")).toBe(true);

    const badExperts = structuredClone(expertsFixture);
    badExperts.experts[2]!.contributor_terms_version = "v0";
    expect(hasRule({ baseEntries: {}, experts: badExperts }, "F8")).toBe(true);
  });

  it("enforces admin CODEOWNERS approval on registry changes and blocks suspended experts (F7)", () => {
    expect(
      check({ changedFiles: ["data/experts.json"], prApproverLogins: ["piyushkumarjiit"] }).ok,
    ).toBe(true);
    expect(firstRule({ changedFiles: ["CODEOWNERS"], prApproverLogins: ["rev-gh"] })).toBe("F7");
    const susp = structuredClone(baseEntry);
    susp.published_revision.reviewer_handle = "susp_user";
    expect(firstRule({ headEntries: { [K]: susp } })).toBe("F7");
  });
});
