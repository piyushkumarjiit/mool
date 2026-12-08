import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  computePayloadSha256,
  validateCreditsRegistry,
  validateEntry,
  validateEntryPayload,
  validateExpertsRegistry,
  validateMoolAcceptV1,
} from "../src/index.js";
import {
  validCredits,
  validEntry,
  validExperts,
  validNonNounPayload,
  validPayload,
} from "./fixtures.js";

function reverseKeys(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(reverseKeys);
  if (val !== null && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val).reverse()) {
      out[k] = reverseKeys((val as Record<string, unknown>)[k]);
    }
    return out;
  }
  return val;
}

describe("packages/schema valid fixtures", () => {
  it("validates Entry with alt_formal_hindi, also_heard, and mixed provenance", () => {
    expect(validateEntry(validEntry).ok).toBe(true);
  });

  it("validates non-noun EntryPayload with null gender", () => {
    expect(validateEntryPayload(validNonNounPayload).ok).toBe(true);
  });

  it("validates Entry with superseded revision_history", () => {
    const withHistory = structuredClone(validEntry);
    withHistory.revision_history = [
      {
        ...structuredClone(validEntry.published_revision),
        revision_id: "01J00000000000000000000000",
        review_status: "superseded",
      },
    ];
    expect(validateEntry(withHistory).ok).toBe(true);
  });

  it("validates non-empty ExpertsRegistry and CreditsRegistry fixtures", () => {
    expect(validateExpertsRegistry(validExperts).ok).toBe(true);
    expect(validateCreditsRegistry(validCredits).ok).toBe(true);
  });
});

describe("packages/schema invalid fixtures", () => {
  it("rejects Entry with null reviewer_handle or invalid revision_history status", () => {
    const noReviewer = structuredClone(validEntry);
    noReviewer.published_revision.reviewer_handle = null;
    const noRevRes = validateEntry(noReviewer);
    expect(noRevRes.ok).toBe(false);
    if (!noRevRes.ok) {
      expect(noRevRes.errors).toContain("published_revision.reviewer_handle: must be non-null");
    }

    const badHistory = structuredClone(validEntry);
    badHistory.revision_history = [
      {
        ...structuredClone(validEntry.published_revision),
        review_status: "rejected",
      },
    ];
    const histRes = validateEntry(badHistory);
    expect(histRes.ok).toBe(false);
    if (!histRes.ok) {
      expect(histRes.errors).toContain(
        "revision_history[0].review_status: must be superseded or approved",
      );
    }
  });

  it("rejects Entry with invalid tier or non-positive freq_rank", () => {
    const badHeader = {
      ...structuredClone(validEntry),
      tier: 3,
      freq_rank: 0,
    };
    const res = validateEntry(badHeader);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors).toContain("tier: expected 1 or 2");
      expect(res.errors).toContain("freq_rank: expected positive int or null");
    }
  });

  it("rejects EntryPayload with empty senses or invalid also_heard kind", () => {
    const emptySenses = { ...structuredClone(validPayload), senses: [] };
    const emptyRes = validateEntryPayload(emptySenses);
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) {
      expect(emptyRes.errors).toContain("payload.senses: expected non-empty array");
    }

    const badKind = structuredClone(validPayload);
    (badKind.senses[0]!.also_heard[0] as unknown as Record<string, unknown>)["kind"] = "slang";
    const kindRes = validateEntryPayload(badKind);
    expect(kindRes.ok).toBe(false);
    if (!kindRes.ok) {
      expect(kindRes.errors).toContain("payload.senses[0].also_heard[0].kind: invalid");
    }
  });

  it("rejects mool-accept-v1 with wrong version/schema or missing action fields", () => {
    const badHeader = validateMoolAcceptV1({
      v: 2,
      schema: "mool-accept-v2",
      action: "accept_new_word",
      feedback_id: "feedback:fb_1",
      headword: "sky",
      credit_name: null,
    });
    expect(badHeader.ok).toBe(false);
    if (!badHeader.ok) {
      expect(badHeader.errors).toContain("v: expected 1");
      expect(badHeader.errors).toContain("schema: expected mool-accept-v1");
    }

    const missingPayload = validateMoolAcceptV1({
      v: 1,
      schema: "mool-accept-v1",
      action: "accept",
      feedback_id: "feedback:fb_1",
      entry_id: "en_1",
      base_revision_id: "rev_1",
      sense_id: "s1",
      credit_name: null,
    });
    expect(missingPayload.ok).toBe(false);
    if (!missingPayload.ok) {
      expect(missingPayload.errors).toContain("patched_payload: expected object");
    }
  });
});

describe("canonical SHA-256 stability across nested key order", () => {
  it("produces identical canonical JSON and SHA-256 when reversing all nested object keys", () => {
    const reordered = reverseKeys(validPayload) as typeof validPayload;
    expect(canonicalJson(reordered)).toBe(canonicalJson(validPayload));
    expect(computePayloadSha256(reordered)).toBe(computePayloadSha256(validPayload));
  });
});
