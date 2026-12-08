import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyReviewGate } from "./gate.js";

function runGit(cwd: string, args: string[], trim = true): string {
  const out = execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return trim ? out.trim() : out;
}

function readJsonDirWalk(cwd: string, relDir: string, out: Record<string, unknown>): void {
  const abs = join(cwd, relDir);
  if (!existsSync(abs)) return;
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    const rel = `${relDir}/${e.name}`;
    if (e.isDirectory()) {
      readJsonDirWalk(cwd, rel, out);
    } else if (e.isFile() && e.name.endsWith(".json")) {
      out[rel] = JSON.parse(readFileSync(join(cwd, rel), "utf8"));
    }
  }
}

function readJsonDir(cwd: string, dir: string, ref: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (ref) {
    const list = runGit(cwd, ["ls-tree", "-r", "--name-only", ref, "--", dir]);
    for (const f of list ? list.split(/\r?\n/) : []) {
      if (f.endsWith(".json")) {
        out[f] = JSON.parse(runGit(cwd, ["show", `${ref}:${f}`], false));
      }
    }
    return out;
  }
  readJsonDirWalk(cwd, dir, out);
  return out;
}

function readText(cwd: string, rel: string, ref: string | null): string {
  if (ref) {
    const present = runGit(cwd, ["ls-tree", "--name-only", ref, "--", rel]);
    return present ? runGit(cwd, ["show", `${ref}:${rel}`], false) : "";
  }
  const abs = join(cwd, rel);
  return existsSync(abs) ? readFileSync(abs, "utf8") : "";
}

/** Run the review gate CLI against git base/head or working tree. */
export function runCli(argv: string[]): number {
  try {
    const opts: Record<string, string> = {};
    for (let i = 0; i < argv.length; i++) {
      const k = argv[i];
      const v = argv[i + 1];
      if (v && (k === "--base" || k === "--head" || k === "--cwd")) {
        opts[k.slice(2)] = v;
        i++;
      }
    }
    const cwd = resolve(opts["cwd"] ?? runGit(process.cwd(), ["rev-parse", "--show-toplevel"]));
    const ghBase = process.env["GITHUB_BASE_REF"];
    const baseRef = opts["base"] ?? (ghBase ? `origin/${ghBase}` : "HEAD");
    const headRef = opts["head"] ?? null;

    runGit(cwd, ["rev-parse", "--verify", baseRef]);
    if (headRef) runGit(cwd, ["rev-parse", "--verify", headRef]);

    const diffCmd = headRef
      ? ["diff", "--name-only", baseRef, headRef]
      : ["diff", "--name-only", baseRef];
    const diffOut = runGit(cwd, diffCmd);
    const headEntries = readJsonDir(cwd, "data/entries", headRef);
    const result = verifyReviewGate({
      headEntries,
      baseEntries: readJsonDir(cwd, "data/entries", baseRef),
      baseDrafts: readJsonDir(cwd, "data/drafts", baseRef),
      headDrafts: readJsonDir(cwd, "data/drafts", headRef),
      experts: JSON.parse(readText(cwd, "data/experts.json", headRef) || "{}"),
      baseExperts: JSON.parse(readText(cwd, "data/experts.json", baseRef) || "{}"),
      changedFiles: diffOut ? diffOut.split(/\r?\n/).filter(Boolean) : [],
      codeownersText: readText(cwd, "CODEOWNERS", headRef),
      baseCodeownersText: readText(cwd, "CODEOWNERS", baseRef),
    });
    if (result.ok) {
      console.log(
        `verify-review-gate: OK (${Object.keys(headEntries).length} entries checked, base=${baseRef})`,
      );
      return 0;
    }
    for (const v of result.violations) console.error(`[${v.rule}] ${v.path}: ${v.message}`);
    return 1;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`verify-review-gate: error: ${msg}`);
    return 1;
  }
}

if (process.argv[1]?.endsWith("cli.ts") || process.argv[1]?.endsWith("verify-review-gate.mjs")) {
  process.exitCode = runCli(process.argv.slice(2));
}
