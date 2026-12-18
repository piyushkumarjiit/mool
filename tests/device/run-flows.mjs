#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import console from "node:console";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FLOWS_DIR = resolve(HERE, "flows");
const CHECKER = resolve(HERE, "check-keyboard-bounds.mjs");

const FLOW_CHECKS = [
  {
    file: "search.yaml",
    flow: "search",
    step: "typing",
    input: "Search English or Hindi",
  },
  {
    file: "saved.yaml",
    flow: "saved",
    step: "filter",
    input: "Filter saved words",
  },
  {
    file: "settings.yaml",
    flow: "settings",
    step: "name",
    input: "Name",
  },
  {
    file: "reviewer-signin.yaml",
    flow: "reviewer-signin",
    step: "invite-code",
    input: "Invite code",
    cta: "Sign in",
    requireCta: true,
  },
];

mkdirSync("artifacts/device-tests", { recursive: true });

for (const spec of FLOW_CHECKS) {
  console.log(`\n=== Running Maestro flow: ${spec.file} ===`);
  execFileSync("maestro", ["test", resolve(FLOWS_DIR, spec.file)], { stdio: "inherit" });

  const args = [CHECKER, "--flow", spec.flow, "--step", spec.step, "--input", spec.input];
  if (spec.cta) args.push("--cta", spec.cta);
  if (spec.requireCta) args.push("--require-cta");
  execFileSync(process.execPath, args, { stdio: "inherit" });
}

console.log("\nAll device flows and keyboard-bounds assertions passed.");
