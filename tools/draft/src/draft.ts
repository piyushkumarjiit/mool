import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lintDraft } from "@mool/lint";
import { computePayloadSha256, normalizeNfc, sha256Hex, type Draft } from "@mool/schema";
import type {
  DraftPipelineOptions,
  DraftProvider,
  DraftProviderResponse,
  DraftRunSummary,
  DraftWordResult,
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
      revision_id: makeId("rev", headwordNorm),
      revision_number: 1,
      parent_revision_id: null,
      content_sha256: computePayloadSha256(payload),
      licence_spdx: "CC-BY-SA-4.0",
      author_type: "ai_seed",
      author_handle: null,
      author_model: res.authorModel,
      reviewer_handle: null,
      self_approval_basis: null,
      review_status: "draft",
      change_summary: "Initial AI seed draft.",
      review_notes: null,
      created_at: createdAt,
      reviewed_at: null,
      provenance: [
        { source_type: "ai_seed", source_ref: res.authorModel, licence_spdx: "CC-BY-SA-4.0" },
      ],
      payload,
    },
    draft_meta: {
      draft_confidence: res.draftConfidence,
      reviewer_flag: res.reviewerFlag,
      lint_warnings: [],
      needs_second_opinion: false,
    },
  };
}

export async function draftWord(
  seed: SeedInput,
  provider: DraftProvider,
  options: Pick<DraftPipelineOptions, "maxRetries" | "now"> = {},
): Promise<
  { ok: true; draft: Draft; attempts: number } | { ok: false; errors: string[]; attempts: number }
> {
  const maxAttempts = 1 + Math.max(0, options.maxRetries ?? 2);
  const now = options.now ?? (() => new Date().toISOString());
  let lintErrors: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await provider.generate({ headword: seed.headword, attempt, lintErrors });
    const draft = buildDraft(seed, response, now());
    const lint = lintDraft(draft);
    if (lint.ok) {
      draft.draft_meta.lint_warnings = lint.warnings.map(
        (w) => `${w.rule}: ${w.path}: ${w.message}`,
      );
      return { ok: true, draft, attempts: attempt };
    }
    lintErrors = lint.errors.map((e) => `${e.rule}: ${e.path}: ${e.message}`);
  }
  return { ok: false, errors: lintErrors, attempts: maxAttempts };
}

export function parseSeedContent(raw: string): SeedInput[] {
  const seeds: SeedInput[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("{")) {
      const parsed = JSON.parse(line) as SeedInput;
      if (parsed.headword?.trim()) seeds.push(parsed);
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
  if (!dryRun) mkdirSync(options.outDir, { recursive: true });

  const results: DraftWordResult[] = [];
  let created = 0,
    skipped = 0,
    dryRunCount = 0,
    failed = 0;

  for (const seed of seeds) {
    const headwordNorm = normalizeHeadword(seed.headword);
    const outPath = join(options.outDir, `${headwordNorm}.json`);
    const base = { headword: seed.headword, headwordNorm, outPath };
    if (existsSync(outPath)) {
      skipped++;
      results.push({ ...base, status: "skipped", attempts: 0 });
      continue;
    }

    const res = await draftWord(seed, provider, options);
    if (!res.ok) {
      failed++;
      results.push({ ...base, status: "failed", attempts: res.attempts, errors: res.errors });
      continue;
    }
    if (dryRun) {
      dryRunCount++;
      results.push({ ...base, status: "dry_run", attempts: res.attempts, draft: res.draft });
      continue;
    }

    writeFileSync(outPath, `${JSON.stringify(res.draft, null, 2)}\n`, "utf8");
    created++;
    results.push({ ...base, status: "created", attempts: res.attempts, draft: res.draft });
  }

  return { total: seeds.length, created, skipped, dryRun: dryRunCount, failed, results };
}
