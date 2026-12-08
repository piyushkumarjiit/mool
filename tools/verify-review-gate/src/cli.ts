import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyReviewGate } from "./gate.js";

function tryGit(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function readJsonDir(cwd: string, dir: string, ref: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (ref) {
    const list = tryGit(cwd, ["ls-tree", "-r", "--name-only", ref, "--", dir]);
    for (const f of list ? list.split(/\r?\n/) : []) {
      const raw = f.endsWith(".json") ? tryGit(cwd, ["show", `${ref}:${f}`]) : null;
      if (raw !== null) out[f] = JSON.parse(raw);
    }
    return out;
  }
  const abs = join(cwd, dir);
  if (!existsSync(abs)) return out;
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith(".json")) {
      const rel = `${dir}/${e.name}`;
      out[rel] = JSON.parse(readFileSync(join(cwd, rel), "utf8"));
    }
  }
  return out;
}

const readText = (cwd: string, rel: string, ref: string | null) =>
  ref
    ? (tryGit(cwd, ["show", `${ref}:${rel}`]) ?? "")
    : existsSync(join(cwd, rel))
      ? readFileSync(join(cwd, rel), "utf8")
      : "";

/** Run the review gate CLI against git base/head or working tree. */
export function runCli(argv: string[]): number {
  const opts: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (v && (k === "--base" || k === "--head" || k === "--cwd")) {
      opts[k.slice(2)] = v;
      i++;
    }
  }
  const cwd = resolve(
    opts["cwd"] ?? tryGit(process.cwd(), ["rev-parse", "--show-toplevel"]) ?? process.cwd(),
  );
  const ghBase = process.env["GITHUB_BASE_REF"];
  const baseRef = opts["base"] ?? (ghBase ? `origin/${ghBase}` : "HEAD");
  const headRef = opts["head"] ?? null;
  const baseExists = tryGit(cwd, ["rev-parse", "--verify", baseRef]) !== null;
  const diffCmd = headRef
    ? ["diff", "--name-only", baseRef, headRef]
    : ["diff", "--name-only", baseRef];
  const diffOut = baseExists ? (tryGit(cwd, diffCmd) ?? "") : "";
  const headEntries = readJsonDir(cwd, "data/entries", headRef);
  const result = verifyReviewGate({
    headEntries,
    baseEntries: baseExists ? readJsonDir(cwd, "data/entries", baseRef) : {},
    baseDrafts: baseExists ? readJsonDir(cwd, "data/drafts", baseRef) : {},
    headDrafts: readJsonDir(cwd, "data/drafts", headRef),
    experts: JSON.parse(readText(cwd, "data/experts.json", headRef) || "{}"),
    changedFiles: diffOut ? diffOut.split(/\r?\n/).filter(Boolean) : [],
    codeownersText: readText(cwd, "CODEOWNERS", headRef),
  });
  if (result.ok) {
    console.log(
      `verify-review-gate: OK (${Object.keys(headEntries).length} entries checked, base=${baseRef})`,
    );
    return 0;
  }
  for (const v of result.violations) console.error(`[${v.rule}] ${v.path}: ${v.message}`);
  return 1;
}

if (process.argv[1]?.endsWith("cli.ts") || process.argv[1]?.endsWith("verify-review-gate.mjs")) {
  process.exitCode = runCli(process.argv.slice(2));
}
