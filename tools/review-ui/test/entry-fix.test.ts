import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computePayloadSha256, type Entry } from "@mool/schema";
import { buildSnapshot } from "../../snapshot/src/index.js";
import { verifyReviewGate } from "../../verify-review-gate/src/index.js";
import { baseEntry, basePayload, expertsFixture } from "../../verify-review-gate/test/fixtures.js";
import { restoreEntry, runEntryFixCli, withdrawEntry } from "../src/entryFix.js";

const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeApprovedEntry(word: string): Entry {
  const payload = { ...structuredClone(basePayload), headword: word };
  payload.senses[0]!.english_gloss = `gloss ${word}`;
  return {
    ...structuredClone(baseEntry),
    entry_id: `01J00000000000000000000001`,
    headword: word,
    headword_norm: word.toLowerCase(),
    published_revision: {
      ...structuredClone(baseEntry.published_revision),
      revision_id: "01J00000000000000000000011",
      content_sha256: computePayloadSha256(payload),
      payload,
    },
    revision_history: [],
  };
}

function makeAiDraftEntry(word: string): Entry {
  const payload = { ...structuredClone(basePayload), headword: word };
  payload.senses[0]!.english_gloss = `draft gloss ${word}`;
  return {
    ...structuredClone(baseEntry),
    entry_id: `01J00000000000000000000002`,
    headword: word,
    headword_norm: word.toLowerCase(),
    published_revision: {
      ...structuredClone(baseEntry.published_revision),
      revision_id: "01J00000000000000000000021",
      revision_number: 1,
      parent_revision_id: null,
      author_type: "ai_seed",
      author_handle: null,
      author_model: "fake-model",
      reviewer_handle: null,
      self_approval_basis: null,
      review_status: "ai_draft",
      reviewed_at: null,
      provenance: [
        { source_type: "ai_seed", source_ref: "model:fake", licence_spdx: "CC-BY-SA-4.0" },
      ],
      content_sha256: computePayloadSha256(payload),
      payload,
    },
    revision_history: [],
  };
}

function setupRepo(): {
  rootDir: string;
  outDir: string;
  approvedEntry: Entry;
  draftEntry: Entry;
  baseEntries: Record<string, Entry>;
} {
  const base = mkdtempSync(join(tmpdir(), "mool-entry-fix-"));
  tempDirs.push(base);
  const rootDir = join(base, "repo");
  const outDir = join(base, "out");
  mkdirSync(join(rootDir, "data", "entries"), { recursive: true });
  writeFileSync(join(rootDir, "LICENCE-DATA.txt"), "CC BY-SA 4.0\n");
  writeFileSync(join(rootDir, "data", "experts.json"), JSON.stringify(expertsFixture, null, 2));

  const approvedEntry = makeApprovedEntry("abuse");
  const draftEntry = makeAiDraftEntry("abandon");
  writeFileSync(
    join(rootDir, "data", "entries", "abuse.json"),
    JSON.stringify(approvedEntry, null, 2),
  );
  writeFileSync(
    join(rootDir, "data", "entries", "abandon.json"),
    JSON.stringify(draftEntry, null, 2),
  );

  return {
    rootDir,
    outDir,
    approvedEntry,
    draftEntry,
    baseEntries: {
      "data/entries/abuse.json": structuredClone(approvedEntry),
      "data/entries/abandon.json": structuredClone(draftEntry),
    },
  };
}

function readEntriesMap(rootDir: string): Record<string, Entry> {
  return {
    "data/entries/abuse.json": JSON.parse(
      readFileSync(join(rootDir, "data", "entries", "abuse.json"), "utf8"),
    ) as Entry,
    "data/entries/abandon.json": JSON.parse(
      readFileSync(join(rootDir, "data", "entries", "abandon.json"), "utf8"),
    ) as Entry,
  };
}

describe("entry-fix", () => {
  it("withdraws both a draft and an approved word, passes verifyReviewGate, and omits both from buildSnapshot", () => {
    const { rootDir, outDir, baseEntries } = setupRepo();

    withdrawEntry({
      rootDir,
      word: "abandon",
      reviewer: "admin_user",
      reason: "Offensive draft",
      nowIso: "2026-12-28T10:00:00.000Z",
    });
    withdrawEntry({
      rootDir,
      word: "abuse",
      reviewer: "admin_user",
      reason: "Incorrect entry",
      nowIso: "2026-12-28T10:01:00.000Z",
    });

    const headEntries = readEntriesMap(rootDir);
    expect(headEntries["data/entries/abandon.json"]!.is_archived).toBe(true);
    expect(headEntries["data/entries/abuse.json"]!.is_archived).toBe(true);

    const gate = verifyReviewGate({
      baseEntries,
      headEntries,
      baseDrafts: {},
      headDrafts: {},
      experts: structuredClone(expertsFixture),
      changedFiles: ["data/entries/abandon.json", "data/entries/abuse.json"],
      prAuthorLogin: "piyushkumarjiit",
      codeownersText: "/data/entries/ @piyushkumarjiit\n",
    });
    expect(gate.violations).toEqual([]);

    const snap = buildSnapshot({
      rootDir,
      outDir,
      version: 1,
      builtAt: "2026-12-28T10:02:00.000Z",
    });
    expect(snap.manifest.entry_count).toBe(0);
  });

  it("restores an approved word so it passes verifyReviewGate and returns to buildSnapshot", () => {
    const { rootDir, outDir, approvedEntry } = setupRepo();

    const withdrawn = withdrawEntry({
      rootDir,
      word: "abuse",
      reviewer: "admin_user",
      reason: "Temporary pull",
      nowIso: "2026-12-28T10:00:00.000Z",
    });
    const baseAfterWithdraw = readEntriesMap(rootDir);

    restoreEntry({
      rootDir,
      word: "abuse",
      revisionId: approvedEntry.published_revision.revision_id,
      reviewer: "admin_user",
      nowIso: "2026-12-28T10:05:00.000Z",
    });

    const headEntries = readEntriesMap(rootDir);
    const restored = headEntries["data/entries/abuse.json"]!;
    expect(restored.is_archived).toBe(false);
    expect(restored.published_revision.author_type).toBe("revert");
    expect(restored.published_revision.revision_number).toBe(
      withdrawn.entry.published_revision.revision_number + 1,
    );

    const gate = verifyReviewGate({
      baseEntries: baseAfterWithdraw,
      headEntries,
      baseDrafts: {},
      headDrafts: {},
      experts: structuredClone(expertsFixture),
      changedFiles: ["data/entries/abuse.json"],
      prAuthorLogin: "piyushkumarjiit",
      codeownersText: "/data/entries/ @piyushkumarjiit\n",
    });
    expect(gate.violations).toEqual([]);

    const snap = buildSnapshot({
      rootDir,
      outDir,
      version: 2,
      builtAt: "2026-12-28T10:06:00.000Z",
    });
    expect(snap.manifest.entry_count).toBe(2);
  });

  it("refuses restoring a former ai_draft without --reviewed and leaves file unchanged, then allows with --reviewed", () => {
    const { rootDir, draftEntry } = setupRepo();

    withdrawEntry({
      rootDir,
      word: "abandon",
      reviewer: "admin_user",
      reason: "Pulled draft",
      nowIso: "2026-12-28T10:00:00.000Z",
    });
    const draftPath = join(rootDir, "data", "entries", "abandon.json");
    const beforeRestore = readFileSync(draftPath, "utf8");

    expect(() =>
      restoreEntry({
        rootDir,
        word: "abandon",
        revisionId: draftEntry.published_revision.revision_id,
        reviewer: "admin_user",
      }),
    ).toThrow(/--reviewed/);
    expect(readFileSync(draftPath, "utf8")).toBe(beforeRestore);

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = restoreEntry({
      rootDir,
      word: "abandon",
      revisionId: draftEntry.published_revision.revision_id,
      reviewer: "admin_user",
      reviewed: true,
      nowIso: "2026-12-28T10:05:00.000Z",
    });
    expect(res.entry.is_archived).toBe(false);
    expect(res.entry.published_revision.review_status).toBe("approved");
    expect(res.entry.published_revision.reviewer_handle).toBe("admin_user");
    expect(logSpy).toHaveBeenCalledWith(
      "restoring abandon marks AI text as reviewed by admin_user",
    );
  });

  it("refuses restoring the withdrawal revision of an ai_draft without --reviewed and leaves file unchanged", () => {
    const { rootDir } = setupRepo();

    const withdrawn = withdrawEntry({
      rootDir,
      word: "abandon",
      reviewer: "admin_user",
      reason: "Pulled draft",
      nowIso: "2026-12-28T10:00:00.000Z",
    });
    const draftPath = join(rootDir, "data", "entries", "abandon.json");
    const beforeRestore = readFileSync(draftPath, "utf8");

    expect(() =>
      restoreEntry({
        rootDir,
        word: "abandon",
        revisionId: withdrawn.entry.published_revision.revision_id,
        reviewer: "admin_user",
      }),
    ).toThrow(/--reviewed/);
    expect(readFileSync(draftPath, "utf8")).toBe(beforeRestore);
  });

  it("returns error and writes no file for unknown word or unknown revision", () => {
    const { rootDir } = setupRepo();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const abusePath = join(rootDir, "data", "entries", "abuse.json");
    const beforeAbuse = readFileSync(abusePath, "utf8");

    expect(
      runEntryFixCli([
        "withdraw",
        "nonexistent",
        "--reviewer",
        "admin_user",
        "--reason",
        "bad",
        "--root",
        rootDir,
      ]),
    ).toBe(1);

    expect(
      runEntryFixCli([
        "restore",
        "abuse",
        "--revision",
        "NO_SUCH_REV",
        "--reviewer",
        "admin_user",
        "--root",
        rootDir,
      ]),
    ).toBe(1);

    expect(readFileSync(abusePath, "utf8")).toBe(beforeAbuse);
    expect(errSpy).toHaveBeenCalledTimes(2);
  });
});
