import { readFileSync, writeFileSync } from "node:fs";
import type { CreditsRegistry, Entry, MoolAcceptAttestedV1 } from "@mool/schema";
import {
  appendRequestedWord,
  DEFAULT_BOT_LOGIN,
  isMeaningChange,
  processAccept,
  updateCreditsRegistry,
  type IssueComment,
} from "./accept.js";

export type BatchPolicy = "daily_all" | "daily_per_reviewer" | "per_reviewer_session" | "immediate";

export const DEFAULT_BATCH_POLICY: BatchPolicy = "daily_all";
export const DEFAULT_MAX_ENTRIES_PER_PR = 50;
export const DEFAULT_BATCH_MAX_AGE_MS = 48 * 60 * 60_000;
export const DEFAULT_SESSION_GAP_MS = 30 * 60_000;

export interface BatchIssueInput {
  issueNumber: number;
  actor?: string;
  comments: IssueComment[];
  entry?: unknown;
  sessionId?: string;
}

export interface BatchInput {
  actor?: string;
  botLogin?: string;
  attestSecret: string;
  experts: unknown;
  entriesDir?: string;
  credits?: unknown;
  requestedWordsText?: string;
  items: BatchIssueInput[];
  policy?: BatchPolicy;
  maxEntriesPerPr?: number;
  maxAgeMs?: number;
  splitMeaningChanges?: boolean;
  sessionGapMs?: number;
  nowMs?: number;
}

export interface BatchRejectedItem {
  issueNumber: number;
  reason: string;
  message: string;
  stale: boolean;
  removeLabel: true;
  comment: string;
}

export interface BatchPrEntry {
  path: string;
  entry: Entry;
}

export interface BatchPr {
  issueNumbers: number[];
  entries: BatchPrEntry[];
  credits: CreditsRegistry | null;
  requestedWordsText: string | null;
  changedFiles: string[];
  needsSecondExpert: boolean;
  autoMerge: boolean;
  labels: string[];
  prTitle: string;
  prBody: string;
}

export interface BatchResult {
  ok: true;
  policy: BatchPolicy;
  prs: BatchPr[];
  rejected: BatchRejectedItem[];
}

interface AcceptedItem {
  issueNumber: number;
  sessionId?: string;
  envelope: MoolAcceptAttestedV1;
  attestedAtMs: number;
  kind: "accept" | "accept_new_word";
  entryPath?: string;
  entry?: Entry;
  meaningChange: boolean;
  headword: string;
  creditName: string | null;
  feedbackId: string;
  reviewerHandle: string;
}

function rejectItem(
  issueNumber: number,
  reason: string,
  message: string,
  stale = false,
): BatchRejectedItem {
  return {
    issueNumber,
    reason,
    message,
    stale,
    removeLabel: true,
    comment: message,
  };
}

function assignSessionKeys(items: AcceptedItem[], sessionGapMs: number): Map<number, string> {
  const keys = new Map<number, string>();
  const byDevice = new Map<string, AcceptedItem[]>();
  for (const item of items) {
    if (item.sessionId) {
      keys.set(item.issueNumber, `${item.reviewerHandle}:${item.sessionId}`);
      continue;
    }
    const devKey = `${item.reviewerHandle}:${item.envelope.reviewer_device_id}`;
    const list = byDevice.get(devKey) ?? [];
    list.push(item);
    byDevice.set(devKey, list);
  }
  for (const [devKey, list] of byDevice) {
    list.sort((a, b) => a.attestedAtMs - b.attestedAtMs || a.issueNumber - b.issueNumber);
    let sessionIdx = 0;
    let prevMs = list[0]!.attestedAtMs;
    for (const item of list) {
      if (item.attestedAtMs - prevMs > sessionGapMs) {
        sessionIdx++;
      }
      keys.set(item.issueNumber, `${devKey}:s${sessionIdx}`);
      prevMs = item.attestedAtMs;
    }
  }
  return keys;
}

function partitionBuckets(
  items: AcceptedItem[],
  policy: BatchPolicy,
  sessionGapMs: number,
  splitMeaningChanges: boolean,
): AcceptedItem[][] {
  const sessionKeys =
    policy === "per_reviewer_session" ? assignSessionKeys(items, sessionGapMs) : null;
  const buckets = new Map<string, AcceptedItem[]>();
  for (const item of items) {
    let baseKey: string;
    switch (policy) {
      case "daily_all":
        baseKey = "all";
        break;
      case "daily_per_reviewer":
        baseKey = `${item.reviewerHandle}:${item.envelope.attested_at.slice(0, 10)}`;
        break;
      case "per_reviewer_session":
        baseKey = sessionKeys!.get(item.issueNumber)!;
        break;
      case "immediate":
        baseKey = `issue:${item.issueNumber}`;
        break;
    }
    const key = splitMeaningChanges
      ? `${baseKey}:${item.meaningChange ? "meaning" : "non"}`
      : baseKey;
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }
  return [...buckets.values()];
}

function chunkByMaxEntries(bucket: AcceptedItem[], maxEntriesPerPr: number): AcceptedItem[][] {
  const chunks: AcceptedItem[][] = [];
  let current: AcceptedItem[] = [];
  let entryCount = 0;
  for (const item of bucket) {
    const addsEntry = item.kind === "accept" ? 1 : 0;
    if (current.length > 0 && entryCount + addsEntry > maxEntriesPerPr) {
      chunks.push(current);
      current = [];
      entryCount = 0;
    }
    current.push(item);
    entryCount += addsEntry;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function buildPrFromChunk(chunk: AcceptedItem[], input: BatchInput): BatchPr {
  const issueNumbers = [...new Set(chunk.map((i) => i.issueNumber))].sort((a, b) => a - b);
  const entries: BatchPrEntry[] = [];
  let currentCredits: unknown = input.credits ?? { schema_version: 1, credits: {} };
  let creditsChanged = false;
  let currentWords: string | null = null;
  let needsSecondExpert = false;

  for (const item of chunk) {
    if (item.kind === "accept" && item.entry && item.entryPath) {
      entries.push({ path: item.entryPath, entry: item.entry });
      if (item.meaningChange) needsSecondExpert = true;
      if (item.creditName !== null) {
        const updated = updateCreditsRegistry(currentCredits, item.feedbackId, item.creditName);
        if (updated) {
          currentCredits = updated;
          creditsChanged = true;
        }
      }
    } else if (item.kind === "accept_new_word") {
      currentWords = appendRequestedWord(
        currentWords ?? input.requestedWordsText ?? "",
        item.headword,
      );
    }
  }

  const credits = creditsChanged ? (currentCredits as CreditsRegistry) : null;
  const changedFiles = [
    ...entries.map((e) => e.path),
    ...(credits ? ["data/credits.json"] : []),
    ...(currentWords !== null ? ["tools/seed/requested-words.txt"] : []),
  ];

  const autoMerge = !needsSecondExpert;
  const labels = needsSecondExpert ? ["needs-second-expert"] : [];

  let prTitle: string;
  if (chunk.length === 1) {
    const only = chunk[0]!;
    prTitle =
      only.kind === "accept_new_word"
        ? `feat(data): request word "${only.headword}"`
        : `feat(data): apply feedback to ${only.headword}`;
  } else {
    prTitle = `feat(data): apply feedback batch (${issueNumbers.length} issues)`;
  }

  const lines = [
    `Accepted reader feedback (${issueNumbers.length} issue${issueNumbers.length === 1 ? "" : "s"}):`,
    ...chunk.map((item) =>
      item.kind === "accept_new_word"
        ? `- #${item.issueNumber}: new word "${item.headword}" (${item.feedbackId}), reviewed by ${item.reviewerHandle}`
        : `- #${item.issueNumber}: ${item.headword} (${item.feedbackId}), reviewed by ${item.reviewerHandle}${item.meaningChange ? " [meaning change]" : ""}`,
    ),
  ];
  if (needsSecondExpert) {
    lines.push(
      "",
      "Hold: includes meaning-changing edit(s); requires second expert/admin approval.",
    );
  }
  lines.push("", `<!-- mool-batch-issues: ${issueNumbers.join(",")} -->`);

  return {
    issueNumbers,
    entries,
    credits,
    requestedWordsText: currentWords,
    changedFiles,
    needsSecondExpert,
    autoMerge,
    labels,
    prTitle,
    prBody: lines.join("\n"),
  };
}

/** Process a batch of accepted feedback issues into partitioned, isolated PR payloads. */
export function processBatch(input: BatchInput): BatchResult {
  const policy = input.policy ?? DEFAULT_BATCH_POLICY;
  const maxEntriesPerPr = Math.max(
    1,
    Math.min(50, input.maxEntriesPerPr ?? DEFAULT_MAX_ENTRIES_PER_PR),
  );
  const maxAgeMs = input.maxAgeMs ?? DEFAULT_BATCH_MAX_AGE_MS;
  const splitMeaningChanges = input.splitMeaningChanges ?? false;
  const sessionGapMs = input.sessionGapMs ?? DEFAULT_SESSION_GAP_MS;
  const nowMs = input.nowMs ?? Date.now();
  const botLogin = input.botLogin ?? DEFAULT_BOT_LOGIN;

  const accepted: AcceptedItem[] = [];
  const rejected: BatchRejectedItem[] = [];

  for (const item of input.items) {
    const res = processAccept({
      actor: item.actor ?? input.actor ?? botLogin,
      botLogin,
      issueNumber: item.issueNumber,
      comments: item.comments,
      attestSecret: input.attestSecret,
      experts: input.experts,
      entry: item.entry,
      ...(input.entriesDir !== undefined ? { entriesDir: input.entriesDir } : {}),
      credits: input.credits,
      ...(input.requestedWordsText !== undefined
        ? { requestedWordsText: input.requestedWordsText }
        : {}),
      nowMs,
      maxAgeMs,
    });
    if (!res.ok) {
      rejected.push(rejectItem(item.issueNumber, res.reason, res.message, res.stale));
      continue;
    }
    if (res.action === "accept") {
      const prevPayload = res.entry.revision_history.at(-1)?.payload;
      const meaningChange = prevPayload
        ? isMeaningChange(prevPayload, res.entry.published_revision.payload)
        : false;
      accepted.push({
        issueNumber: item.issueNumber,
        ...(item.sessionId ? { sessionId: item.sessionId } : {}),
        envelope: res.envelope,
        attestedAtMs: Date.parse(res.envelope.attested_at),
        kind: "accept",
        entryPath: res.changedFiles[0]!,
        entry: res.entry,
        meaningChange,
        headword: res.entry.headword,
        creditName: res.envelope.accept.credit_name,
        feedbackId: res.envelope.accept.feedback_id,
        reviewerHandle: res.envelope.reviewer_handle,
      });
    } else if (res.envelope.accept.action === "accept_new_word") {
      accepted.push({
        issueNumber: item.issueNumber,
        ...(item.sessionId ? { sessionId: item.sessionId } : {}),
        envelope: res.envelope,
        attestedAtMs: Date.parse(res.envelope.attested_at),
        kind: "accept_new_word",
        meaningChange: false,
        headword: res.envelope.accept.headword.trim(),
        creditName: res.envelope.accept.credit_name,
        feedbackId: res.envelope.accept.feedback_id,
        reviewerHandle: res.envelope.reviewer_handle,
      });
    }
  }

  accepted.sort((a, b) => a.attestedAtMs - b.attestedAtMs || a.issueNumber - b.issueNumber);

  const claimedEntryIds = new Set<string>();
  const nonConflicting: AcceptedItem[] = [];
  for (const item of accepted) {
    if (item.kind === "accept" && item.entry) {
      if (claimedEntryIds.has(item.entry.entry_id)) {
        rejected.push(
          rejectItem(
            item.issueNumber,
            "conflict",
            `Entry '${item.entry.headword_norm}' already modified by an earlier item in this batch`,
            true,
          ),
        );
        continue;
      }
      claimedEntryIds.add(item.entry.entry_id);
    }
    nonConflicting.push(item);
  }

  const buckets = partitionBuckets(nonConflicting, policy, sessionGapMs, splitMeaningChanges);
  const prs: BatchPr[] = [];
  for (const bucket of buckets) {
    for (const chunk of chunkByMaxEntries(bucket, maxEntriesPerPr)) {
      prs.push(buildPrFromChunk(chunk, input));
    }
  }

  return { ok: true, policy, prs, rejected };
}

export function mainBatch(argv = process.argv.slice(2)): void {
  const [inIdx, outIdx, dirIdx] = [
    argv.indexOf("--input"),
    argv.indexOf("--out"),
    argv.indexOf("--entries-dir"),
  ];
  if (inIdx === -1 || !argv[inIdx + 1]) {
    process.stderr.write(
      "Usage: feedback-accept --batch --input <file.json> [--entries-dir <dir>] [--out <result.json>]\n",
    );
    process.exitCode = 1;
    return;
  }
  const raw = JSON.parse(readFileSync(argv[inIdx + 1]!, "utf8")) as BatchInput;
  const entriesDir = dirIdx !== -1 && argv[dirIdx + 1] ? argv[dirIdx + 1] : raw.entriesDir;
  const out = processBatch({
    ...raw,
    ...(entriesDir ? { entriesDir } : {}),
    attestSecret: raw.attestSecret || process.env.RELAY_ATTEST_SECRET || "",
    botLogin: raw.botLogin || process.env.MOOL_BOT_LOGIN || DEFAULT_BOT_LOGIN,
  });
  const json = `${JSON.stringify(out, null, 2)}\n`;
  if (outIdx !== -1 && argv[outIdx + 1]) writeFileSync(argv[outIdx + 1]!, json, "utf8");
  else process.stdout.write(json);
}
