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
} from "@mool/schema";
import type {
  DraftPipelineOptions,
  DraftProvider,
  DraftProviderResponse,
  DraftRunSummary,
  DraftWordResult,
  EntryReviewSignal,
  SeedInput,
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
    provenance: [
      {
        source_type: "ai_seed" as const,
        source_ref: res.authorModel,
        licence_spdx: "CC-BY-SA-4.0",
      },
    ],
    payload,
  };
}

export function buildDraft(seed: SeedInput, res: DraftProviderResponse, createdAt: string): Draft {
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
      ...buildRevisionBase(headwordNorm, res, payload, createdAt),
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

export function buildEntry(seed: SeedInput, res: DraftProviderResponse, createdAt: string): Entry {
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
      ...buildRevisionBase(headwordNorm, res, payload, createdAt),
      review_status: "ai_draft",
      change_summary: "Initial AI-drafted seed entry (lint-verified, unreviewed).",
    },
    revision_history: [],
  };
}

export async function draftWord(
  seed: SeedInput,
  provider: DraftProvider,
  options: Pick<DraftPipelineOptions, "mode" | "maxRetries" | "now"> = {},
): Promise<
  | { ok: true; draft?: Draft; entry?: Entry; review?: EntryReviewSignal; attempts: number }
  | { ok: false; errors: string[]; attempts: number }
> {
  const retries = options.maxRetries ?? 2;
  if (!Number.isInteger(retries) || retries < 0) {
    throw new Error(`Invalid maxRetries: ${String(retries)}`);
  }
  const mode = options.mode ?? "draft";
  const maxAttempts = 1 + retries;
  const now = options.now ?? (() => new Date().toISOString());
  let lintErrors: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await provider.generate({ headword: seed.headword, attempt, lintErrors });
      if (mode === "entry") {
        const entry = buildEntry(seed, response, now());
        const schema = validateEntry(entry);
        if (!schema.ok) {
          lintErrors = schema.errors;
          continue;
        }
        const lint = lintEntry(entry);
        if (lint.ok) {
          const warnings = lint.warnings.map((w) => `${w.rule}: ${w.path}: ${w.message}`);
          const { reviewerFlag: flag, draftConfidence: confidence } = response;
          const flagged = flag !== null || confidence === "low" || warnings.length > 0;
          const review = flagged ? { flag, confidence, warnings } : undefined;
          return { ok: true, entry, attempts: attempt, ...(review ? { review } : {}) };
        }
        lintErrors = lint.errors.map((e) => `${e.rule}: ${e.path}: ${e.message}`);
        continue;
      }
      const draft = buildDraft(seed, response, now());
      const lint = lintDraft(draft);
      if (lint.ok) {
        draft.draft_meta.lint_warnings = lint.warnings.map(
          (w) => `${w.rule}: ${w.path}: ${w.message}`,
        );
        return { ok: true, draft, attempts: attempt };
      }
      lintErrors = lint.errors.map((e) => `${e.rule}: ${e.path}: ${e.message}`);
    } catch (err) {
      lintErrors = [err instanceof Error ? err.message : String(err)];
    }
  }
  return { ok: false, errors: lintErrors, attempts: maxAttempts };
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

  const worker = async () => {
    while (true) {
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
        results[idx] = { ...base, status: "failed", attempts: res.attempts, errors: res.errors };
        continue;
      }
      const extra = {
        ...(res.draft ? { draft: res.draft } : {}),
        ...(res.entry ? { entry: res.entry } : {}),
        ...(res.review ? { review: res.review } : {}),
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

  let created = 0,
    skipped = 0,
    dryRunCount = 0,
    failed = 0;
  const flagged = results.filter((r) => r.review).length;
  for (const r of results) {
    if (r.status === "created") created++;
    else if (r.status === "skipped") skipped++;
    else if (r.status === "dry_run") dryRunCount++;
    else failed++;
  }
  return { total: seeds.length, created, skipped, dryRun: dryRunCount, failed, flagged, results };
}
