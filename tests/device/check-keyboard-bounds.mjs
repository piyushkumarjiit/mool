#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import console from "node:console";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** Parse `adb shell wm size` output, preferring Override size over Physical size. */
export function parseWmSize(output) {
  const override = output.match(/Override size:\s*(\d+)x(\d+)/i);
  const physical = output.match(/Physical size:\s*(\d+)x(\d+)/i);
  const match = override ?? physical;
  if (!match) {
    throw new Error(`Could not parse screen size from wm size output:\n${output}`);
  }
  return { width: Number(match[1]), height: Number(match[2]) };
}

function parseFrame(str) {
  const m = str.match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
  if (!m) return null;
  return {
    left: Number(m[1]),
    top: Number(m[2]),
    right: Number(m[3]),
    bottom: Number(m[4]),
  };
}

/** Parse IME visibility/top and status bar bottom from `dumpsys window displays` / `windows`. */
export function parseWindowInsets(dumpsysOutput) {
  let ime = null;
  let statusBottom = 0;

  // Match Android 13/14+ InsetsSource lines, e.g.:
  // InsetsSource: {8e100001 mType=ime mFrame=[0,1360][1080,2400] mVisible=true ...}
  // Android 14 InsetsSource#dump, e.g.:
  // InsetsSource id=3 type=ime frame=[0,1311][1080,2400] visible=true flags=
  // or older ITYPE_IME / ITYPE_STATUS_BAR formats.
  const lines = dumpsysOutput.split(/\r?\n/);
  for (const line of lines) {
    if (/(?:(?:mType|\btype)=ime\b|ITYPE_IME\b)/i.test(line)) {
      const frameMatch = line.match(/(?:mFrame|frame)=(\[-?\d+,-?\d+\]\[-?\d+,-?\d+\])/i);
      const visMatch = line.match(/(?:mVisible|visible)=(true|false)/i);
      const frame = frameMatch ? parseFrame(frameMatch[1]) : null;
      if (frame && visMatch) {
        const candidate = {
          visible: visMatch[1].toLowerCase() === "true",
          top: frame.top,
          bottom: frame.bottom,
        };
        const candidateHasHeight = candidate.visible && candidate.bottom > candidate.top;
        const currentHasHeight = ime !== null && ime.visible && ime.bottom > ime.top;
        if (!ime || candidateHasHeight || !currentHasHeight) {
          ime = candidate;
        }
      }
    }
    if (/(?:(?:mType|\btype)=statusBars\b|ITYPE_STATUS_BAR\b)/i.test(line)) {
      const frameMatch = line.match(/(?:mFrame|frame)=(\[-?\d+,-?\d+\]\[-?\d+,-?\d+\])/i);
      const frame = frameMatch ? parseFrame(frameMatch[1]) : null;
      if (frame && frame.bottom > statusBottom && frame.bottom < 300) {
        statusBottom = frame.bottom;
      }
    }
  }

  // Fallback: inspect InputMethod window block from `dumpsys window windows`.
  if (!ime) {
    const imBlock = dumpsysOutput.match(/Window\{[^\n]*InputMethod[\s\S]*?(?=\n\s*Window\{|\n*$)/i);
    if (imBlock) {
      const block = imBlock[0];
      const visMatch = block.match(/mViewVisibility=0x([0-9a-f]+)/i);
      const frameMatch = block.match(
        /(?:mFrame|Frames:\s*containing=)(\[-?\d+,-?\d+\]\[-?\d+,-?\d+\])/i,
      );
      const frame = frameMatch ? parseFrame(frameMatch[1]) : null;
      if (frame && visMatch) {
        ime = {
          visible: visMatch[1].toLowerCase() === "0",
          top: frame.top,
          bottom: frame.bottom,
        };
      }
    }
  }

  return { ime, statusBottom };
}

function decodeXmlEntities(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Parse `<node ...>` elements from `uiautomator dump` XML. */
export function parseUiNodes(xml) {
  const nodes = [];
  const nodeRe = /<node\s+([^>]*?)\/?>/g;
  const attrRe = /([a-zA-Z0-9_:-]+)="([^"]*)"/g;
  let match;
  while ((match = nodeRe.exec(xml)) !== null) {
    const attrs = {};
    let attrMatch;
    while ((attrMatch = attrRe.exec(match[1])) !== null) {
      attrs[attrMatch[1]] = decodeXmlEntities(attrMatch[2]);
    }
    const bounds = attrs.bounds ? parseFrame(attrs.bounds) : null;
    if (!bounds) continue;
    nodes.push({
      text: attrs.text ?? "",
      contentDesc: attrs["content-desc"] ?? "",
      resourceId: attrs["resource-id"] ?? "",
      className: attrs.class ?? "",
      focused: attrs.focused === "true",
      bounds,
    });
  }
  return nodes;
}

function matchesLabel(node, label) {
  if (!label) return false;
  return node.contentDesc === label || node.text === label;
}

/** Find the target input node in a parsed UI hierarchy, matching label and preferring focused EditText. */
export function findInputNode(nodes, inputLabel) {
  const focusedNodes = nodes.filter((n) => n.focused);
  return inputLabel
    ? (focusedNodes.find((n) => matchesLabel(n, inputLabel)) ??
        nodes.find((n) => matchesLabel(n, inputLabel) && /EditText/i.test(n.className)) ??
        nodes.find((n) => matchesLabel(n, inputLabel)) ??
        null)
    : (focusedNodes.find((n) => /EditText/i.test(n.className)) ?? focusedNodes[0] ?? null);
}

/**
 * Verify that the soft keyboard is visible and neither the focused input nor
 * the optional primary CTA is occluded by the IME or pushed above the status bar.
 */
export function assertKeyboardBounds({
  screenHeight,
  ime,
  statusBottom,
  nodes,
  inputLabel,
  ctaLabel,
  requireCta = false,
}) {
  if (!ime || !ime.visible || ime.bottom <= ime.top || ime.top >= screenHeight) {
    throw new Error(
      `Soft keyboard (IME) is not visible (ime=${JSON.stringify(ime)}, screenHeight=${screenHeight}). Ensure hw.keyboard=no in AVD config.`,
    );
  }

  const inputNode = findInputNode(nodes, inputLabel);

  if (!inputNode) {
    throw new Error(
      `Could not find focused input${inputLabel ? ` matching "${inputLabel}"` : ""} in UI hierarchy.`,
    );
  }

  if (inputNode.bounds.bottom > ime.top) {
    throw new Error(
      `Input "${inputLabel || inputNode.contentDesc || inputNode.text}" bottom (${inputNode.bounds.bottom}) is covered by IME top (${ime.top}).`,
    );
  }
  if (inputNode.bounds.top < statusBottom) {
    throw new Error(
      `Input "${inputLabel || inputNode.contentDesc || inputNode.text}" top (${inputNode.bounds.top}) is above status bar bottom (${statusBottom}).`,
    );
  }

  let ctaNode = null;
  if (requireCta || ctaLabel) {
    ctaNode = nodes.find((n) => matchesLabel(n, ctaLabel));
    if (!ctaNode) {
      throw new Error(`Could not find primary CTA "${ctaLabel}" in UI hierarchy.`);
    }
    if (ctaNode.bounds.bottom > ime.top) {
      throw new Error(
        `Primary CTA "${ctaLabel}" bottom (${ctaNode.bounds.bottom}) is covered by IME top (${ime.top}).`,
      );
    }
    if (ctaNode.bounds.top < statusBottom) {
      throw new Error(
        `Primary CTA "${ctaLabel}" top (${ctaNode.bounds.top}) is above status bar bottom (${statusBottom}).`,
      );
    }
  }

  return {
    imeTop: ime.top,
    statusBottom,
    screenHeight,
    inputBounds: inputNode.bounds,
    ctaBounds: ctaNode ? ctaNode.bounds : null,
  };
}

/**
 * Re-read the screen until `check` passes or `timeoutMs` elapses, so the keyboard
 * and any scroll animation can settle. Returns `{ ok, reading, result | error }`
 * for the last reading taken.
 */
export function waitForKeyboardBounds({
  read,
  check,
  now,
  sleep,
  timeoutMs = 10000,
  intervalMs = 500,
}) {
  const deadline = now() + timeoutMs;
  for (;;) {
    const reading = read();
    try {
      return { ok: true, reading, result: check(reading) };
    } catch (error) {
      if (now() >= deadline) return { ok: false, reading, error };
    }
    sleep(intervalMs);
  }
}

function parseCliArgs(argv) {
  const opts = {
    flow: "unknown",
    step: "step",
    input: "",
    cta: "",
    requireCta: false,
    artifactsDir: "artifacts/device-tests",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--flow") opts.flow = argv[++i] ?? opts.flow;
    else if (arg === "--step") opts.step = argv[++i] ?? opts.step;
    else if (arg === "--input") opts.input = argv[++i] ?? "";
    else if (arg === "--cta") opts.cta = argv[++i] ?? "";
    else if (arg === "--require-cta") opts.requireCta = true;
    else if (arg === "--artifacts-dir") opts.artifactsDir = argv[++i] ?? opts.artifactsDir;
  }
  return opts;
}

function adb(args) {
  return execFileSync("adb", args, { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
}

function readScreen() {
  const wmSize = parseWmSize(adb(["shell", "wm", "size"]));
  const displaysDump = adb(["shell", "dumpsys", "window", "displays"]);
  let insets = parseWindowInsets(displaysDump);
  if (!insets.ime) {
    const windowsDump = adb(["shell", "dumpsys", "window", "windows"]);
    insets = parseWindowInsets(`${displaysDump}\n${windowsDump}`);
  }
  const rawXml = adb(["exec-out", "uiautomator", "dump", "/dev/tty"]);
  const xmlStart = rawXml.indexOf("<?xml");
  const xml = xmlStart >= 0 ? rawXml.slice(xmlStart) : rawXml;
  return { wmSize, insets, xml, nodes: parseUiNodes(xml) };
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const outcome = waitForKeyboardBounds({
    read: readScreen,
    check: ({ wmSize, insets, nodes }) =>
      assertKeyboardBounds({
        screenHeight: wmSize.height,
        ime: insets.ime,
        statusBottom: insets.statusBottom,
        nodes,
        inputLabel: opts.input,
        ctaLabel: opts.cta,
        requireCta: opts.requireCta,
      }),
    now: () => Date.now(),
    sleep: sleepSync,
  });

  if (outcome.ok) {
    const { result } = outcome;
    console.log(
      `[check-keyboard-bounds] PASS ${opts.flow}/${opts.step}: imeTop=${result.imeTop} input=${JSON.stringify(result.inputBounds)}${result.ctaBounds ? ` cta=${JSON.stringify(result.ctaBounds)}` : ""}`,
    );
    return;
  }

  const { error: err, reading } = outcome;
  const { wmSize, insets, xml } = reading;
  mkdirSync(opts.artifactsDir, { recursive: true });
  const base = `${opts.flow}-${opts.step}-failure`;
  writeFileSync(join(opts.artifactsDir, `${base}.xml`), xml);
  writeFileSync(
    join(opts.artifactsDir, `${base}.json`),
    JSON.stringify(
      {
        error: err instanceof Error ? err.message : String(err),
        screenHeight: wmSize.height,
        ime: insets.ime,
        statusBottom: insets.statusBottom,
        inputLabel: opts.input,
        ctaLabel: opts.cta,
      },
      null,
      2,
    ),
  );
  console.error(
    `[check-keyboard-bounds] FAIL ${opts.flow}/${opts.step}: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
