import { createHmac, timingSafeEqual } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lintEntry } from "@mool/lint";
import {
  canonicalJson,
  computePayloadSha256,
  normalizeNfcString,
  sha256Hex,
  validateCreditsRegistry,
  validateEntry,
  validateExpertsRegistry,
  validateMoolAcceptAttestedV1,
  type CreditsRegistry,
  type Entry,
  type EntryPayload,
  type Expert,
  type MoolAcceptAttestedV1,
} from "@mool/schema";

export const DEFAULT_BOT_LOGIN = "mool-bot[bot]";
export const DEFAULT_MAX_AGE_MS = 15 * 60_000;
const MAX_SKEW_MS = 2 * 60_000;
const MAX_HEADWORD_LEN = 100;
const HEADWORD_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OFFICIAL = new Set(["cstt", "iitb_hindi_wordnet"]);

export interface IssueComment {
  body?: string | null;
  user?: { login?: string | null } | null;
}
export interface AcceptInput {
  actor: string;
  botLogin?: string;
  issueNumber: number;
  comments: IssueComment[];
  attestSecret: string;
  experts: unknown;
  entry?: unknown;
  entriesDir?: string;
  credits?: unknown;
  requestedWordsText?: string;
  nowMs?: number;
  maxAgeMs?: number;
}
interface AcceptOkBase {
  ok: true;
  envelope: MoolAcceptAttestedV1;
  changedFiles: string[];
  prTitle: string;
  prBody: string;
}
export type AcceptResult =
  | (AcceptOkBase & { action: "accept"; entry: Entry; credits: CreditsRegistry | null })
  | (AcceptOkBase & { action: "accept_new_word"; requestedWordsText: string })
  | {
      ok: false;
      reason: string;
      message: string;
      stale: boolean;
      removeLabel: true;
      comment: string;
    };

type Fail = { ok: false; reason: string; stale?: boolean; message: string };
const fail = (reason: string, message: string, stale = false): Fail => ({
  ok: false,
  reason,
  stale,
  message,
});

export function computeAttestationHmac(
  unsigned: Omit<MoolAcceptAttestedV1, "attestation_hmac">,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`mool-accept-attested-v1:${canonicalJson(unsigned)}`)
    .digest("hex");
}

function safeHexEqual(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a, "hex"), Buffer.from(b, "hex")];
  return x.length === 32 && y.length === 32 && timingSafeEqual(x, y);
}

/**
 * The relay posts comments via `inertJson`, which escapes markdown-active
 * characters (`[`, `]`, `.`, `/`, ...) as `\uXXXX` / `\/` everywhere, including
 * outside JSON strings (e.g. `"senses":[{`). Decode those escapes outside
 * strings so the body parses; escapes inside strings are already valid JSON.
 * Plain JSON never has a backslash outside a string, so this is a no-op for it.
 */
function decodeRelayInert(s: string): string {
  let out = "";
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inStr) {
      out += c;
      if (c === "\\") out += s[++i] ?? "";
      else if (c === '"') inStr = false;
    } else if (c === "\\" && s[i + 1] === "/") {
      out += "/";
      i++;
    } else if (c === "\\" && s[i + 1] === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
      out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16));
      i += 5;
    } else {
      if (c === '"') inStr = true;
      out += c;
    }
  }
  return out;
}

export function checkLabelActor(actor: string, botLogin = DEFAULT_BOT_LOGIN): { ok: true } | Fail {
  if (actor.toLowerCase() !== botLogin.toLowerCase()) {
    return fail("actor", `Label actor must be ${botLogin}`);
  }
  return { ok: true };
}

export function isMeaningChange(base: EntryPayload, next: EntryPayload): boolean {
  if (normalizeNfcString(base.headword) !== normalizeNfcString(next.headword)) return true;
  if (base.senses.length !== next.senses.length) return true;
  for (let i = 0; i < base.senses.length; i++) {
    const s = base.senses[i]!;
    const t = next.senses[i]!;
    if (
      s.sense_id !== t.sense_id ||
      s.pos !== t.pos ||
      normalizeNfcString(s.english_gloss).trim() !== normalizeNfcString(t.english_gloss).trim() ||
      normalizeNfcString(s.formal_hindi.devanagari).trim() !==
        normalizeNfcString(t.formal_hindi.devanagari).trim() ||
      s.alt_formal_hindi.length !== t.alt_formal_hindi.length
    ) {
      return true;
    }
    for (let j = 0; j < s.alt_formal_hindi.length; j++) {
      if (
        normalizeNfcString(s.alt_formal_hindi[j]!.devanagari).trim() !==
        normalizeNfcString(t.alt_formal_hindi[j]!.devanagari).trim()
      ) {
        return true;
      }
    }
  }
  return false;
}

export function verifyAttestedComment(o: {
  actor: string;
  botLogin?: string | undefined;
  issueNumber: number;
  comments: IssueComment[];
  secret: string;
  nowMs: number;
  maxAgeMs?: number | undefined;
}): { ok: true; value: MoolAcceptAttestedV1 } | Fail {
  const actorCheck = checkLabelActor(o.actor, o.botLogin);
  if (!actorCheck.ok) return actorCheck;
  const bot = (o.botLogin ?? DEFAULT_BOT_LOGIN).toLowerCase();
  if (!o.secret) return fail("secret", "Missing RELAY_ATTEST_SECRET");
  const parseJson = (s: string): Record<string, unknown> | null => {
    try {
      const p: unknown = JSON.parse(decodeRelayInert(s));
      return p && typeof p === "object" ? (p as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const raw =
    [...o.comments]
      .reverse()
      .map((c) =>
        c.user?.login?.toLowerCase() === bot && typeof c.body === "string"
          ? parseJson(c.body)
          : null,
      )
      .find((p) => p?.schema === "mool-accept-attested-v1") ?? null;
  if (raw === null) return fail("comment", "No mool-accept-attested-v1 comment from bot");
  const v = validateMoolAcceptAttestedV1(raw);
  if (!v.ok) return fail("schema", `Invalid attestation: ${v.errors.join("; ")}`);
  const { attestation_hmac, ...unsigned } = v.value;
  if (!safeHexEqual(attestation_hmac, computeAttestationHmac(unsigned, o.secret))) {
    return fail("hmac", "Attestation HMAC mismatch");
  }
  if (v.value.issue_number !== o.issueNumber)
    return fail("issue_number", "Attestation issue_number mismatch");
  const age = o.nowMs - Date.parse(v.value.attested_at);
  const maxAgeMs = o.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  if (age > maxAgeMs || age < -MAX_SKEW_MS)
    return fail("expired", "Attestation timestamp outside allowed window");
  return { ok: true, value: v.value };
}

export function checkReviewer(
  expertsRaw: unknown,
  handle: string,
): { ok: true; expert: Expert } | Fail {
  const reg = validateExpertsRegistry(expertsRaw);
  if (!reg.ok) return fail("experts", `Invalid experts.json: ${reg.errors.join("; ")}`);
  const ex = reg.value.experts.find((e) => e.handle === handle);
  if (
    !ex ||
    ex.status !== "active" ||
    (ex.role !== "reviewer" && ex.role !== "admin") ||
    ex.contributor_terms_version !== "v1"
  ) {
    return fail("reviewer", `Reviewer '${handle}' is not authorized`);
  }
  return { ok: true, expert: ex };
}

const formalUnchanged = (a: EntryPayload, b: EntryPayload): boolean =>
  a.senses.length === b.senses.length &&
  a.senses.every(
    (s, i) =>
      s.sense_id === b.senses[i]!.sense_id &&
      normalizeNfcString(s.formal_hindi.devanagari) ===
        normalizeNfcString(b.senses[i]!.formal_hindi.devanagari),
  );

export function buildAcceptedEntry(
  base: Entry,
  env: MoolAcceptAttestedV1,
  nowIso: string,
): { ok: true; entry: Entry } | Fail {
  if (env.accept.action !== "accept") return fail("action", "Expected accept action");
  const a = env.accept;
  if (a.entry_id !== base.entry_id) return fail("entry_id", "entry_id mismatch");
  const prev = base.published_revision;
  if (a.base_revision_id !== prev.revision_id) {
    return fail("stale", "Entry changed since your phone's snapshot; refresh and re-review", true);
  }
  const revNum = prev.revision_number + 1;
  const kept = formalUnchanged(prev.payload, a.patched_payload)
    ? prev.provenance.filter((p) => OFFICIAL.has(p.source_type))
    : [];
  const next: Entry = {
    ...base,
    published_revision: {
      revision_id: sha256Hex(`rev:${base.headword_norm}:${revNum}:${a.feedback_id}`).slice(0, 26),
      revision_number: revNum,
      parent_revision_id: prev.revision_id,
      content_sha256: computePayloadSha256(a.patched_payload),
      licence_spdx: "CC-BY-SA-4.0",
      author_type: "human",
      author_handle: null,
      author_model: null,
      reviewer_handle: env.reviewer_handle,
      self_approval_basis: "reader_feedback",
      review_status: "approved",
      change_summary: "Accepted reader feedback edit.",
      review_notes: null,
      created_at: nowIso,
      reviewed_at: nowIso,
      provenance: [
        { source_type: "reader_feedback", source_ref: a.feedback_id, licence_spdx: "CC-BY-SA-4.0" },
        ...kept,
      ],
      payload: a.patched_payload,
    },
    revision_history: [...base.revision_history, { ...prev, review_status: "superseded" }],
  };
  const v = validateEntry(next);
  if (!v.ok) return fail("schema", `Invalid entry: ${v.errors.join("; ")}`);
  const lint = lintEntry(v.value);
  return lint.ok
    ? { ok: true, entry: v.value }
    : fail("lint", `Lint failed: ${lint.errors.map((x) => x.rule).join(", ")}`);
}

export function updateCreditsRegistry(
  baseRaw: unknown,
  feedbackId: string,
  creditName: string | null,
): CreditsRegistry | null {
  if (creditName === null) return null;
  const reg = validateCreditsRegistry(baseRaw ?? { schema_version: 1, credits: {} });
  if (!reg.ok) throw new Error(`Invalid credits.json: ${reg.errors.join("; ")}`);
  if (feedbackId in reg.value.credits) return reg.value;
  const next = validateCreditsRegistry({
    schema_version: 1,
    credits: { ...reg.value.credits, [feedbackId]: { name: creditName.trim(), status: "active" } },
  });
  if (!next.ok) throw new Error(`Invalid updated credits.json: ${next.errors.join("; ")}`);
  return next.value;
}

export function appendRequestedWord(existingText: string, headword: string): string {
  const clean = normalizeNfcString(headword).trim();
  const lines = existingText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.some((l) => l.toLowerCase() === clean.toLowerCase())) lines.push(clean);
  return `${lines.join("\n")}\n`;
}

function loadEntryFromDir(
  entriesDir: string,
  entryId: string,
): { ok: true; entry: unknown } | Fail {
  let names: string[];
  try {
    names = readdirSync(entriesDir);
  } catch {
    return fail("base_entry", "Entries directory unreadable");
  }
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const path = join(entriesDir, name);
    let raw: unknown;
    try {
      if (!lstatSync(path).isFile()) continue;
      raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
      continue;
    }
    const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    if (rec?.["entry_id"] !== entryId) continue;
    if (`${String(rec["headword_norm"])}.json` !== name) {
      return fail("base_entry", `Entry file name does not match headword_norm: ${name}`);
    }
    return { ok: true, entry: raw };
  }
  return fail("base_entry", `Entry not found: ${entryId}`);
}

export function processAccept(input: AcceptInput): AcceptResult {
  const reject = (f: Fail): AcceptResult => ({
    ok: false,
    reason: f.reason,
    message: f.message,
    stale: Boolean(f.stale),
    removeLabel: true,
    comment: f.message,
  });
  const nowMs = input.nowMs ?? Date.now();
  const ver = verifyAttestedComment({
    actor: input.actor,
    botLogin: input.botLogin,
    issueNumber: input.issueNumber,
    comments: input.comments,
    secret: input.attestSecret,
    nowMs,
    maxAgeMs: input.maxAgeMs,
  });
  if (!ver.ok) return reject(ver);
  const env = ver.value;
  const rev = checkReviewer(input.experts, env.reviewer_handle);
  if (!rev.ok) return reject(rev);
  if (env.accept.action === "accept_new_word") {
    const headword = normalizeNfcString(env.accept.headword).trim();
    if (!headword || headword.length > MAX_HEADWORD_LEN || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(headword))
      return reject(
        fail("headword", "Invalid new-word headword: must be a single line of 1-100 characters"),
      );
    return {
      ok: true,
      action: "accept_new_word",
      envelope: env,
      requestedWordsText: appendRequestedWord(input.requestedWordsText ?? "", headword),
      changedFiles: ["tools/seed/requested-words.txt"],
      prTitle: `feat(data): request word "${headword}"`,
      prBody: `Accepted new-word request (${env.accept.feedback_id}), reviewed by ${env.reviewer_handle}.`,
    };
  }
  let rawEntry = input.entry;
  if (rawEntry === undefined && input.entriesDir) {
    const loaded = loadEntryFromDir(input.entriesDir, env.accept.entry_id);
    if (!loaded.ok) return reject(loaded);
    rawEntry = loaded.entry;
  }
  const base = validateEntry(rawEntry);
  if (!base.ok) return reject(fail("base_entry", `Invalid base entry: ${base.errors.join("; ")}`));
  if (!HEADWORD_SLUG_RE.test(base.value.headword_norm)) {
    return reject(fail("headword", "Invalid entry headword_norm slug"));
  }
  const built = buildAcceptedEntry(base.value, env, new Date(nowMs).toISOString());
  if (!built.ok) return reject(built);
  let credits: CreditsRegistry | null;
  try {
    credits = updateCreditsRegistry(input.credits, env.accept.feedback_id, env.accept.credit_name);
  } catch (err) {
    return reject(fail("credits", err instanceof Error ? err.message : "Invalid credits.json"));
  }
  const ep = `data/entries/${built.entry.headword_norm}.json`;
  return {
    ok: true,
    action: "accept",
    envelope: env,
    entry: built.entry,
    credits,
    changedFiles: credits ? [ep, "data/credits.json"] : [ep],
    prTitle: `feat(data): apply feedback to ${built.entry.headword}`,
    prBody: `Accepted reader feedback (${env.accept.feedback_id}) for ${built.entry.headword}, reviewed by ${env.reviewer_handle}.`,
  };
}

export function main(argv = process.argv.slice(2)): void {
  const [inIdx, outIdx, dirIdx] = [
    argv.indexOf("--input"),
    argv.indexOf("--out"),
    argv.indexOf("--entries-dir"),
  ];
  if (inIdx === -1 || !argv[inIdx + 1]) {
    process.stderr.write(
      "Usage: feedback-accept --input <file.json> [--entries-dir <dir>] [--out <result.json>]\n",
    );
    process.exitCode = 1;
    return;
  }
  const raw = JSON.parse(readFileSync(argv[inIdx + 1]!, "utf8")) as AcceptInput;
  const entriesDir = dirIdx !== -1 && argv[dirIdx + 1] ? argv[dirIdx + 1] : raw.entriesDir;
  const out = processAccept({
    ...raw,
    ...(entriesDir ? { entriesDir } : {}),
    attestSecret: raw.attestSecret || process.env.RELAY_ATTEST_SECRET || "",
    botLogin: raw.botLogin || process.env.MOOL_BOT_LOGIN || DEFAULT_BOT_LOGIN,
  });
  const json = `${JSON.stringify(out, null, 2)}\n`;
  if (outIdx !== -1 && argv[outIdx + 1]) writeFileSync(argv[outIdx + 1]!, json, "utf8");
  else process.stdout.write(json);
  if (!out.ok) process.exitCode = 1;
}
