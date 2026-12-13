import type { Draft, DraftConfidence, Entry, EntryPayload } from "@mool/schema";

export type DraftMode = "draft" | "entry";
export type JsonMode = "auto" | "json_object" | "prompt";

export interface SeedInput {
  headword: string;
  tier?: 1 | 2;
  freq_rank?: number | null;
}

export interface DraftProviderRequest {
  headword: string;
  attempt: number;
  lintErrors: string[];
}

export interface DraftProviderResponse {
  payload: EntryPayload;
  draftConfidence: DraftConfidence;
  reviewerFlag: string | null;
  authorModel: string;
}

export interface DraftProvider {
  readonly name: string;
  generate(req: DraftProviderRequest): Promise<DraftProviderResponse>;
}

export interface DraftPipelineOptions {
  outDir: string;
  mode?: DraftMode;
  dryRun?: boolean;
  maxRetries?: number;
  concurrency?: number;
  now?: () => string;
}

export interface DraftWordResult {
  headword: string;
  headwordNorm: string;
  status: "created" | "skipped" | "dry_run" | "failed";
  attempts: number;
  outPath: string;
  draft?: Draft;
  entry?: Entry;
  errors?: string[];
  review?: EntryReviewSignal;
}

export interface EntryReviewSignal {
  flag: string | null;
  confidence: DraftConfidence;
  warnings: string[];
}

export interface DraftRunSummary {
  total: number;
  created: number;
  skipped: number;
  dryRun: number;
  failed: number;
  flagged: number;
  results: DraftWordResult[];
}
