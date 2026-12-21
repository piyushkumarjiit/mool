import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computePayloadSha256, type Entry } from "@mool/schema";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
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

  it("enforces structural CODEOWNERS active-admin invariant and blocks suspended experts (F7)", () => {
    expect(check({ changedFiles: ["data/experts.json"] }).ok).toBe(true);
    expect(
      firstRule({
        changedFiles: ["CODEOWNERS"],
        codeownersText: "/CODEOWNERS @rev-gh\n/data/experts.json @piyushkumarjiit\n",
      }),
    ).toBe("F7");
    const susp = structuredClone(baseEntry);
    susp.published_revision.reviewer_handle = "susp_user";
    expect(firstRule({ headEntries: { [K]: susp } })).toBe("F7");
  });

  it("enforces reader_feedback provenance and author_type dispatch before self_approval_basis (F2)", () => {
    const rfBad = structuredClone(baseEntry);
    Object.assign(rfBad.published_revision, {
      author_handle: "rev_user",
      self_approval_basis: "reader_feedback",
    });
    expect(hasRule({ baseEntries: {}, headEntries: { [K]: rfBad } }, "F2")).toBe(true);

    const rfGood = structuredClone(rfBad);
    Object.assign(rfGood.published_revision, {
      author_handle: null,
      provenance: [
        {
          source_type: "reader_feedback",
          source_ref: "feedback:fb_123",
          licence_spdx: "CC-BY-SA-4.0",
        },
      ],
    });
    expect(
      check({
        baseEntries: {},
        headEntries: { [K]: rfGood },
        prAuthorLogin: "mool-bot[bot]",
        changedFiles: [K],
      }).ok,
    ).toBe(true);
    expect(
      hasRule(
        {
          baseEntries: {},
          headEntries: { [K]: rfGood },
          prAuthorLogin: "ed-gh",
          changedFiles: [K],
        },
        "F2",
      ),
    ).toBe(true);

    const baseDrafts = { [DK]: structuredClone(draftFixture) };
    const aiSeedWithBasis = structuredClone(baseEntry);
    Object.assign(aiSeedWithBasis.published_revision, {
      author_type: "ai_seed",
      author_handle: null,
      author_model: "fake-model",
      self_approval_basis: "ai_seed_edit",
      parent_revision_id: draftFixture.draft_revision.revision_id,
    });
    expect(
      hasRule(
        { baseEntries: {}, headEntries: { [K]: aiSeedWithBasis }, baseDrafts, headDrafts: {} },
        "F2",
      ),
    ).toBe(true);

    const v2 = v2Entry();
    const badRevertWithBasis = structuredClone(v2);
    badRevertWithBasis.revision_history.push({
      ...structuredClone(v2.published_revision),
      review_status: "superseded",
    });
    Object.assign(badRevertWithBasis.published_revision, {
      revision_id: "01J00000000000000000000005",
      revision_number: 3,
      parent_revision_id: v2.published_revision.revision_id,
      author_type: "revert",
      author_handle: "rev_user",
      self_approval_basis: "ai_seed_edit",
      payload: { ...basePayload, headword: "clinic" },
      content_sha256: computePayloadSha256({ ...basePayload, headword: "clinic" }),
    });
    expect(
      hasRule({ baseEntries: { [K]: v2 }, headEntries: { [K]: badRevertWithBasis } }, "F2"),
    ).toBe(true);
  });

  it("enforces F8 contributor_terms_version v1 on reviewer and all non-null authors", () => {
    const badReviewerExperts = structuredClone(expertsFixture);
    badReviewerExperts.experts[1]!.contributor_terms_version = "v0";
    expect(hasRule({ baseEntries: {}, experts: badReviewerExperts }, "F8")).toBe(true);

    const aiEdit = structuredClone(baseEntry);
    Object.assign(aiEdit.published_revision, {
      author_handle: "ed_user",
      self_approval_basis: "ai_seed_edit",
      parent_revision_id: draftFixture.draft_revision.revision_id,
    });
    const badAuthorExperts = structuredClone(expertsFixture);
    badAuthorExperts.experts[2]!.contributor_terms_version = "v0";
    expect(
      hasRule(
        {
          baseEntries: {},
          headEntries: { [K]: aiEdit },
          baseDrafts: { [DK]: structuredClone(draftFixture) },
          headDrafts: {},
          experts: badAuthorExperts,
        },
        "F8",
      ),
    ).toBe(true);
  });

  it("rejects fabricated revision_history, revision_number !== 1, and revert on new entries", () => {
    const fabricated = structuredClone(baseEntry);
    fabricated.revision_history = [
      { ...structuredClone(baseEntry.published_revision), review_status: "superseded" },
    ];
    Object.assign(fabricated.published_revision, {
      revision_number: 2,
      author_type: "revert",
      author_handle: "rev_user",
    });
    const res = check({ baseEntries: {}, headEntries: { [K]: fabricated } });
    expect(res.ok).toBe(false);
    expect(res.violations.some((v) => v.rule === "F1")).toBe(true);
    expect(res.violations.some((v) => v.rule === "F2")).toBe(true);
  });

  it("enforces CODEOWNERS last-match and comment stripping for active-admin retention (F7)", () => {
    const overriddenCodeowners =
      "* @piyushkumarjiit\n/data/experts.json @rev-gh # @piyushkumarjiit\n";
    expect(
      hasRule(
        {
          changedFiles: ["data/experts.json"],
          codeownersText: overriddenCodeowners,
        },
        "F7",
      ),
    ).toBe(true);

    const suspendedAdmin = structuredClone(expertsFixture);
    suspendedAdmin.experts[0]!.status = "suspended";
    expect(
      hasRule(
        {
          changedFiles: ["data/experts.json"],
          experts: suspendedAdmin,
        },
        "F7",
      ),
    ).toBe(true);
  });

  it("does not fail unchanged historical entries when a past reviewer is suspended", () => {
    const historical = structuredClone(baseEntry);
    historical.published_revision.reviewer_handle = "susp_user";
    expect(
      check({
        baseEntries: { [K]: historical },
        headEntries: { [K]: structuredClone(historical) },
      }).ok,
    ).toBe(true);
  });

  it("restricts ai_seed promotion to unmodified removed ai_seed drafts on new entries (F2)", () => {
    const baseDrafts = { [DK]: structuredClone(draftFixture) };
    const promoted = structuredClone(baseEntry);
    Object.assign(promoted.published_revision, {
      revision_id: draftFixture.draft_revision.revision_id,
      author_type: "ai_seed",
      author_handle: null,
      author_model: "fake-model",
      self_approval_basis: null,
      content_sha256: draftFixture.draft_revision.content_sha256,
      payload: structuredClone(draftFixture.draft_revision.payload),
    });
    expect(
      check({ baseEntries: {}, headEntries: { [K]: promoted }, baseDrafts, headDrafts: {} }).ok,
    ).toBe(true);

    expect(
      hasRule(
        { baseEntries: {}, headEntries: { [K]: promoted }, baseDrafts: {}, headDrafts: {} },
        "F2",
      ),
    ).toBe(true);

    const tampered = structuredClone(promoted);
    tampered.published_revision.payload = updatedPayload;
    tampered.published_revision.content_sha256 = computePayloadSha256(updatedPayload);
    expect(
      hasRule(
        { baseEntries: {}, headEntries: { [K]: tampered }, baseDrafts, headDrafts: {} },
        "F2",
      ),
    ).toBe(true);

    const existingUpdate = v2Entry();
    Object.assign(existingUpdate.published_revision, {
      author_type: "ai_seed",
      author_handle: null,
      author_model: "fake-model",
      self_approval_basis: null,
    });
    expect(
      hasRule({ headEntries: { [K]: existingUpdate }, baseDrafts, headDrafts: {} }, "F2"),
    ).toBe(true);
  });

  it("rejects wiping a populated experts.json registry to empty (F7)", () => {
    expect(
      hasRule(
        {
          changedFiles: ["data/experts.json"],
          baseExperts: structuredClone(expertsFixture),
          experts: { schema_version: 1, experts: [] },
        },
        "F7",
      ),
    ).toBe(true);
  });

  it("rejects top-level entry metadata mutations without a new revision and entry_id changes (F1)", () => {
    const archived = structuredClone(baseEntry);
    archived.is_archived = true;
    expect(firstRule({ headEntries: { [K]: archived } })).toBe("F1");

    const retiered = structuredClone(baseEntry);
    retiered.tier = 2;
    expect(firstRule({ headEntries: { [K]: retiered } })).toBe("F1");

    const idChangedSameRev = structuredClone(baseEntry);
    idChangedSameRev.entry_id = "01J00000000000000000000099";
    expect(firstRule({ headEntries: { [K]: idChangedSameRev } })).toBe("F1");

    const idChangedNewRev = v2Entry();
    idChangedNewRev.entry_id = "01J00000000000000000000099";
    expect(firstRule({ headEntries: { [K]: idChangedNewRev } })).toBe("F1");
  });

  it("binds removed ai_seed drafts to headword_norm and prevents reuse across entries (F2)", () => {
    const baseDrafts = { [DK]: structuredClone(draftFixture) };

    const wrongHeadword = structuredClone(baseEntry);
    wrongHeadword.headword = "clinic";
    wrongHeadword.headword_norm = "clinic";
    Object.assign(wrongHeadword.published_revision, {
      author_handle: "rev_user",
      self_approval_basis: "ai_seed_edit",
      parent_revision_id: draftFixture.draft_revision.revision_id,
    });
    expect(
      firstRule({
        baseEntries: {},
        headEntries: { "data/entries/clinic.json": wrongHeadword },
        baseDrafts,
        headDrafts: {},
      }),
    ).toBe("F2");

    const first = structuredClone(baseEntry);
    Object.assign(first.published_revision, {
      author_handle: "rev_user",
      self_approval_basis: "ai_seed_edit",
      parent_revision_id: draftFixture.draft_revision.revision_id,
    });
    const second = structuredClone(first);
    second.entry_id = "01J00000000000000000000088";
    expect(
      firstRule({
        baseEntries: {},
        headEntries: { [K]: first, "data/entries/hospital-dup.json": second },
        baseDrafts,
        headDrafts: {},
      }),
    ).toBe("F2");
  });
});

describe("runCli", () => {
  it("fails closed on invalid base ref and traverses nested working-tree entry dirs", () => {
    const dir = mkdtempSync(join(tmpdir(), "mool-gate-cli-"));
    try {
      const git = (args: string[]) =>
        execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
      git(["init"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "user.name", "Test"]);
      mkdirSync(join(dir, "data/entries/sub"), { recursive: true });
      writeFileSync(join(dir, "data/experts.json"), JSON.stringify(expertsFixture));
      writeFileSync(
        join(dir, "CODEOWNERS"),
        "/CODEOWNERS @piyushkumarjiit\n/data/experts.json @piyushkumarjiit\n",
      );
      git(["add", "."]);
      git(["commit", "-m", "init"]);

      expect(runCli(["--cwd", dir, "--base", "refs/heads/does-not-exist"])).toBe(1);

      const badEntry = structuredClone(baseEntry);
      badEntry.published_revision.author_handle = "rev_user";
      writeFileSync(join(dir, "data/entries/sub/hospital.json"), JSON.stringify(badEntry));
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(1);

      rmSync(join(dir, "data/entries/sub/hospital.json"));
      writeFileSync(join(dir, "outside.json"), JSON.stringify(baseEntry));
      symlinkSync(join(dir, "outside.json"), join(dir, "data/entries/sub/link.json"));
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("extracts PR author from GITHUB_EVENT_PATH and fails closed when unavailable in PR context", () => {
    const dir = mkdtempSync(join(tmpdir(), "mool-gate-cli-pr-"));
    const prevEventName = process.env["GITHUB_EVENT_NAME"];
    const prevEventPath = process.env["GITHUB_EVENT_PATH"];
    const prevBaseRef = process.env["GITHUB_BASE_REF"];
    try {
      const git = (args: string[]) =>
        execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
      git(["init"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "user.name", "Test"]);
      mkdirSync(join(dir, "data/entries"), { recursive: true });
      writeFileSync(join(dir, "data/experts.json"), JSON.stringify(expertsFixture));
      writeFileSync(
        join(dir, "CODEOWNERS"),
        "/CODEOWNERS @piyushkumarjiit\n/data/experts.json @piyushkumarjiit\n",
      );
      git(["add", "."]);
      git(["commit", "-m", "init"]);

      writeFileSync(join(dir, "data/entries/hospital.json"), JSON.stringify(baseEntry));

      const eventPath = join(dir, "event.json");
      process.env["GITHUB_EVENT_NAME"] = "pull_request";
      delete process.env["GITHUB_BASE_REF"];

      writeFileSync(eventPath, JSON.stringify({ pull_request: { user: { login: "rev-gh" } } }));
      process.env["GITHUB_EVENT_PATH"] = eventPath;
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(1);

      writeFileSync(eventPath, JSON.stringify({ pull_request: { user: { login: "ed-gh" } } }));
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(0);

      expect(runCli(["--cwd", dir, "--base", "HEAD", "--pr-author", "rev-gh"])).toBe(1);

      delete process.env["GITHUB_EVENT_PATH"];
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(1);

      process.env["GITHUB_EVENT_PATH"] = join(dir, "missing.json");
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(1);

      writeFileSync(eventPath, "{not-json");
      process.env["GITHUB_EVENT_PATH"] = eventPath;
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(1);

      writeFileSync(eventPath, JSON.stringify({ pull_request: { user: {} } }));
      expect(runCli(["--cwd", dir, "--base", "HEAD"])).toBe(1);
    } finally {
      if (prevEventName === undefined) delete process.env["GITHUB_EVENT_NAME"];
      else process.env["GITHUB_EVENT_NAME"] = prevEventName;
      if (prevEventPath === undefined) delete process.env["GITHUB_EVENT_PATH"];
      else process.env["GITHUB_EVENT_PATH"] = prevEventPath;
      if (prevBaseRef === undefined) delete process.env["GITHUB_BASE_REF"];
      else process.env["GITHUB_BASE_REF"] = prevBaseRef;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces ai_draft authorship, promotion, bot scope, and dedupe rules", () => {
    const ai = structuredClone(baseEntry);
    const bot = "mool-bot[bot]";
    const p = (s: string, r: string) => ({
      source_type: s,
      source_ref: r,
      licence_spdx: "CC-BY-SA-4.0",
    });
    Object.assign(ai.published_revision, {
      author_type: "ai_seed",
      author_handle: null,
      author_model: "m@draft-v3",
      reviewer_handle: null,
      reviewed_at: null,
      self_approval_basis: null,
      review_status: "ai_draft",
      provenance: [p("ai_seed", "m@draft-v3")],
    });
    expect(
      check({ baseEntries: {}, headEntries: { [K]: ai }, prAuthorLogin: "piyushkumarjiit" }).ok,
    ).toBe(true);
    expect(
      hasRule(
        { baseEntries: {}, headEntries: { [K]: ai }, prAuthorLogin: bot, changedFiles: [K] },
        "F2",
      ),
    ).toBe(true);
    expect(
      hasRule({ baseEntries: {}, headEntries: { [K]: ai }, prAuthorLogin: "ed-gh" }, "F7"),
    ).toBe(true);
    expect(hasRule({ headEntries: { [K]: ai }, prAuthorLogin: "piyushkumarjiit" }, "F1")).toBe(
      true,
    );
    const rfV2 = structuredClone(baseEntry);
    rfV2.revision_history = [
      { ...structuredClone(ai.published_revision), review_status: "superseded" },
    ];
    Object.assign(rfV2.published_revision, {
      revision_id: "01J00000000000000000000009",
      revision_number: 2,
      parent_revision_id: ai.published_revision.revision_id,
      author_type: "human",
      author_handle: null,
      reviewer_handle: "rev_user",
      self_approval_basis: "reader_feedback",
      provenance: [p("reader_feedback", "feedback:fb_9")],
    });
    const credit = {
      schema_version: 1,
      credits: { "feedback:fb_9": { name: "Asha", status: "active" } },
    };
    expect(
      check({
        baseEntries: { [K]: ai },
        headEntries: { [K]: rfV2 },
        prAuthorLogin: bot,
        changedFiles: [K, "data/credits.json"],
        baseCredits: { schema_version: 1, credits: {} },
        headCredits: credit,
      }).ok,
    ).toBe(true);
    expect(
      hasRule(
        {
          baseEntries: { [K]: ai },
          headEntries: { [K]: rfV2 },
          prAuthorLogin: bot,
          changedFiles: [K, "data/credits.json"],
          baseCredits: credit,
        },
        "F2",
      ),
    ).toBe(true);
    expect(
      check({
        baseEntries: { [K]: ai },
        headEntries: { [K]: rfV2 },
        prAuthorLogin: bot,
        changedFiles: [K, "data/credits.json"],
        headCredits: credit,
      }).ok,
    ).toBe(true);
    expect(
      hasRule(
        {
          baseEntries: { [K]: ai },
          headEntries: { [K]: rfV2 },
          prAuthorLogin: bot,
          changedFiles: [K, "data/credits.json"],
          headCredits: {
            schema_version: 1,
            credits: { ...credit.credits, "feedback:fb_10": { name: "Ravi", status: "active" } },
          },
        },
        "F2",
      ),
    ).toBe(true);
    expect(
      hasRule(
        {
          baseEntries: { [K]: ai },
          headEntries: { [K]: rfV2 },
          prAuthorLogin: bot,
          changedFiles: [K, "data/credits.json"],
          headCredits: { schema_version: 1, credits: "bad" },
        },
        "F1",
      ),
    ).toBe(true);
    expect(
      hasRule(
        {
          baseEntries: { [K]: ai },
          headEntries: { [K]: rfV2 },
          prAuthorLogin: bot,
          changedFiles: [K, "data/experts.json"],
        },
        "F2",
      ),
    ).toBe(true);
    const editV2 = structuredClone(rfV2);
    Object.assign(editV2.published_revision, {
      author_handle: "rev_user",
      self_approval_basis: "ai_seed_edit",
    });
    expect(check({ baseEntries: { [K]: ai }, headEntries: { [K]: editV2 } }).ok).toBe(true);
    expect(
      hasRule(
        {
          baseEntries: {},
          headEntries: { [K]: baseEntry, "data/entries/other.json": structuredClone(baseEntry) },
        },
        "F1",
      ),
    ).toBe(true);
  });

  it("reads UTF-8 Devanagari entries from a git ref via cat-file --batch", () => {
    const dir = mkdtempSync(join(tmpdir(), "mool-gate-batch-"));
    try {
      const git = (args: string[]) =>
        execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
      git(["init"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "user.name", "Test"]);
      mkdirSync(join(dir, "data/entries"), { recursive: true });
      writeFileSync(join(dir, "data/entries/hospital.json"), JSON.stringify(baseEntry));
      writeFileSync(join(dir, "data/experts.json"), JSON.stringify(expertsFixture));
      writeFileSync(
        join(dir, "CODEOWNERS"),
        "/CODEOWNERS @piyushkumarjiit\n/data/experts.json @piyushkumarjiit\n",
      );
      git(["add", "."]);
      git(["commit", "-m", "init"]);
      expect(runCli(["--cwd", dir, "--base", "HEAD", "--head", "HEAD"])).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("allows multi-entry bot batch PRs (1..50 entries + provenance-matched credits + requested-words.txt) and enforces bounds", () => {
    const bot = "mool-bot[bot]";
    const makePair = (idx: number) => {
      const norm = `word-${idx}`;
      const path = `data/entries/${norm}.json`;
      const id = `01J00000000000000000000${String(idx).padStart(3, "0")}`;
      const rev1Id = `01J00000000000000000001${String(idx).padStart(3, "0")}`;
      const rev2Id = `01J00000000000000000002${String(idx).padStart(3, "0")}`;
      const base = structuredClone(baseEntry);
      base.entry_id = id;
      base.headword = norm;
      base.headword_norm = norm;
      const payload = { ...structuredClone(base.published_revision.payload), headword: norm };
      const sha = computePayloadSha256(payload);
      base.published_revision = {
        ...structuredClone(base.published_revision),
        revision_id: rev1Id,
        revision_number: 1,
        parent_revision_id: null,
        content_sha256: sha,
        author_type: "ai_seed",
        author_handle: null,
        author_model: "m@draft-v3",
        reviewer_handle: null,
        reviewed_at: null,
        self_approval_basis: null,
        review_status: "ai_draft",
        provenance: [
          { source_type: "ai_seed", source_ref: "m@draft-v3", licence_spdx: "CC-BY-SA-4.0" },
        ],
        payload,
      };
      const head = structuredClone(base);
      head.revision_history = [
        { ...structuredClone(base.published_revision), review_status: "superseded" },
      ];
      head.published_revision = {
        ...structuredClone(base.published_revision),
        revision_id: rev2Id,
        revision_number: 2,
        parent_revision_id: rev1Id,
        content_sha256: sha,
        author_type: "human",
        author_handle: null,
        author_model: null,
        reviewer_handle: "rev_user",
        reviewed_at: "2026-12-01T00:00:00Z",
        self_approval_basis: "reader_feedback",
        review_status: "approved",
        provenance: [
          {
            source_type: "reader_feedback",
            source_ref: `feedback:fb_${idx}`,
            licence_spdx: "CC-BY-SA-4.0",
          },
        ],
      };
      return { path, base, head, fbId: `feedback:fb_${idx}` };
    };

    const p1 = makePair(1);
    const p2 = makePair(2);
    // Mixed batch PR: 2 entries + provenance-matched credits + requested-words.txt
    expect(
      check({
        baseEntries: { [p1.path]: p1.base, [p2.path]: p2.base },
        headEntries: { [p1.path]: p1.head, [p2.path]: p2.head },
        prAuthorLogin: bot,
        changedFiles: [p1.path, p2.path, "data/credits.json", "tools/seed/requested-words.txt"],
        baseCredits: { schema_version: 1, credits: {} },
        headCredits: {
          schema_version: 1,
          credits: {
            [p1.fbId]: { name: "Asha", status: "active" },
            [p2.fbId]: { name: "Ravi", status: "active" },
          },
        },
      }).ok,
    ).toBe(true);

    // requested-words.txt alone is allowed
    expect(
      check({
        baseEntries: {},
        headEntries: {},
        prAuthorLogin: bot,
        changedFiles: ["tools/seed/requested-words.txt"],
      }).ok,
    ).toBe(true);

    // Unreferenced credit key rejected (F2)
    expect(
      hasRule(
        {
          baseEntries: { [p1.path]: p1.base },
          headEntries: { [p1.path]: p1.head },
          prAuthorLogin: bot,
          changedFiles: [p1.path, "data/credits.json"],
          baseCredits: { schema_version: 1, credits: {} },
          headCredits: {
            schema_version: 1,
            credits: { "feedback:unreferenced": { name: "Nobody", status: "active" } },
          },
        },
        "F2",
      ),
    ).toBe(true);

    // Existing credit mutation rejected (F2)
    expect(
      hasRule(
        {
          baseEntries: { [p1.path]: p1.base },
          headEntries: { [p1.path]: p1.head },
          prAuthorLogin: bot,
          changedFiles: [p1.path, "data/credits.json"],
          baseCredits: {
            schema_version: 1,
            credits: { "feedback:existing": { name: "Old", status: "active" } },
          },
          headCredits: {
            schema_version: 1,
            credits: { "feedback:existing": { name: "Tampered", status: "active" } },
          },
        },
        "F2",
      ),
    ).toBe(true);

    // F6 stale parent rejected in multi-entry bot PR
    const staleP2 = structuredClone(p2.head);
    staleP2.published_revision.parent_revision_id = "01J00000000000000000000999";
    expect(
      hasRule(
        {
          baseEntries: { [p1.path]: p1.base, [p2.path]: p2.base },
          headEntries: { [p1.path]: p1.head, [p2.path]: staleP2 },
          prAuthorLogin: bot,
          changedFiles: [p1.path, p2.path],
        },
        "F6",
      ),
    ).toBe(true);

    // 50 entries allowed, 51 entries rejected (F2)
    const base50: Record<string, unknown> = {};
    const head50: Record<string, unknown> = {};
    const files50: string[] = [];
    for (let i = 1; i <= 50; i++) {
      const pair = makePair(i);
      base50[pair.path] = pair.base;
      head50[pair.path] = pair.head;
      files50.push(pair.path);
    }
    expect(
      check({
        baseEntries: base50,
        headEntries: head50,
        prAuthorLogin: bot,
        changedFiles: files50,
      }).ok,
    ).toBe(true);

    const p51 = makePair(51);
    expect(
      hasRule(
        {
          baseEntries: { ...base50, [p51.path]: p51.base },
          headEntries: { ...head50, [p51.path]: p51.head },
          prAuthorLogin: bot,
          changedFiles: [...files50, p51.path],
        },
        "F2",
      ),
    ).toBe(true);
  });
});
