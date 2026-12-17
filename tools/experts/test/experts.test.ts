import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateExpertsRegistry, type ExpertsRegistry } from "@mool/schema";
import { verifyReviewGate } from "../../verify-review-gate/src/gate.js";
import { runCli } from "../src/cli.js";
import { addExpert, formatExpertsTable, setExpertStatus } from "../src/experts.js";

const EMPTY_REGISTRY: ExpertsRegistry = { schema_version: 1, experts: [] };
const NOW = "2026-12-17T12:00:00.000Z";

const tempDirs: string[] = [];
function mkTempFile(initial: ExpertsRegistry = EMPTY_REGISTRY): string {
  const dir = mkdtempSync(join(tmpdir(), "mool-experts-"));
  tempDirs.push(dir);
  const file = join(dir, "experts.json");
  writeFileSync(file, `${JSON.stringify(initial, null, 2)}\n`, "utf8");
  return file;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("@mool/experts", () => {
  it("adds a family reviewer with null github_username and v1 terms", () => {
    const next = addExpert(EMPTY_REGISTRY, {
      handle: "sunita",
      display_name: "Sunita K.",
      now: NOW,
    });
    expect(next.experts).toEqual([
      {
        handle: "sunita",
        display_name: "Sunita K.",
        github_username: null,
        role: "reviewer",
        is_hindi_expert: false,
        bio: "",
        status: "active",
        anonymize_attribution: false,
        contributor_terms_version: "v1",
        contributor_terms_accepted_at: NOW,
        created_at: NOW,
      },
    ]);
    expect(validateExpertsRegistry(next).ok).toBe(true);
  });

  it("requires --github for admin and succeeds when provided", () => {
    expect(() =>
      addExpert(EMPTY_REGISTRY, {
        handle: "piyush",
        display_name: "Piyush K.",
        role: "admin",
        now: NOW,
      }),
    ).toThrow(/github_username: required for admin/);

    const ok = addExpert(EMPTY_REGISTRY, {
      handle: "piyush",
      display_name: "Piyush K.",
      role: "admin",
      github_username: "piyushkumarjiit",
      now: NOW,
    });
    expect(ok.experts[0]?.github_username).toBe("piyushkumarjiit");
  });

  it("rejects duplicate handles, bad slugs, and URLs in display_name or bio", () => {
    const withOne = addExpert(EMPTY_REGISTRY, {
      handle: "sunita",
      display_name: "Sunita K.",
      now: NOW,
    });
    expect(() => addExpert(withOne, { handle: "sunita", display_name: "Other", now: NOW })).toThrow(
      /duplicate handle/,
    );
    expect(() =>
      addExpert(EMPTY_REGISTRY, { handle: "Bad Slug", display_name: "Bad", now: NOW }),
    ).toThrow(/must match/);
    expect(() =>
      addExpert(EMPTY_REGISTRY, {
        handle: "url_name",
        display_name: "https://evil.example",
        now: NOW,
      }),
    ).toThrow(/URLs not allowed/);
    expect(() =>
      addExpert(EMPTY_REGISTRY, {
        handle: "url_bio",
        display_name: "Clean",
        bio: "see www.evil.example",
        now: NOW,
      }),
    ).toThrow(/URLs not allowed/);
  });

  it("transitions status active -> suspended -> active and anonymized, failing on unknown handle", () => {
    const r0 = addExpert(EMPTY_REGISTRY, {
      handle: "sunita",
      display_name: "Sunita K.",
      now: NOW,
    });
    const r1 = setExpertStatus(r0, { handle: "sunita", status: "suspended" });
    expect(r1.experts[0]?.status).toBe("suspended");
    const r2 = setExpertStatus(r1, { handle: "sunita", status: "active" });
    expect(r2.experts[0]?.status).toBe("active");
    const r3 = setExpertStatus(r2, {
      handle: "sunita",
      status: "anonymized",
      anonymize_attribution: true,
    });
    expect(r3.experts[0]?.status).toBe("anonymized");
    expect(r3.experts[0]?.anonymize_attribution).toBe(true);

    expect(() => setExpertStatus(r0, { handle: "missing", status: "suspended" })).toThrow(
      /Unknown expert handle/,
    );
  });

  it("passes validateExpertsRegistry and verifyReviewGate on round-trip CLI output", () => {
    const file = mkTempFile();
    expect(
      runCli([
        "add",
        "--handle",
        "piyush",
        "--name",
        "Piyush K.",
        "--role",
        "admin",
        "--github",
        "piyushkumarjiit",
        "--now",
        NOW,
        "--file",
        file,
      ]),
    ).toBe(0);
    const baseExperts = JSON.parse(readFileSync(file, "utf8")) as ExpertsRegistry;

    expect(
      runCli([
        "add",
        "--handle",
        "sunita",
        "--name",
        "Sunita K.",
        "--github",
        "",
        "--hindi-expert",
        "--now",
        NOW,
        "--file",
        file,
      ]),
    ).toBe(0);

    const headExperts = JSON.parse(readFileSync(file, "utf8")) as ExpertsRegistry;
    expect(headExperts.experts.map((e) => e.handle)).toEqual(["piyush", "sunita"]);
    expect(validateExpertsRegistry(headExperts).ok).toBe(true);
    expect(formatExpertsTable(headExperts)).toContain("sunita");

    const gate = verifyReviewGate({
      headEntries: {},
      baseEntries: {},
      baseDrafts: {},
      headDrafts: {},
      experts: headExperts,
      baseExperts,
      changedFiles: ["data/experts.json"],
      codeownersText: "/data/experts.json @piyushkumarjiit\n/CODEOWNERS @piyushkumarjiit\n",
      prAuthorLogin: "piyushkumarjiit",
    });
    expect(gate).toEqual({ ok: true, violations: [] });
  });

  it("does not mutate file when CLI add validation fails", () => {
    const file = mkTempFile();
    const before = readFileSync(file, "utf8");
    expect(runCli(["add", "--handle", "Bad Handle", "--name", "Test", "--file", file])).toBe(1);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("sorts handles deterministically by code-unit order", () => {
    let reg = addExpert(EMPTY_REGISTRY, { handle: "ab", display_name: "AB", now: NOW });
    reg = addExpert(reg, { handle: "a_b", display_name: "A_B", now: NOW });
    reg = addExpert(reg, { handle: "a-b", display_name: "A-B", now: NOW });
    expect(reg.experts.map((e) => e.handle)).toEqual(["a-b", "a_b", "ab"]);
  });

  it("rejects unknown flags and flag tokens passed as values across subcommands", () => {
    const file = mkTempFile();
    const before = readFileSync(file, "utf8");

    expect(
      runCli([
        "add",
        "--handle",
        "piyush",
        "--name",
        "Piyush K.",
        "--rol",
        "admin",
        "--file",
        file,
      ]),
    ).toBe(1);
    expect(
      runCli([
        "add",
        "--handle",
        "sunita",
        "--name",
        "Sunita K.",
        "--github",
        "--hindi-expert",
        "--file",
        file,
      ]),
    ).toBe(1);
    expect(
      runCli([
        "set-status",
        "--handle",
        "sunita",
        "--status",
        "anonymized",
        "--anonymize-attr",
        "true",
        "--file",
        file,
      ]),
    ).toBe(1);
    expect(runCli(["list", "--hindi-expert", "--file", file])).toBe(1);
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});
