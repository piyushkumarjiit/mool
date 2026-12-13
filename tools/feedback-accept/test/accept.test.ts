import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  computePayloadSha256,
  type Entry,
  type EntryPayload,
  type ExpertsRegistry,
  type MoolAcceptAttestedV1,
  type MoolAcceptEntryEdit,
  type MoolAcceptV1,
} from "@mool/schema";
import { validEntry, validExperts, validPayload } from "../../../packages/schema/test/fixtures.js";
import { verifyReviewGate } from "../../verify-review-gate/src/gate.js";
import {
  computeAttestationHmac,
  processAccept,
  type AcceptInput,
  type IssueComment,
} from "../src/accept.js";

const SECRET = "test-hmac-key-not-a-secret";
const NOW_MS = Date.now();
const BASE_EX = validExperts.experts[0]!;
const DAY = new Date(NOW_MS).toISOString().slice(0, 10);
const experts: ExpertsRegistry = {
  schema_version: 1,
  experts: [
    { ...BASE_EX, handle: "sunita", github_username: null },
    { ...BASE_EX, handle: "editor1", github_username: null, role: "expert_editor" },
    { ...BASE_EX, handle: "suspended1", github_username: null, status: "suspended" },
  ],
};

function makeAiDraft(): Entry {
  return {
    ...validEntry,
    revision_history: [],
    published_revision: {
      ...validEntry.published_revision,
      revision_id: "01J00000000000000000000010",
      revision_number: 1,
      parent_revision_id: null,
      content_sha256: computePayloadSha256(validPayload),
      author_type: "ai_seed",
      author_handle: null,
      author_model: "gemini-4-hydrogen@draft-v3",
      reviewer_handle: null,
      self_approval_basis: null,
      review_status: "ai_draft",
      reviewed_at: null,
      payload: validPayload,
      provenance: [
        { source_type: "ai_seed", source_ref: "gemini@v3", licence_spdx: "CC-BY-SA-4.0" },
        {
          source_type: "cstt",
          source_ref: "cstt:hospital#s1",
          dump_date: DAY,
          licence_spdx: "LicenseRef-CSTT-Permission",
        },
        {
          source_type: "iitb_hindi_wordnet",
          source_ref: "hwn:hospital#s1",
          dump_date: DAY,
          licence_spdx: "LicenseRef-IITB-HWN-Permission",
        },
      ],
    },
  };
}

const patch = (fn: (p: EntryPayload) => void): EntryPayload => {
  const c = JSON.parse(JSON.stringify(validPayload)) as EntryPayload;
  fn(c);
  return c;
};
const sign = (
  accept: MoolAcceptV1,
  over: Partial<Omit<MoolAcceptAttestedV1, "attestation_hmac">> = {},
): IssueComment => {
  const u: Omit<MoolAcceptAttestedV1, "attestation_hmac"> = {
    v: 1,
    schema: "mool-accept-attested-v1",
    issue_number: 42,
    reviewer_handle: "sunita",
    reviewer_device_id: "dev_secret_device_01",
    attested_at: new Date(NOW_MS - 60_000).toISOString(),
    accept,
    ...over,
  };
  return {
    user: { login: "mool-bot[bot]" },
    body: JSON.stringify({ ...u, attestation_hmac: computeAttestationHmac(u, SECRET) }),
  };
};
const baseIn = (comments: IssueComment[], entry = makeAiDraft()): AcceptInput => ({
  actor: "mool-bot[bot]",
  issueNumber: 42,
  comments,
  attestSecret: SECRET,
  experts,
  entry,
  credits: { schema_version: 1, credits: {} },
  nowMs: NOW_MS,
});
const edit = (
  base: Entry,
  p: EntryPayload,
  credit_name: string | null = "Ravi K.",
): MoolAcceptEntryEdit => ({
  v: 1,
  schema: "mool-accept-v1",
  action: "accept",
  feedback_id: "feedback:01JFB001",
  entry_id: base.entry_id,
  base_revision_id: base.published_revision.revision_id,
  sense_id: "s1",
  patched_payload: p,
  credit_name,
});
const runEdit = (base: Entry, fn: (p: EntryPayload) => void, credit: string | null = "Ravi K.") =>
  processAccept(baseIn([sign(edit(base, patch(fn), credit))], base));

describe("tools/feedback-accept", () => {
  it("promotes ai_draft rev 1 to approved rev 2, preserves cstt/hwn provenance, keeps privacy, and passes verifyReviewGate", () => {
    const base = makeAiDraft();
    const res = runEdit(base, (p) => {
      p.senses[0]!.usage_note = "Updated.";
    });
    expect(res.ok).toBe(true);
    if (!res.ok || res.action !== "accept") return;
    const rev = res.entry.published_revision;
    expect([
      rev.revision_number,
      rev.review_status,
      rev.author_type,
      rev.author_handle,
      rev.reviewer_handle,
      rev.self_approval_basis,
    ]).toEqual([2, "approved", "human", null, "sunita", "reader_feedback"]);
    expect(res.entry.revision_history[0]?.review_status).toBe("superseded");
    expect(rev.provenance.map((p) => p.source_type)).toEqual([
      "reader_feedback",
      "cstt",
      "iitb_hindi_wordnet",
    ]);
    expect(JSON.stringify(res.entry)).not.toMatch(/dev_secret_device_01|Ravi K\./);
    expect(res.prBody).not.toContain("dev_secret_device_01");
    expect(res.credits?.credits["feedback:01JFB001"]).toEqual({
      name: "Ravi K.",
      status: "active",
    });
    const gate = verifyReviewGate({
      baseEntries: { "data/entries/hospital.json": base },
      headEntries: { "data/entries/hospital.json": res.entry },
      baseDrafts: {},
      headDrafts: {},
      experts,
      baseCredits: { schema_version: 1, credits: {} },
      headCredits: res.credits,
      changedFiles: res.changedFiles,
      prAuthorLogin: "mool-bot[bot]",
      botLogin: "mool-bot[bot]",
    });
    expect(gate).toEqual({ ok: true, violations: [] });
  });

  it("accepts an entry-edit attestation in the relay's markdown-inert comment encoding", () => {
    // Wire contract of relay/src/feedback.ts `inertJson`: JSON.stringify, then every
    // markdown-active char @#![]<>`*_|~&. becomes \uXXXX and / becomes \/, applied
    // to the whole body (so the structural [ ] of arrays are escaped too).
    const base = makeAiDraft();
    const c = sign(
      edit(
        base,
        patch((p) => {
          p.senses[0]!.usage_note = "Updated. See a/b.";
        }),
      ),
    );
    const relayBody = c.body!.replace(/[@#![\]<>`*_|~&./]/g, (ch) =>
      ch === "/" ? "\\/" : `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    expect(relayBody).toContain('"senses":\\u005b{');
    const res = processAccept(baseIn([{ ...c, body: relayBody }], base));
    expect(res.ok).toBe(true);
    if (!res.ok || res.action !== "accept") return;
    expect(res.entry.published_revision.payload.senses[0]!.usage_note).toBe("Updated. See a/b.");
    expect(res.entry.published_revision.review_status).toBe("approved");
  });

  it("drops cstt/iitb_hindi_wordnet provenance when formal_hindi.devanagari changes", () => {
    const base = makeAiDraft();
    const res = runEdit(
      base,
      (p) => {
        p.senses[0]!.formal_hindi.devanagari = "औषधालय";
      },
      null,
    );
    expect(res.ok).toBe(true);
    if (!res.ok || res.action !== "accept") return;
    expect(res.entry.published_revision.provenance.map((p) => p.source_type)).toEqual([
      "reader_feedback",
    ]);
    expect(res.entry.revision_history[0]!.provenance.map((p) => p.source_type)).toContain("cstt");
    expect(res.changedFiles).toEqual(["data/entries/hospital.json"]);
  });

  it.each([
    ["actor", (g: MoolAcceptEntryEdit) => ({ ...baseIn([sign(g)]), actor: "human" })],
    ["commenter", (g: MoolAcceptEntryEdit) => baseIn([{ ...sign(g), user: { login: "human" } }])],
    [
      "hmac",
      (g: MoolAcceptEntryEdit) => {
        const c = sign(g);
        c.body = c.body!.replace(
          /"attestation_hmac":"[0-9a-f]+"/,
          `"attestation_hmac":"${"0".repeat(64)}"`,
        );
        return baseIn([c]);
      },
    ],
    ["issue_number", (g: MoolAcceptEntryEdit) => baseIn([sign(g, { issue_number: 99 })])],
    [
      "expired",
      (g: MoolAcceptEntryEdit) =>
        baseIn([sign(g, { attested_at: new Date(NOW_MS - 16 * 60_000).toISOString() })]),
    ],
    [
      "future",
      (g: MoolAcceptEntryEdit) =>
        baseIn([sign(g, { attested_at: new Date(NOW_MS + 3 * 60_000).toISOString() })]),
    ],
  ])("rejects invalid %s", (reason, build) => {
    const res = processAccept(build(edit(makeAiDraft(), validPayload, null)));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.removeLabel).toBe(true);
    void reason;
  });

  it("rejects unauthorized reviewers and stale base_revision_id", () => {
    const base = makeAiDraft();
    const g = edit(base, validPayload, null);
    expect(processAccept(baseIn([sign(g, { reviewer_handle: "editor1" })], base)).ok).toBe(false);
    expect(processAccept(baseIn([sign(g, { reviewer_handle: "suspended1" })], base)).ok).toBe(
      false,
    );
    const stale = processAccept(baseIn([sign({ ...g, base_revision_id: "stale" })], base));
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect([stale.stale, stale.removeLabel]).toEqual([true, true]);
  });

  it("handles accept_new_word deduplicating requested-words.txt", () => {
    const req: MoolAcceptV1 = {
      v: 1,
      schema: "mool-accept-v1",
      action: "accept_new_word",
      feedback_id: "feedback:01JNW001",
      headword: "Umbrella",
      credit_name: null,
    };
    const res = processAccept({
      ...baseIn([sign(req)]),
      requestedWordsText: "bicycle\numbrella\n",
    });
    expect(res.ok).toBe(true);
    if (res.ok && res.action === "accept_new_word") {
      expect([res.changedFiles, res.requestedWordsText]).toEqual([
        ["tools/seed/requested-words.txt"],
        "bicycle\numbrella\n",
      ]);
    }
  });

  it("rejects a multi-line or overlong accept_new_word headword without touching requested-words.txt", () => {
    for (const headword of ["foo\nbar\nbaz", "foo\rbar", "foo\u2028bar", "x".repeat(101)]) {
      const req: MoolAcceptV1 = {
        v: 1,
        schema: "mool-accept-v1",
        action: "accept_new_word",
        feedback_id: "feedback:01JNW002",
        headword,
        credit_name: null,
      };
      const res = processAccept({ ...baseIn([sign(req)]), requestedWordsText: "bicycle\n" });
      expect(res.ok).toBe(false);
      if (!res.ok) expect([res.reason, res.removeLabel]).toEqual(["headword", true]);
    }
  });

  it("loads base entry from entriesDir only after HMAC verification and blocks traversal/symlinks", () => {
    const dir = mkdtempSync(join(tmpdir(), "mool-fb-accept-"));
    try {
      const base = makeAiDraft();
      const outside = join(dir, "secret.json");
      writeFileSync(outside, JSON.stringify(base));
      const entriesDir = mkdtempSync(join(dir, "entries-"));
      writeFileSync(join(entriesDir, "hospital.json"), JSON.stringify(base));
      symlinkSync(outside, join(entriesDir, "linked.json"));

      const ok = processAccept({
        ...baseIn([sign(edit(base, validPayload, null))]),
        entry: undefined,
        entriesDir,
      });
      expect(ok.ok).toBe(true);

      const trav = processAccept({
        ...baseIn([
          sign(
            edit(
              base,
              patch((p) => {
                p.headword = "../secret";
              }),
              null,
            ),
          ),
        ]),
        entry: undefined,
        entriesDir,
      });
      expect(trav.ok).toBe(false);
      if (!trav.ok) expect(trav.reason).toBe("headword");

      const link = processAccept({
        ...baseIn([
          sign(
            edit(
              base,
              patch((p) => {
                p.headword = "linked";
              }),
              null,
            ),
          ),
        ]),
        entry: undefined,
        entriesDir,
      });
      expect(link.ok).toBe(false);
      if (!link.ok) expect(link.reason).toBe("base_entry");

      const badHmac = sign(
        edit(
          base,
          patch((p) => {
            p.headword = "../secret";
          }),
          null,
        ),
      );
      badHmac.body = badHmac.body!.replace(
        /"attestation_hmac":"[0-9a-f]+"/,
        `"attestation_hmac":"${"0".repeat(64)}"`,
      );
      const rejected = processAccept({
        ...baseIn([badHmac]),
        entry: undefined,
        entriesDir,
      });
      expect(rejected.ok).toBe(false);
      if (!rejected.ok) expect(rejected.reason).toBe("hmac");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ships mool-feedback workflow templates and runbook matching security and secret contracts", () => {
    const wfDir = join(dirname(fileURLToPath(import.meta.url)), "..", "workflows");
    const acceptYml = readFileSync(join(wfDir, "accept.yml"), "utf8");
    const closeYml = readFileSync(join(wfDir, "close-redact.yml"), "utf8");
    const runbook = readFileSync(join(wfDir, "RUNBOOK.md"), "utf8");

    expect(acceptYml).toContain("github.actor != env.MOOL_BOT_LOGIN");
    expect(acceptYml).toContain("actions/create-github-app-token@v1");
    expect(acceptYml).toContain("RELAY_ATTEST_SECRET");
    expect(acceptYml).toContain("--entries-dir mool/data/entries");
    expect(acceptYml).not.toMatch(/mool\/data\/entries\/\$\{/);
    expect(acceptYml).toContain('"pr", "create"');
    expect(acceptYml).toContain("--auto");
    expect(acceptYml).toContain('"issue", "close"');
    expect(acceptYml).toContain("removeLabel");
    expect(acceptYml).not.toContain("MOOL_RELAY_URL");

    expect(closeYml).toContain("RELAY_URL");
    expect(closeYml).not.toContain("MOOL_RELAY_URL");
    expect(closeYml).toContain("CLOSE_HOOK_SECRET");
    expect(closeYml).toContain("X-Mool-Close-Secret");
    expect(closeYml).toContain("DELETE");

    expect(runbook).toContain("RELAY_URL");
    expect(runbook).not.toContain("MOOL_RELAY_URL");
    for (const key of [
      "RELAY_ATTEST_SECRET",
      "CLOSE_HOOK_SECRET",
      "MOOL_BOT_APP_ID",
      "MOOL_BOT_PRIVATE_KEY",
      "ci-required",
      "review-required",
    ]) {
      expect(runbook).toContain(key);
    }
  });
});
