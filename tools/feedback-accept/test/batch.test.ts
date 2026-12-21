import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  computePayloadSha256,
  type Entry,
  type EntryPayload,
  type ExpertsRegistry,
  type MoolAcceptAttestedV1,
  type MoolAcceptV1,
} from "@mool/schema";
import { validEntry, validExperts, validPayload } from "../../../packages/schema/test/fixtures.js";
import { verifyReviewGate } from "../../verify-review-gate/src/gate.js";
import {
  computeAttestationHmac,
  isMeaningChange,
  processAccept,
  type IssueComment,
} from "../src/accept.js";
import { processBatch, type BatchIssueInput } from "../src/batch.js";

const SECRET = "test-hmac-key-not-a-secret";
const NOW_MS = Date.parse("2026-12-18T12:00:00Z");
const BASE_EX = validExperts.experts[0]!;
const experts: ExpertsRegistry = {
  schema_version: 1,
  experts: [
    { ...BASE_EX, handle: "sunita", github_username: null },
    { ...BASE_EX, handle: "arjun", github_username: null },
  ],
};

function makeEntry(idx: number): Entry {
  const norm = `word-${idx}`;
  const payload: EntryPayload = {
    ...JSON.parse(JSON.stringify(validPayload)),
    headword: norm,
  };
  return {
    ...validEntry,
    entry_id: `01J00000000000000000000${String(idx).padStart(3, "0")}`,
    headword: norm,
    headword_norm: norm,
    revision_history: [],
    published_revision: {
      ...validEntry.published_revision,
      revision_id: `01J00000000000000000001${String(idx).padStart(3, "0")}`,
      revision_number: 1,
      parent_revision_id: null,
      content_sha256: computePayloadSha256(payload),
      author_type: "ai_seed",
      author_handle: null,
      author_model: "gemini-4-hydrogen@draft-v3",
      reviewer_handle: null,
      self_approval_basis: null,
      review_status: "ai_draft",
      reviewed_at: null,
      payload,
      provenance: [
        { source_type: "ai_seed", source_ref: "gemini@v3", licence_spdx: "CC-BY-SA-4.0" },
      ],
    },
  };
}

const patch = (base: Entry, fn: (p: EntryPayload) => void): EntryPayload => {
  const c = JSON.parse(JSON.stringify(base.published_revision.payload)) as EntryPayload;
  fn(c);
  return c;
};

function sign(
  issueNumber: number,
  accept: MoolAcceptV1,
  over: Partial<Omit<MoolAcceptAttestedV1, "attestation_hmac">> = {},
): IssueComment {
  const u: Omit<MoolAcceptAttestedV1, "attestation_hmac"> = {
    v: 1,
    schema: "mool-accept-attested-v1",
    issue_number: issueNumber,
    reviewer_handle: "sunita",
    reviewer_device_id: "dev_01",
    attested_at: new Date(NOW_MS - 60_000).toISOString(),
    accept,
    ...over,
  };
  return {
    user: { login: "mool-bot[bot]" },
    body: JSON.stringify({ ...u, attestation_hmac: computeAttestationHmac(u, SECRET) }),
  };
}

function makeEditItem(
  issueNumber: number,
  base: Entry,
  fn: (p: EntryPayload) => void,
  over: Partial<Omit<MoolAcceptAttestedV1, "attestation_hmac">> = {},
  creditName: string | null = null,
): BatchIssueInput {
  return {
    issueNumber,
    actor: "mool-bot[bot]",
    entry: base,
    comments: [
      sign(
        issueNumber,
        {
          v: 1,
          schema: "mool-accept-v1",
          action: "accept",
          feedback_id: `feedback:fb_${issueNumber}`,
          entry_id: base.entry_id,
          base_revision_id: base.published_revision.revision_id,
          sense_id: "s1",
          patched_payload: patch(base, fn),
          credit_name: creditName,
        },
        over,
      ),
    ],
  };
}

function makeNewWordItem(
  issueNumber: number,
  headword: string,
  over: Partial<Omit<MoolAcceptAttestedV1, "attestation_hmac">> = {},
): BatchIssueInput {
  return {
    issueNumber,
    actor: "mool-bot[bot]",
    comments: [
      sign(
        issueNumber,
        {
          v: 1,
          schema: "mool-accept-v1",
          action: "accept_new_word",
          feedback_id: `feedback:nw_${issueNumber}`,
          headword,
          credit_name: null,
        },
        over,
      ),
    ],
  };
}

describe("tools/feedback-accept batch engine", () => {
  it("supports daily_all default policy with mixed entries, credits, requested-words.txt, and passes verifyReviewGate", () => {
    const e1 = makeEntry(1);
    const e2 = makeEntry(2);
    const res = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      requestedWordsText: "bicycle\n",
      items: [
        makeEditItem(
          10,
          e1,
          (p) => {
            p.senses[0]!.usage_note = "Note 1.";
          },
          {},
          "Asha",
        ),
        makeEditItem(
          11,
          e2,
          (p) => {
            p.senses[0]!.usage_note = "Note 2.";
          },
          { reviewer_handle: "arjun" },
          "Ravi",
        ),
        makeNewWordItem(12, "umbrella"),
      ],
    });
    expect(res.policy).toBe("daily_all");
    expect(res.rejected).toEqual([]);
    expect(res.prs).toHaveLength(1);
    const pr = res.prs[0]!;
    expect(pr.issueNumbers).toEqual([10, 11, 12]);
    expect(pr.autoMerge).toBe(true);
    expect(pr.labels).toEqual([]);
    expect(pr.changedFiles).toEqual([
      "data/entries/word-1.json",
      "data/entries/word-2.json",
      "data/credits.json",
      "tools/seed/requested-words.txt",
    ]);
    expect(pr.requestedWordsText).toBe("bicycle\numbrella\n");
    expect(pr.prBody).toContain("<!-- mool-batch-issues: 10,11,12 -->");
    expect(Object.keys(pr.credits?.credits ?? {})).toEqual(["feedback:fb_10", "feedback:fb_11"]);

    const gate = verifyReviewGate({
      baseEntries: { "data/entries/word-1.json": e1, "data/entries/word-2.json": e2 },
      headEntries: {
        "data/entries/word-1.json": pr.entries[0]!.entry,
        "data/entries/word-2.json": pr.entries[1]!.entry,
      },
      baseDrafts: {},
      headDrafts: {},
      experts,
      baseCredits: { schema_version: 1, credits: {} },
      headCredits: pr.credits,
      changedFiles: pr.changedFiles,
      prAuthorLogin: "mool-bot[bot]",
      botLogin: "mool-bot[bot]",
    });
    expect(gate).toEqual({ ok: true, violations: [] });
  });

  it("partitions correctly for daily_per_reviewer, per_reviewer_session, and immediate, and chunks by maxEntriesPerPr", () => {
    const e1 = makeEntry(1);
    const e2 = makeEntry(2);
    const e3 = makeEntry(3);
    const items = [
      makeEditItem(
        1,
        e1,
        (p) => {
          p.senses[0]!.usage_note = "1";
        },
        {
          reviewer_handle: "sunita",
          attested_at: "2026-12-18T08:00:00Z",
        },
      ),
      makeEditItem(
        2,
        e2,
        (p) => {
          p.senses[0]!.usage_note = "2";
        },
        {
          reviewer_handle: "sunita",
          attested_at: "2026-12-18T10:00:00Z",
        },
      ),
      makeEditItem(
        3,
        e3,
        (p) => {
          p.senses[0]!.usage_note = "3";
        },
        {
          reviewer_handle: "arjun",
          attested_at: "2026-12-18T08:05:00Z",
        },
      ),
    ];

    const byReviewer = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      policy: "daily_per_reviewer",
      items,
    });
    expect(byReviewer.prs.map((p) => p.issueNumbers)).toEqual([[1, 2], [3]]);

    const bySession = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      policy: "per_reviewer_session",
      sessionGapMs: 30 * 60_000,
      items,
    });
    expect(bySession.prs.map((p) => p.issueNumbers)).toEqual([[1], [3], [2]]);

    const immediate = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      policy: "immediate",
      items,
    });
    expect(immediate.prs.map((p) => p.issueNumbers)).toEqual([[1], [3], [2]]);

    const chunked = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      policy: "daily_all",
      maxEntriesPerPr: 2,
      items,
    });
    expect(chunked.prs.map((p) => p.issueNumbers)).toEqual([[1, 3], [2]]);
  });

  it("isolates same-entry collisions and bad entries without aborting valid items", () => {
    const e1 = makeEntry(1);
    const e2 = makeEntry(2);
    const badHmac = makeEditItem(20, e2, (p) => {
      p.senses[0]!.usage_note = "Bad";
    });
    badHmac.comments[0]!.body = badHmac.comments[0]!.body!.replace(
      /"attestation_hmac":"[0-9a-f]+"/,
      `"attestation_hmac":"${"0".repeat(64)}"`,
    );

    const res = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      items: [
        makeEditItem(
          10,
          e1,
          (p) => {
            p.senses[0]!.usage_note = "First";
          },
          {
            attested_at: new Date(NOW_MS - 120_000).toISOString(),
          },
        ),
        makeEditItem(
          11,
          e1,
          (p) => {
            p.senses[0]!.usage_note = "Second";
          },
          {
            attested_at: new Date(NOW_MS - 60_000).toISOString(),
          },
        ),
        badHmac,
        makeEditItem(30, e2, (p) => {
          p.senses[0]!.usage_note = "Good e2";
        }),
      ],
    });

    expect(res.prs).toHaveLength(1);
    expect(res.prs[0]!.issueNumbers).toEqual([10, 30]);
    expect(res.rejected.map((r) => [r.issueNumber, r.reason])).toEqual([
      [20, "hmac"],
      [11, "conflict"],
    ]);
  });

  it("holds the entire combined batch PR with needs-second-expert when any entry changes meaning", () => {
    const e1 = makeEntry(1);
    const e2 = makeEntry(2);
    expect(
      isMeaningChange(
        e1.published_revision.payload,
        patch(e1, (p) => {
          p.senses[0]!.usage_note = "typo";
        }),
      ),
    ).toBe(false);
    expect(
      isMeaningChange(
        e1.published_revision.payload,
        patch(e1, (p) => {
          p.senses[0]!.english_gloss = "new gloss";
        }),
      ),
    ).toBe(true);
    expect(
      isMeaningChange(
        e1.published_revision.payload,
        patch(e1, (p) => {
          p.senses[0]!.formal_hindi.devanagari = "अस्पताल";
        }),
      ),
    ).toBe(true);

    const items = [
      makeEditItem(1, e1, (p) => {
        p.senses[0]!.usage_note = "Minor note";
      }),
      makeEditItem(2, e2, (p) => {
        p.senses[0]!.english_gloss = "Changed meaning";
      }),
    ];

    const combined = processBatch({ attestSecret: SECRET, experts, nowMs: NOW_MS, items });
    expect(combined.prs).toHaveLength(1);
    expect(combined.prs[0]!.issueNumbers).toEqual([1, 2]);
    expect(combined.prs[0]!.needsSecondExpert).toBe(true);
    expect(combined.prs[0]!.autoMerge).toBe(false);
    expect(combined.prs[0]!.labels).toEqual(["needs-second-expert"]);
  });

  it("fails closed when actor is missing or unauthorized without aborting valid items", () => {
    const e1 = makeEntry(1);
    const e2 = makeEntry(2);
    const e3 = makeEntry(3);
    const missingActor = makeEditItem(1, e1, (p) => {
      p.senses[0]!.usage_note = "No actor";
    });
    delete missingActor.actor;
    const blankActor = makeEditItem(2, e2, (p) => {
      p.senses[0]!.usage_note = "Blank actor";
    });
    blankActor.actor = "   ";
    const validItem = makeEditItem(3, e3, (p) => {
      p.senses[0]!.usage_note = "Valid";
    });

    const res = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      items: [missingActor, blankActor, validItem],
    });
    expect(res.prs).toHaveLength(1);
    expect(res.prs[0]!.issueNumbers).toEqual([3]);
    expect(res.rejected.map((r) => [r.issueNumber, r.reason])).toEqual([
      [1, "actor"],
      [2, "actor"],
    ]);

    const itemWithoutActor = makeEditItem(4, e1, (p) => {
      p.senses[0]!.usage_note = "Uses batch actor";
    });
    delete itemWithoutActor.actor;
    const humanOverride = makeEditItem(5, e2, (p) => {
      p.senses[0]!.usage_note = "Human override";
    });
    humanOverride.actor = "human";

    const withBatchActor = processBatch({
      actor: "mool-bot[bot]",
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      items: [itemWithoutActor, humanOverride],
    });
    expect(withBatchActor.prs).toHaveLength(1);
    expect(withBatchActor.prs[0]!.issueNumbers).toEqual([4]);
    expect(withBatchActor.rejected.map((r) => [r.issueNumber, r.reason])).toEqual([[5, "actor"]]);
  });

  it("enforces configurable maxAgeMs in both processAccept and processBatch", () => {
    const e1 = makeEntry(1);
    const twoHoursAgo = new Date(NOW_MS - 2 * 60 * 60_000).toISOString();
    const item = makeEditItem(
      1,
      e1,
      (p) => {
        p.senses[0]!.usage_note = "Old";
      },
      {
        attested_at: twoHoursAgo,
      },
    );

    const singleDefault = processAccept({
      actor: "mool-bot[bot]",
      issueNumber: 1,
      comments: item.comments,
      attestSecret: SECRET,
      experts,
      entry: e1,
      nowMs: NOW_MS,
    });
    expect(singleDefault.ok).toBe(false);

    const singleExtended = processAccept({
      actor: "mool-bot[bot]",
      issueNumber: 1,
      comments: item.comments,
      attestSecret: SECRET,
      experts,
      entry: e1,
      nowMs: NOW_MS,
      maxAgeMs: 24 * 60 * 60_000,
    });
    expect(singleExtended.ok).toBe(true);

    const batchShort = processBatch({
      attestSecret: SECRET,
      experts,
      nowMs: NOW_MS,
      maxAgeMs: 60 * 60_000,
      items: [item],
    });
    expect(batchShort.prs).toEqual([]);
    expect(batchShort.rejected[0]?.reason).toBe("expired");
  });

  it("runs --batch CLI mode end-to-end", () => {
    const dir = mkdtempSync(join(tmpdir(), "mool-fb-batch-cli-"));
    try {
      const entriesDir = join(dir, "entries");
      mkdirSync(entriesDir);
      const e1 = makeEntry(1);
      writeFileSync(join(entriesDir, "word-1.json"), JSON.stringify(e1));
      const inPath = join(dir, "in.json");
      const outPath = join(dir, "out.json");
      const item = makeEditItem(5, e1, (p) => {
        p.senses[0]!.usage_note = "CLI note";
      });
      delete item.entry;
      writeFileSync(
        inPath,
        JSON.stringify({
          experts,
          nowMs: NOW_MS,
          items: [item, makeNewWordItem(6, "lantern")],
        }),
      );
      const binPath = resolve("tools/feedback-accept/bin/feedback-accept.mjs");
      execFileSync(
        process.execPath,
        [binPath, "--batch", "--input", inPath, "--entries-dir", entriesDir, "--out", outPath],
        {
          env: { ...process.env, RELAY_ATTEST_SECRET: SECRET },
          stdio: "pipe",
        },
      );
      const parsed = JSON.parse(readFileSync(outPath, "utf8")) as {
        ok: boolean;
        prs: Array<{ issueNumbers: number[]; prBody: string }>;
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.prs).toHaveLength(1);
      expect(parsed.prs[0]!.issueNumbers).toEqual([5, 6]);
      expect(parsed.prs[0]!.prBody).toContain("<!-- mool-batch-issues: 5,6 -->");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
