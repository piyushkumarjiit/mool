import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { computePayloadSha256, type Entry, type Expert } from "@mool/schema";
import { validEntry, validPayload } from "../../../packages/schema/test/fixtures.js";
import { buildSnapshot, escapeCsvCell, type SnapshotManifest } from "../src/index.js";

const tempDirs: string[] = [];
const writeJson = (p: string, d: unknown) => writeFileSync(p, JSON.stringify(d));

function makeTempRoot() {
  const base = mkdtempSync(join(tmpdir(), "mool-snapshot-test-"));
  tempDirs.push(base);
  const rootDir = join(base, "repo");
  for (const d of ["entries", "drafts", "rejected"]) {
    mkdirSync(join(rootDir, "data", d), { recursive: true });
  }
  writeFileSync(join(rootDir, "LICENCE-DATA.txt"), "CC BY-SA 4.0\n");
  return { rootDir, outDir: join(base, "out") };
}

function makeEntry(headword: string, gloss = `gloss ${headword}`): Entry {
  const payload = { ...structuredClone(validPayload), headword };
  payload.senses[0]!.english_gloss = gloss;
  const pub = {
    ...structuredClone(validEntry.published_revision),
    content_sha256: computePayloadSha256(payload),
    author_handle: "ed_alice",
    reviewer_handle: "rev_bob",
    self_approval_basis: null,
    payload,
  };
  return {
    ...structuredClone(validEntry),
    entry_id: `00000000-0000-4000-8000-${headword.padEnd(12, "0").slice(0, 12)}`,
    headword,
    headword_norm: headword.toLowerCase(),
    published_revision: pub,
    revision_history: [],
  };
}

const makeExpert = (handle: string, role: Expert["role"], anon: boolean): Expert => ({
  handle,
  display_name: handle,
  github_username: `${handle}-gh`,
  role,
  is_hindi_expert: true,
  bio: `Bio for ${handle}`,
  status: "active",
  anonymize_attribution: anon,
  contributor_terms_version: "v1",
  contributor_terms_accepted_at: "2026-12-01T00:00:00Z",
  created_at: "2026-12-01T00:00:00Z",
});

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("buildSnapshot", () => {
  it("excludes all drafts and rejected entries from every artifact", () => {
    const { rootDir, outDir } = makeTempRoot();
    writeJson(join(rootDir, "data", "entries", "water.json"), makeEntry("water"));
    writeJson(join(rootDir, "data", "entries", "fire.json"), makeEntry("fire"));
    for (let i = 0; i < 50; i++) {
      writeJson(join(rootDir, "data", "drafts", `draftword${i}.json`), {
        schema_version: 1,
        headword: `draftword${i}`,
        draft_meta: { draft_confidence: "medium" },
      });
    }
    writeJson(join(rootDir, "data", "rejected", "badword.json"), { headword: "badword" });

    const res = buildSnapshot({ rootDir, outDir, version: 1, builtAt: "2026-12-09T00:00:00Z" });
    expect(res.manifest.entry_count).toBe(2);
    const jsonl = gunzipSync(readFileSync(join(outDir, "dictionary-v1.jsonl.gz"))).toString("utf8");
    expect(jsonl.trim().split("\n")).toHaveLength(2);
    expect(jsonl).not.toContain("draftword");
    expect(jsonl).not.toContain("draft_meta");

    const csv = gunzipSync(readFileSync(join(outDir, "dictionary-v1.csv.gz"))).toString("utf8");
    expect(csv).not.toContain("draftword");
    expect(csv).not.toContain("badword");

    const dbPath = join(outDir, "check.sqlite");
    writeFileSync(dbPath, gunzipSync(readFileSync(join(outDir, "dictionary-v1.sqlite.gz"))));
    const db = new DatabaseSync(dbPath);
    expect((db.prepare("SELECT COUNT(*) as c FROM entries").get() as { c: number }).c).toBe(2);
    expect(
      (db.prepare("SELECT value FROM _meta WHERE key = 'entry_count'").get() as { value: string })
        .value,
    ).toBe("2");
    db.close();
  });

  it("guards CSV cells against formula injection", () => {
    for (const [i, o] of [
      ["=CMD()", "'=CMD()"],
      ["+1+1", "'+1+1"],
      ["-2+3", "'-2+3"],
      ["@SUM(A1)", "'@SUM(A1)"],
      ["\tfoo", "'\tfoo"],
      ["\rbar", '"\'\rbar"'],
    ] as const) {
      expect(escapeCsvCell(i)).toBe(o);
    }
    const { rootDir, outDir } = makeTempRoot();
    writeJson(
      join(rootDir, "data", "entries", "formula.json"),
      makeEntry("formula", '=HYPERLINK("http://evil")'),
    );
    buildSnapshot({ rootDir, outDir, version: 1, builtAt: "2026-12-09T00:00:00Z" });
    expect(
      gunzipSync(readFileSync(join(outDir, "dictionary-v1.csv.gz"))).toString("utf8"),
    ).toContain("'=HYPERLINK");
  });

  it("anonymizes experts and reader credits in all artifacts and verifies manifest", () => {
    const { rootDir, outDir } = makeTempRoot();
    writeJson(join(rootDir, "data", "experts.json"), {
      schema_version: 1,
      experts: [
        makeExpert("ed_alice", "expert_editor", true),
        makeExpert("rev_bob", "reviewer", false),
      ],
    });
    writeJson(join(rootDir, "data", "credits.json"), {
      schema_version: 1,
      credits: {
        "feedback:1": { name: "Ravi K.", status: "active" },
        "feedback:2": { name: "Hidden Reader", status: "anonymized" },
      },
    });
    writeJson(join(rootDir, "data", "entries", "water.json"), makeEntry("water"));

    const res = buildSnapshot({ rootDir, outDir, version: 2, builtAt: "2026-12-09T00:00:00Z" });
    expect(res.experts.experts[0]?.handle).toBe("Former Contributor");
    expect(res.experts.experts[0]?.bio).toBe("");
    expect(res.experts.experts[0]?.approved_count).toBe(1);
    expect(res.experts.experts[1]?.reviewed_count).toBe(1);

    const jsonl = gunzipSync(readFileSync(join(outDir, "dictionary-v2.jsonl.gz"))).toString("utf8");
    expect(jsonl).not.toContain("ed_alice");
    expect(jsonl).toContain("Former Contributor");

    const attr = readFileSync(join(outDir, "ATTRIBUTION.md"), "utf8");
    expect(attr).toContain("Former Contributor");
    expect(attr).toContain("Ravi K.");
    expect(attr).toContain("- a reader");
    expect(attr).not.toContain("ed_alice");
    expect(attr).not.toContain("Hidden Reader");

    const manifest = JSON.parse(
      readFileSync(join(outDir, "manifest.json"), "utf8"),
    ) as SnapshotManifest;
    const jsonlBuf = readFileSync(join(outDir, "dictionary-v2.jsonl.gz"));
    expect(Object.keys(manifest).sort()).toEqual([
      "entry_count",
      "latest_version",
      "published_at",
      "schema_version",
      "snapshot",
    ]);
    expect(manifest).toEqual({
      schema_version: 1,
      latest_version: 2,
      published_at: "2026-12-09T00:00:00Z",
      entry_count: 1,
      snapshot: {
        jsonl_gz_url:
          "https://github.com/piyushkumarjiit/mool/releases/download/data-v2/dictionary-v2.jsonl.gz",
        jsonl_gz_sha256: createHash("sha256").update(jsonlBuf).digest("hex"),
        jsonl_gz_bytes: jsonlBuf.length,
      },
    });
    expect(existsSync(join(outDir, "LICENCE-DATA.txt"))).toBe(true);
  });

  it("supports custom releaseBaseUrl in manifest.json", () => {
    const { rootDir, outDir } = makeTempRoot();
    writeJson(join(rootDir, "data", "entries", "water.json"), makeEntry("water"));

    const res = buildSnapshot({
      rootDir,
      outDir,
      version: 1,
      builtAt: "2026-12-09T00:00:00Z",
      releaseBaseUrl: "https://example.com/releases/",
    });
    expect(res.manifest.snapshot.jsonl_gz_url).toBe(
      "https://example.com/releases/data-v1/dictionary-v1.jsonl.gz",
    );
  });

  it("includes entry contributors in ATTRIBUTION.md even when absent from experts.json", () => {
    const { rootDir, outDir } = makeTempRoot();
    writeJson(join(rootDir, "data", "entries", "water.json"), makeEntry("water"));

    buildSnapshot({ rootDir, outDir, version: 1, builtAt: "2026-12-09T00:00:00Z" });
    const attr = readFileSync(join(outDir, "ATTRIBUTION.md"), "utf8");
    expect(attr).toContain("- ed_alice");
    expect(attr).toContain("- rev_bob");
    expect(attr).not.toContain("## Contributors\n- (none yet)");
  });

  it("executes bin/snapshot.mjs directly and rejects malformed --version values", () => {
    const { rootDir, outDir } = makeTempRoot();
    writeJson(join(rootDir, "data", "entries", "water.json"), makeEntry("water"));
    const binPath = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/snapshot.mjs");

    const stdout = execFileSync(binPath, [
      "--root",
      rootDir,
      "--out",
      outDir,
      "--version",
      "3",
      "--built-at",
      "2026-12-09T00:00:00Z",
    ]).toString("utf8");
    expect(stdout).toContain("snapshot v3: 1 entries");

    for (const badVersion of ["1.5", "2beta", "0"]) {
      expect(() =>
        execFileSync(binPath, ["--root", rootDir, "--out", outDir, "--version", badVersion], {
          stdio: "pipe",
        }),
      ).toThrow();
    }
  });

  it("includes ai_draft entries with cstt/hwn attestation in CSV, SQLite, and ATTRIBUTION.md", () => {
    const { rootDir, outDir } = makeTempRoot();
    const prov = (
      source_type: "ai_seed" | "cstt" | "iitb_hindi_wordnet",
      source_ref: string,
      licence_spdx: string,
    ) => ({ source_type, source_ref, licence_spdx });
    const approved = makeEntry("water");
    approved.published_revision.provenance.push(
      prov("cstt", "cstt:shabd:water#s1", "LicenseRef-CSTT-Permission"),
    );
    const ai = makeEntry("fire");
    Object.assign(ai.published_revision, {
      author_type: "ai_seed",
      author_handle: null,
      author_model: "m@draft-v3",
      reviewer_handle: null,
      reviewed_at: null,
      self_approval_basis: null,
      review_status: "ai_draft",
      provenance: [
        prov("ai_seed", "m@draft-v3", "CC-BY-SA-4.0"),
        prov("cstt", "cstt:shabd:fire#s1", "LicenseRef-CSTT-Permission"),
        prov("iitb_hindi_wordnet", "iitb-hwn:fire#s1", "LicenseRef-IITB-HWN-Permission"),
      ],
    });
    writeJson(join(rootDir, "data", "entries", "water.json"), approved);
    writeJson(join(rootDir, "data", "entries", "fire.json"), ai);
    const res = buildSnapshot({ rootDir, outDir, version: 4, builtAt: "2026-12-13T00:00:00Z" });
    expect(Object.keys(res.manifest).sort()).toEqual([
      "entry_count",
      "latest_version",
      "published_at",
      "schema_version",
      "snapshot",
    ]);
    const csv = gunzipSync(readFileSync(join(outDir, "dictionary-v4.csv.gz"))).toString("utf8");
    expect(csv).toContain("licence_spdx,review_status,attested_sources,contributors");
    expect(csv).toContain("ai_draft,cstt; iitb_hindi_wordnet,");
    const attr = readFileSync(join(outDir, "ATTRIBUTION.md"), "utf8");
    for (const s of [
      "## Reference Sources & Acknowledgements",
      "CSTT-attested entries: 2",
      "IITB Hindi WordNet-attested entries: 1",
      "Attested by both: 1",
      "- Approved entries: 1",
      "- AI draft entries: 1",
      "m@draft-v3",
    ])
      expect(attr).toContain(s);
    const dbPath = join(outDir, "v4.sqlite");
    writeFileSync(dbPath, gunzipSync(readFileSync(join(outDir, "dictionary-v4.sqlite.gz"))));
    const db = new DatabaseSync(dbPath);
    const meta = Object.fromEntries(
      (
        db.prepare("SELECT key, value FROM _meta").all() as Array<{ key: string; value: string }>
      ).map((r) => [r.key, r.value]),
    );
    expect(meta).toMatchObject({
      reviewed_count: "1",
      ai_draft_count: "1",
      cstt_attested_count: "2",
      hwn_attested_count: "1",
    });
    expect(
      db.prepare("SELECT headword_norm, review_status FROM entries ORDER BY headword_norm").all(),
    ).toEqual([
      { headword_norm: "fire", review_status: "ai_draft" },
      { headword_norm: "water", review_status: "approved" },
    ]);
    db.close();
  });

  it("writes a jsonl_gz_base64 app bundle via --app-bundle matching dictionary-vN.jsonl.gz", () => {
    const { rootDir, outDir } = makeTempRoot();
    writeJson(join(rootDir, "data", "entries", "water.json"), makeEntry("water"));
    writeJson(join(rootDir, "data", "entries", "hospital.json"), makeEntry("hospital"));
    const bundlePath = join(outDir, "nested", "fixture.json");
    const binPath = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/snapshot.mjs");

    execFileSync(binPath, [
      "--root",
      rootDir,
      "--out",
      outDir,
      "--version",
      "5",
      "--built-at",
      "2026-12-15T00:00:00Z",
      "--app-bundle",
      bundlePath,
    ]);

    const bundle = JSON.parse(readFileSync(bundlePath, "utf8")) as {
      schema_version: number;
      version: number;
      jsonl_gz_base64: string;
    };
    expect(bundle.schema_version).toBe(1);
    expect(bundle.version).toBe(5);
    const decoded = gunzipSync(Buffer.from(bundle.jsonl_gz_base64, "base64")).toString("utf8");
    const expected = gunzipSync(readFileSync(join(outDir, "dictionary-v5.jsonl.gz"))).toString(
      "utf8",
    );
    expect(decoded).toBe(expected);
  });
});
