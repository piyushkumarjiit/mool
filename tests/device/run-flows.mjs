#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import console from "node:console";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseUiNodes } from "./check-keyboard-bounds.mjs";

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
  {
    file: "feedback-sheet.yaml",
    flow: "feedback-sheet",
    step: "hindi-note",
    input: "Hindi / note",
    cta: "Send feedback",
    requireCta: true,
  },
  {
    file: "word-and-search-feedback.yaml",
    flow: "word-and-search-feedback",
    step: "hindi-note",
    input: "Hindi / note",
    cta: "Send feedback",
    requireCta: true,
  },
  {
    file: "all-words.yaml",
    flow: "all-words",
  },
  {
    file: "manage-reviewers.yaml",
    flow: "manage-reviewers",
  },
  {
    file: "review-edit.yaml",
    flow: "review-edit",
    step: "usage-note",
    input: "Usage note",
    cta: "Save and accept",
    requireCta: true,
  },
];

const SYSTEM_DIALOG_BUTTON_IDS = new Set([
  "android:id/aerr_close",
  "android:id/aerr_wait",
  "android:id/closeButton",
]);

/** Return the tap target { x, y, reason } if an Android system error/ANR dialog is visible. */
export function findSystemDialogDismissTarget(nodes) {
  const byId = nodes.find((node) => SYSTEM_DIALOG_BUTTON_IDS.has(node.resourceId));
  if (byId) {
    return {
      x: Math.round((byId.bounds.left + byId.bounds.right) / 2),
      y: Math.round((byId.bounds.top + byId.bounds.bottom) / 2),
      reason: byId.resourceId,
    };
  }

  const hasSystemErrorText = nodes.some((node) =>
    /isn't responding|keeps stopping/i.test(node.text),
  );
  if (!hasSystemErrorText) return null;

  const button = nodes.find((node) => /^(Close app|Wait|OK|Close)$/i.test(node.text.trim()));
  if (!button) return null;

  return {
    x: Math.round((button.bounds.left + button.bounds.right) / 2),
    y: Math.round((button.bounds.top + button.bounds.bottom) / 2),
    reason: button.text.trim(),
  };
}

function tryAdb(args) {
  try {
    return execFileSync("adb", args, {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }
}

function dismissSystemDialogs() {
  tryAdb(["shell", "settings", "put", "global", "hide_error_dialogs", "1"]);
  tryAdb(["shell", "settings", "put", "secure", "anr_show_background", "0"]);
  tryAdb(["shell", "am", "broadcast", "-a", "android.intent.action.CLOSE_SYSTEM_DIALOGS"]);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const rawXml = tryAdb(["exec-out", "uiautomator", "dump", "/dev/tty"]);
    if (!rawXml) break;
    const xmlStart = rawXml.indexOf("<?xml");
    const xml = xmlStart >= 0 ? rawXml.slice(xmlStart) : rawXml;
    const target = findSystemDialogDismissTarget(parseUiNodes(xml));
    if (!target) break;
    console.log(
      `[run-flows] Dismissing Android system dialog (${target.reason}) at (${target.x}, ${target.y})`,
    );
    tryAdb(["shell", "input", "tap", String(target.x), String(target.y)]);
  }
}

function main() {
  mkdirSync("artifacts/device-tests", { recursive: true });
  dismissSystemDialogs();

  for (const spec of FLOW_CHECKS) {
    dismissSystemDialogs();
    console.log(`\n=== Running Maestro flow: ${spec.file} ===`);
    execFileSync("maestro", ["test", resolve(FLOWS_DIR, spec.file)], { stdio: "inherit" });

    if (spec.input) {
      const args = [CHECKER, "--flow", spec.flow, "--step", spec.step, "--input", spec.input];
      if (spec.cta) args.push("--cta", spec.cta);
      if (spec.requireCta) args.push("--require-cta");
      execFileSync(process.execPath, args, { stdio: "inherit" });
    }
  }

  console.log("\nAll device flows and keyboard-bounds assertions passed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
