#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import console from "node:console";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findInputNode, parseUiNodes } from "./check-keyboard-bounds.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FLOWS_DIR = resolve(HERE, "flows");
const CHECKER = resolve(HERE, "check-keyboard-bounds.mjs");
export const APP_ID = "com.caldvik.mool";
export const MAX_FLOW_ATTEMPTS = 3;
export const MAX_IME_TAP_ATTEMPTS = 3;
export const IME_POLL_TIMEOUT_MS = 4000;
export const IME_POLL_INTERVAL_MS = 250;
const ARTIFACTS_DIR = "artifacts/device-tests";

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

function tryAdb(args, exec = execFileSync) {
  try {
    return exec("adb", args, {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }
}

function tryAdbBuffer(args, exec = execFileSync) {
  try {
    return exec("adb", args, {
      maxBuffer: 20 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }
}

function dismissSystemDialogs(exec = execFileSync) {
  tryAdb(["shell", "settings", "put", "global", "hide_error_dialogs", "1"], exec);
  tryAdb(["shell", "settings", "put", "secure", "anr_show_background", "0"], exec);
  tryAdb(["shell", "am", "broadcast", "-a", "android.intent.action.CLOSE_SYSTEM_DIALOGS"], exec);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const rawXml = tryAdb(["exec-out", "uiautomator", "dump", "/dev/tty"], exec);
    if (!rawXml) break;
    const xmlStart = rawXml.indexOf("<?xml");
    const xml = xmlStart >= 0 ? rawXml.slice(xmlStart) : rawXml;
    const target = findSystemDialogDismissTarget(parseUiNodes(xml));
    if (!target) break;
    console.log(
      `[run-flows] Dismissing Android system dialog (${target.reason}) at (${target.x}, ${target.y})`,
    );
    tryAdb(["shell", "input", "tap", String(target.x), String(target.y)], exec);
  }
}

/** Capture screenshot, UI hierarchy dump, and logcat immediately when a flow fails. */
export function captureFailureDiagnostics(
  flowName,
  attempt,
  {
    artifactsDir = ARTIFACTS_DIR,
    exec = execFileSync,
    mkdir = mkdirSync,
    writeFile = writeFileSync,
  } = {},
) {
  mkdir(artifactsDir, { recursive: true });

  const png = tryAdbBuffer(["exec-out", "screencap", "-p"], exec);
  if (png && png.length > 0) {
    writeFile(resolve(artifactsDir, `failure-${flowName}-attempt-${attempt}.png`), png);
    writeFile(resolve(artifactsDir, "failure-screencap.png"), png);
  }

  const rawXml = tryAdb(["exec-out", "uiautomator", "dump", "/dev/tty"], exec);
  if (rawXml) {
    const xmlStart = rawXml.indexOf("<?xml");
    const xml = xmlStart >= 0 ? rawXml.slice(xmlStart) : rawXml;
    writeFile(resolve(artifactsDir, `failure-${flowName}-attempt-${attempt}-hierarchy.xml`), xml);
  }

  const logcat = tryAdb(["logcat", "-d", "-t", "200"], exec);
  if (logcat) {
    writeFile(resolve(artifactsDir, `failure-${flowName}-attempt-${attempt}-logcat.txt`), logcat);
  }
}

/** Return true when `dumpsys input_method` reports the soft keyboard is shown (`mInputShown=true`). */
export function isImeShown(dumpsysInputMethodOutput) {
  if (!dumpsysInputMethodOutput) return false;
  return /\bmInputShown=true\b/i.test(dumpsysInputMethodOutput);
}

/** Find the center coordinates { x, y } of the target input node, or null if not present. */
export function findInputTapTarget(nodes, inputLabel) {
  const node = findInputNode(nodes, inputLabel);
  if (!node) return null;
  return {
    x: Math.round((node.bounds.left + node.bounds.right) / 2),
    y: Math.round((node.bounds.top + node.bounds.bottom) / 2),
  };
}

function sleepSync(ms) {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Tap the target input and wait until `dumpsys input_method` reports `mInputShown=true`,
 * retrying the focus tap up to `maxAttempts` times. Throws a clear error if the input
 * cannot be found or the soft keyboard never becomes visible.
 */
export function ensureImeVisible(
  { flow, step = "step", input },
  {
    maxAttempts = MAX_IME_TAP_ATTEMPTS,
    pollTimeoutMs = IME_POLL_TIMEOUT_MS,
    pollIntervalMs = IME_POLL_INTERVAL_MS,
    exec = execFileSync,
    now = () => Date.now(),
    sleep = sleepSync,
    log = console.log,
  } = {},
) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const rawXml = tryAdb(["exec-out", "uiautomator", "dump", "/dev/tty"], exec);
    const xmlStart = rawXml ? rawXml.indexOf("<?xml") : -1;
    const xml = rawXml ? (xmlStart >= 0 ? rawXml.slice(xmlStart) : rawXml) : "";
    const target = xml ? findInputTapTarget(parseUiNodes(xml), input) : null;

    if (!target) {
      if (attempt < maxAttempts) {
        log(
          `[run-flows] Could not find input "${input}" for ${flow}/${step} (attempt ${attempt}/${maxAttempts}); retrying hierarchy dump.`,
        );
        sleep(pollIntervalMs);
        continue;
      }
      throw new Error(
        `[ensure-ime] Could not find input "${input}" for ${flow}/${step} in UI hierarchy before check-keyboard-bounds.`,
      );
    }

    tryAdb(["shell", "input", "tap", String(target.x), String(target.y)], exec);

    const deadline = now() + pollTimeoutMs;
    for (;;) {
      const dump = tryAdb(["shell", "dumpsys", "input_method"], exec);
      if (isImeShown(dump)) {
        return { attempts: attempt, target };
      }
      if (now() >= deadline) break;
      sleep(pollIntervalMs);
    }

    if (attempt < maxAttempts) {
      log(
        `[run-flows] Soft keyboard (IME) not yet visible for ${flow}/${step} after tapping "${input}" (attempt ${attempt}/${maxAttempts}); retrying focus tap.`,
      );
    }
  }

  throw new Error(
    `[ensure-ime] Soft keyboard (IME) did not become visible for ${flow}/${step} after ${maxAttempts} focus tap(s) on "${input}".`,
  );
}

/** Force-stop the app and clear any system dialogs before a retry attempt. */
export function relaunchCleanApp({ exec = execFileSync, dismiss = dismissSystemDialogs } = {}) {
  tryAdb(["shell", "am", "force-stop", APP_ID], exec);
  dismiss(exec);
}

/** Run a single Maestro flow with per-flow retries and failure diagnostics capture. */
export function runFlowWithRetry(
  spec,
  {
    maxAttempts = MAX_FLOW_ATTEMPTS,
    artifactsDir = ARTIFACTS_DIR,
    flowsDir = FLOWS_DIR,
    checker = CHECKER,
    exec = execFileSync,
    mkdir = mkdirSync,
    rm = rmSync,
    log = console.log,
    dismiss = dismissSystemDialogs,
    relaunch = relaunchCleanApp,
    ensureIme = ensureImeVisible,
    captureDiagnostics = captureFailureDiagnostics,
  } = {},
) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (attempt > 1) {
      relaunch({ exec, dismiss });
      log(`\n=== Retrying Maestro flow: ${spec.file} (attempt ${attempt}/${maxAttempts}) ===`);
    } else {
      dismiss(exec);
      log(`\n=== Running Maestro flow: ${spec.file} (attempt ${attempt}/${maxAttempts}) ===`);
    }

    const debugDir = resolve(artifactsDir, "maestro-debug", `${spec.flow}-attempt-${attempt}`);
    mkdir(debugDir, { recursive: true });

    try {
      exec(
        "maestro",
        [
          "test",
          "--debug-output",
          debugDir,
          "--flatten-debug-output",
          resolve(flowsDir, spec.file),
        ],
        { stdio: "inherit" },
      );
    } catch (error) {
      captureDiagnostics(spec.flow, attempt, { artifactsDir, exec, mkdir });
      if (attempt < maxAttempts) {
        log(
          `[run-flows] Flow ${spec.file} failed on attempt ${attempt}/${maxAttempts}; diagnostics saved, force-stopping ${APP_ID} for clean relaunch before retry.`,
        );
        continue;
      }
      log(`[run-flows] Flow ${spec.file} failed after ${maxAttempts} attempts.`);
      throw error;
    }

    // Keep Maestro debug output only for failed attempts so uploaded artifacts stay focused.
    rm(debugDir, { recursive: true, force: true });

    if (spec.input) {
      const args = [checker, "--flow", spec.flow, "--step", spec.step, "--input", spec.input];
      if (spec.cta) args.push("--cta", spec.cta);
      if (spec.requireCta) args.push("--require-cta");
      try {
        ensureIme(spec, { exec, log });
        exec(process.execPath, args, { stdio: "inherit" });
      } catch (error) {
        captureDiagnostics(spec.flow, attempt, { artifactsDir, exec, mkdir });
        throw error;
      }
    }

    return { attempts: attempt };
  }

  throw new Error(`Unreachable: ${spec.file} exited retry loop without result`);
}

function main() {
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  dismissSystemDialogs();

  for (const spec of FLOW_CHECKS) {
    runFlowWithRetry(spec);
  }

  console.log("\nAll device flows and keyboard-bounds assertions passed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
