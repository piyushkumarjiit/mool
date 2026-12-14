import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lintDraft, lintEntry } from "@mool/lint";
import {
  computePayloadSha256,
  normalizeNfc,
  sha256Hex,
  validateEntry,
  type Draft,
  type Entry,
  type ProvenanceItem,
} from "@mool/schema";
import {
  buildAttestationNote,
  buildProvenance,
  buildUnattestedRecords,
  checkAttestation,
  countAttestation,
  formatEntryChangeSummary,
} from "./attestation.js";
import { ProviderResponseError, QuotaExceededError } from "./provider.js";
import type {
  AttestationCounts,
  AttestationMatch,
  DraftPipelineOptions,
  DraftProvider,
  DraftProviderRequest,
  DraftProviderResponse,
  DraftRunSummary,
  DraftWordResult,
  EntryReviewSignal,
  SeedInput,
  UnattestedRecord,
  UsageRecord,
} from "./types.js";

export function normalizeHeadword(headword: string): string {
  return (
    headword
      .normalize("NFC")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "entry"
  );
}

const makeId = (prefix: string, norm: string) =>
  sha256Hex(`${prefix}:${norm}`).slice(0, 26).toUpperCase();

function buildRevisionBase(
  headwordNorm: string,
  res: DraftProviderResponse,
  payload: Entry["published_revision"]["payload"],
  createdAt: string,
  provenance?: ProvenanceItem[],
) {
  return {
    revision_id: makeId("rev", headwordNorm),
    revision_number: 1,
    parent_revision_id: null,
    content_sha256: computePayloadSha256(payload),
    licence_spdx: "CC-BY-SA-4.0",
    author_type: "ai_seed" as const,
    author_handle: null,
    author_model: res.authorModel,
    reviewer_handle: null,
    self_approval_basis: null,
    review_notes: null,
    created_at: createdAt,
    reviewed_at: null,
    provenance: provenance ?? [
      {
        source_type: "ai_seed" as const,
        source_ref: res.authorModel,
        licence_spdx: "CC-BY-SA-4.0",
      },
    ],
    payload,
  };
}

export function buildDraft(
  seed: SeedInput,
  res: DraftProviderResponse,
  createdAt: string,
  provenance?: ProvenanceItem[],
): Draft {
  const headword = seed.headword.normalize("NFC").trim();
  const headwordNorm = normalizeHeadword(headword);
  const payload = normalizeNfc({ ...res.payload, headword });
  return {
    schema_version: 1,
    entry_id: makeId("entry", headwordNorm),
    headword,
    headword_norm: headwordNorm,
    tier: seed.tier ?? 1,
    freq_rank: seed.freq_rank ?? null,
    draft_revision: {
      ...buildRevisionBase(headwordNorm, res, payload, createdAt, provenance),
      review_status: "draft",
      change_summary: "Initial AI seed draft.",
    },
    draft_meta: {
      draft_confidence: res.draftConfidence,
      reviewer_flag: res.reviewerFlag,
      lint_warnings: [],
      needs_second_opinion: false,
    },
  };
}

export function buildEntry(
  seed: SeedInput,
  res: DraftProviderResponse,
  createdAt: string,
  provenance?: ProvenanceItem[],
  changeSummary = "Initial AI-drafted seed entry (lint-verified, unreviewed).",
): Entry {
  const headword = seed.headword.normalize("NFC").trim();
  const headwordNorm = normalizeHeadword(headword);
  const payload = normalizeNfc({ ...res.payload, headword });
  return {
    schema_version: 1,
    entry_id: makeId("entry", headwordNorm),
    headword,
    headword_norm: headwordNorm,
    tier: seed.tier ?? 1,
    freq_rank: seed.freq_rank ?? null,
    is_archived: false,
    published_revision: {
      ...buildRevisionBase(headwordNorm, res, payload, createdAt, provenance),
      review_status: "ai_draft",
      change_summary: changeSummary,
    },
    revision_history: [],
  };
}

type DraftWordOutcome =
  | {
      ok: true;
      draft?: Draft;
      entry?: Entry;
      review?: EntryReviewSignal;
      attestation?: AttestationMatch;
      unattestedRecords?: UnattestedRecord[];
      usageRecords?: UsageRecord[];
      attempts: number;
    }
  | {
      ok: false;
      errors: string[];
      usageRecords?: UsageRecord[];
      attempts: number;
      quotaExceeded?: boolean;
    };

export async function draftWord(
  seed: SeedInput,
  provider: DraftProvider,
  options: Pick<
    DraftPipelineOptions,
    "mode" | "maxRetries" | "now" | "hints" | "officialHints" | "attestationRetry" | "verbose"
  > = {},
): Promise<DraftWordOutcome> {
  const retries = options.maxRetries ?? 2;
  if (!Number.isInteger(retries) || retries < 0) {
    throw new Error(`Invalid maxRetries: ${String(retries)}`);
  }
  const mode = options.mode ?? "draft";
  const maxAttempts = 1 + retries;
  const now = options.now ?? (() => new Date().toISOString());
  const headwordNorm = normalizeHeadword(seed.headword);
  const hintKey = seed.headword.normalize("NFC").trim().toLowerCase();
  const kaikkiHint = options.hints?.get(hintKey);
  const officialHint = options.officialHints?.get(hintKey);
  let lintErrors: string[] = [];
  const usageRecords: UsageRecord[] = [];
  const recordUsage = (res: Pick<DraftProviderResponse, "ms" | "usage">, attemptNo: number) => {
    if (res.ms !== undefined || res.usage !== undefined) {
      usageRecords.push({
        headword: seed.headword,
        attempt: attemptNo,
        ms: res.ms ?? 0,
        ...(res.usage ? { usage: res.usage } : {}),
      });
    }
  };

  const buildAndCheck = (res: DraftProviderResponse) => {
    const createdAt = now();
    const att = options.officialHints ? checkAttestation(res.payload, officialHint) : undefined;
    const prov =
      kaikkiHint || officialHint || att
        ? buildProvenance(headwordNorm, res.authorModel, att, kaikkiHint, officialHint)
        : undefined;
    const fmt = (list: Array<{ rule: string; path: string; message: string }>) =>
      list.map((e) => `${e.rule}: ${e.path}: ${e.message}`);
    if (mode === "entry") {
      const entry = buildEntry(seed, res, createdAt, prov, formatEntryChangeSummary(att));
      const schema = validateEntry(entry);
      if (!schema.ok) return { ok: false as const, errors: schema.errors };
      const lint = lintEntry(entry);
      if (!lint.ok) return { ok: false as const, errors: fmt(lint.errors) };
      const warnings = fmt(lint.warnings);
      const { reviewerFlag: flag, draftConfidence: confidence } = res;
      const review =
        flag !== null || confidence === "low" || warnings.length
          ? { flag, confidence, warnings }
          : undefined;
      return { ok: true as const, entry, att, review };
    }
    const draft = buildDraft(seed, res, createdAt, prov);
    const lint = lintDraft(draft);
    if (!lint.ok) return { ok: false as const, errors: fmt(lint.errors) };
    draft.draft_meta.lint_warnings = fmt(lint.warnings);
    if (att?.unattestedSenses.length) {
      const prior = draft.draft_meta.reviewer_flag;
      draft.draft_meta.reviewer_flag = prior
        ? `${prior}; unattested_formal_hindi`
        : "unattested_formal_hindi";
      draft.draft_meta.lint_warnings.push(
        `attestation: ${att.unattestedSenses.map((u) => u.senseId).join(",")} unattested in CSTT/IITB Hindi WordNet`,
      );
    }
    return { ok: true as const, draft, att, review: undefined };
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const req: DraftProviderRequest = {
        headword: seed.headword,
        attempt,
        lintErrors,
        ...(kaikkiHint ? { kaikkiHint } : {}),
        ...(officialHint ? { officialHint } : {}),
      };
      const generated = await provider.generate(req);
      recordUsage(generated, attempt);
      let checked = buildAndCheck(generated);
      if (!checked.ok) {
        if (options.verbose && attempt < maxAttempts) {
          console.error(
            `retry ${seed.headword} (attempt ${attempt}/${maxAttempts}): ${checked.errors.join("; ")}`,
          );
        }
        lintErrors = checked.errors;
        continue;
      }
      const sense1 = (
        checked.entry?.published_revision.payload ?? checked.draft?.draft_revision.payload
      )?.senses[0];
      const sense1Unattested = Boolean(
        sense1 && checked.att?.unattestedSenses.some((u) => u.senseId === sense1.sense_id),
      );
      let usedAttempts = attempt;
      if (
        options.attestationRetry !== false &&
        officialHint?.candidates.length &&
        sense1 &&
        sense1Unattested
      ) {
        usedAttempts++;
        try {
          const retryNote = buildAttestationNote(
            sense1.sense_id,
            sense1.formal_hindi.devanagari,
            officialHint,
          );
          const retryRes = await provider.generate({
            ...req,
            attempt: usedAttempts,
            lintErrors: [],
            attestationNote: retryNote,
          });
          recordUsage(retryRes, usedAttempts);
          const retryChecked = buildAndCheck(retryRes);
          if (retryChecked.ok) checked = retryChecked;
        } catch (err) {
          if (err instanceof QuotaExceededError) throw err;
          if (err instanceof ProviderResponseError) recordUsage(err, usedAttempts);
          // Keep the lint-clean first result if optional attestation retry fails.
        }
      }
      const unattestedRecords = checked.att
        ? buildUnattestedRecords(seed, headwordNorm, checked.att)
        : undefined;
      return {
        ok: true,
        attempts: usedAttempts,
        ...(checked.draft ? { draft: checked.draft } : {}),
        ...(checked.entry ? { entry: checked.entry } : {}),
        ...(checked.review ? { review: checked.review } : {}),
        ...(checked.att ? { attestation: checked.att } : {}),
        ...(unattestedRecords ? { unattestedRecords } : {}),
        ...(usageRecords.length ? { usageRecords } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof QuotaExceededError) {
        return {
          ok: false,
          errors: [msg],
          ...(usageRecords.length ? { usageRecords } : {}),
          attempts: attempt,
          quotaExceeded: true,
        };
      }
      if (err instanceof ProviderResponseError) recordUsage(err, attempt);
      if (options.verbose && attempt < maxAttempts) {
        console.error(`retry ${seed.headword} (attempt ${attempt}/${maxAttempts}): ${msg}`);
      }
      lintErrors = [msg];
    }
  }
  return {
    ok: false,
    errors: lintErrors,
    ...(usageRecords.length ? { usageRecords } : {}),
    attempts: maxAttempts,
  };
}

export function parseSeedContent(raw: string): SeedInput[] {
  const seeds: SeedInput[] = [];
  const lines = raw.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("{")) {
      const lineNo = idx + 1;
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (typeof parsed["headword"] !== "string" || !parsed["headword"].trim()) {
        throw new Error(`Invalid seed headword on line ${lineNo}`);
      }
      const tier = parsed["tier"];
      if (tier !== undefined && tier !== 1 && tier !== 2) {
        throw new Error(`Invalid seed tier on line ${lineNo}: expected 1 or 2`);
      }
      const freqRank = parsed["freq_rank"];
      if (
        freqRank !== undefined &&
        freqRank !== null &&
        (typeof freqRank !== "number" || !Number.isInteger(freqRank) || freqRank < 1)
      ) {
        throw new Error(
          `Invalid seed freq_rank on line ${lineNo}: expected positive integer or null`,
        );
      }
      seeds.push(parsed as unknown as SeedInput);
    } else {
      seeds.push({ headword: line, tier: 1, freq_rank: null });
    }
  }
  return seeds;
}

export async function runDraftPipeline(
  seeds: SeedInput[],
  provider: DraftProvider,
  options: DraftPipelineOptions,
): Promise<DraftRunSummary> {
  const dryRun = options.dryRun ?? false;
  const concurrency = options.concurrency ?? 5;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) {
    throw new Error(`Invalid concurrency: ${String(concurrency)} (expected integer 1..10)`);
  }
  if (!dryRun) mkdirSync(options.outDir, { recursive: true });

  const results = new Array<DraftWordResult>(seeds.length);
  let nextIdx = 0;
  const claimed = new Set<string>();
  let aborted: string | undefined;

  const worker = async () => {
    while (aborted === undefined) {
      const idx = nextIdx++;
      if (idx >= seeds.length) break;
      const seed = seeds[idx]!;
      const headwordNorm = normalizeHeadword(seed.headword);
      const outPath = join(options.outDir, `${headwordNorm}.json`);
      const base = { headword: seed.headword, headwordNorm, outPath };
      if (claimed.has(headwordNorm) || existsSync(outPath)) {
        results[idx] = { ...base, status: "skipped", attempts: 0 };
        continue;
      }
      claimed.add(headwordNorm);

      const res = await draftWord(seed, provider, options);
      if (!res.ok) {
        results[idx] = {
          ...base,
          status: "failed",
          attempts: res.attempts,
          errors: res.errors,
          ...(res.usageRecords ? { usageRecords: res.usageRecords } : {}),
        };
        if (res.quotaExceeded) aborted ??= res.errors[0] ?? "quota exceeded";
        continue;
      }
      const extra = {
        ...(res.draft ? { draft: res.draft } : {}),
        ...(res.entry ? { entry: res.entry } : {}),
        ...(res.review ? { review: res.review } : {}),
        ...(res.attestation ? { attestation: res.attestation } : {}),
        ...(res.unattestedRecords ? { unattestedRecords: res.unattestedRecords } : {}),
        ...(res.usageRecords ? { usageRecords: res.usageRecords } : {}),
      };
      if (dryRun) {
        results[idx] = { ...base, status: "dry_run", attempts: res.attempts, ...extra };
        continue;
      }

      writeFileSync(outPath, `${JSON.stringify(res.entry ?? res.draft, null, 2)}\n`, "utf8");
      results[idx] = { ...base, status: "created", attempts: res.attempts, ...extra };
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, seeds.length || 1) }, worker));
  if (aborted !== undefined) {
    for (let idx = 0; idx < seeds.length; idx++) {
      if (results[idx]) continue;
      const seed = seeds[idx]!;
      const headwordNorm = normalizeHeadword(seed.headword);
      results[idx] = {
        headword: seed.headword,
        headwordNorm,
        outPath: join(options.outDir, `${headwordNorm}.json`),
        status: "failed",
        attempts: 0,
        errors: [`not attempted: ${aborted}`],
      };
    }
  }

  let created = 0,
    skipped = 0,
    dryRunCount = 0,
    failed = 0;
  const flagged = results.filter((r) => r.review).length;
  const counts: AttestationCounts = {
    both: 0,
    csttOnly: 0,
    hwnOnly: 0,
    unattestedWithCandidates: 0,
    unattestedNoCandidates: 0,
  };
  const unattested: UnattestedRecord[] = [];
  const usage: UsageRecord[] = [];
  for (const r of results) {
    if (r.status === "created") created++;
    else if (r.status === "skipped") skipped++;
    else if (r.status === "dry_run") dryRunCount++;
    else failed++;
    if (r.attestation) countAttestation(counts, r.attestation);
    if (r.unattestedRecords?.length) unattested.push(...r.unattestedRecords);
    if (r.usageRecords?.length) usage.push(...r.usageRecords);
  }
  return {
    total: seeds.length,
    created,
    skipped,
    dryRun: dryRunCount,
    failed,
    flagged,
    ...(options.officialHints ? { attestation: counts, unattested } : {}),
    ...(usage.length ? { usage } : {}),
    ...(aborted !== undefined ? { aborted } : {}),
    results,
  };
}
