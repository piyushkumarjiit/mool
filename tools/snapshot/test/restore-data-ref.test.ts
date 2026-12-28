import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/restore-data-ref.sh");

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "mool-restore-ref-"));
  tempDirs.push(dir);
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test User"]);

  mkdirSync(join(dir, "data", "entries"), { recursive: true });
  writeFileSync(join(dir, "data", "entries", "water.json"), '{"word":"water","v":1}\n');
  writeFileSync(join(dir, "data", "experts.json"), '{"experts":["initial"]}\n');
  writeFileSync(join(dir, "README.md"), "initial\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "v1"]);
  git(dir, ["tag", "data-v1"]);

  // Advance main: modify water.json, add fire.json, and modify files outside data/entries
  writeFileSync(join(dir, "data", "entries", "water.json"), '{"word":"water","v":2}\n');
  writeFileSync(join(dir, "data", "entries", "fire.json"), '{"word":"fire","v":2}\n');
  writeFileSync(join(dir, "data", "experts.json"), '{"experts":["updated"]}\n');
  writeFileSync(join(dir, "README.md"), "updated\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "v2"]);

  return dir;
}

function runScript(cwd: string, envOverrides: Record<string, string | undefined>) {
  const env = { ...process.env, ...envOverrides };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
  }
  return spawnSync("bash", [SCRIPT_PATH], {
    cwd,
    env,
    encoding: "utf8",
  });
}

describe("restore-data-ref.sh", () => {
  it("changes nothing when DATA_REF is empty", () => {
    const repo = makeGitRepo();
    const res = runScript(repo, { DATA_REF: "", GITHUB_REF: "refs/heads/main" });
    expect(res.status).toBe(0);
    expect(readFileSync(join(repo, "data", "entries", "water.json"), "utf8")).toContain('"v":2');
    expect(existsSync(join(repo, "data", "entries", "fire.json"))).toBe(true);
  });

  it("refuses a branch other than main", () => {
    const repo = makeGitRepo();
    const res = runScript(repo, { DATA_REF: "data-v1", GITHUB_REF: "refs/heads/feature" });
    expect(res.status).not.toBe(0);
    expect(readFileSync(join(repo, "data", "entries", "water.json"), "utf8")).toContain('"v":2');
  });

  it.each(["main", "data-v0", "data-v3; echo x", "../x"])(
    "refuses invalid data_ref value: %s",
    (badRef) => {
      const repo = makeGitRepo();
      const res = runScript(repo, { DATA_REF: badRef, GITHUB_REF: "refs/heads/main" });
      expect(res.status).not.toBe(0);
      expect(readFileSync(join(repo, "data", "entries", "water.json"), "utf8")).toContain('"v":2');
    },
  );

  it("refuses a tag that is not an ancestor of HEAD", () => {
    const repo = makeGitRepo();
    git(repo, ["checkout", "-b", "side", "data-v1"]);
    writeFileSync(join(repo, "data", "entries", "side.json"), '{"word":"side"}\n');
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "side commit"]);
    git(repo, ["tag", "data-v99"]);
    git(repo, ["checkout", "main"]);

    const res = runScript(repo, { DATA_REF: "data-v99", GITHUB_REF: "refs/heads/main" });
    expect(res.status).not.toBe(0);
    expect(readFileSync(join(repo, "data", "entries", "water.json"), "utf8")).toContain('"v":2');
  });

  it("refuses when DATA_REF_NOTES is unset", () => {
    const repo = makeGitRepo();
    const res = runScript(repo, {
      DATA_REF: "data-v1",
      GITHUB_REF: "refs/heads/main",
      DATA_REF_NOTES: undefined,
    });
    expect(res.status).not.toBe(0);
    expect(readFileSync(join(repo, "data", "entries", "water.json"), "utf8")).toContain('"v":2');
  });

  it("refuses an undo release and names the original tag", () => {
    const repo = makeGitRepo();
    const res = runScript(repo, {
      DATA_REF: "data-v1",
      GITHUB_REF: "refs/heads/main",
      DATA_REF_NOTES:
        "Automated dictionary snapshot v6 from commit abc123. Restored data/entries from data-v4.",
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("data-v4");
    expect(readFileSync(join(repo, "data", "entries", "water.json"), "utf8")).toContain('"v":2');
  });

  it("restores data/entries from the tag, removes entries added after it, and leaves other files untouched", () => {
    const repo = makeGitRepo();
    const res = runScript(repo, {
      DATA_REF: "data-v1",
      GITHUB_REF: "refs/heads/main",
      DATA_REF_NOTES: "Automated dictionary snapshot v1 from commit abc123.",
    });
    expect(res.status).toBe(0);

    expect(readFileSync(join(repo, "data", "entries", "water.json"), "utf8")).toContain('"v":1');
    expect(existsSync(join(repo, "data", "entries", "fire.json"))).toBe(false);
    expect(readFileSync(join(repo, "data", "experts.json"), "utf8")).toContain("updated");
    expect(readFileSync(join(repo, "README.md"), "utf8")).toBe("updated\n");
  });
});
