import type { OfficialCandidate, OfficialHintRecord } from "@mool/reference-lexicon";
import type { Draft, DraftConfidence, Entry, EntryPayload } from "@mool/schema";

export type { OfficialCandidate, OfficialHintRecord };
export type DraftMode = "draft" | "entry";
export type JsonMode = "auto" | "json_object" | "prompt";
export type ReasoningEffort = "none" | "low" | "medium" | "high";

export interface UsageRecord {
  headword: string;
  attempt: number;
  ms: number;
  usage?: Record<string, unknown>;
}

export interface SeedInput {
  headword: string;
  tier?: 1 | 2;
  freq_rank?: number | null;
}

export interface KaikkiHintRecord {
  headword: string;
  headword_norm?: string;
  source_ref?: string;
  dump_date?: string | null;
  hindi_candidates?: string[];
  glosses?: string[];
}

export interface AttestationMatch {
  matchedCsttSenseIds: string[];
  matchedHwnSenseIds: string[];
  unattestedSenses: Array<{ senseId: string; chosen: string }>;
  reason: "attested" | "not_in_candidates" | "no_candidates_in_sources";
  availableCstt: string[];
  availableHwn: string[];
  kaikkiMatched: boolean;
}

export interface AttestationCounts {
  both: number;
  csttOnly: number;
  hwnOnly: number;
  unattestedWithCandidates: number;
  unattestedNoCandidates: number;
}

export interface UnattestedRecord {
  headword: string;
  headword_norm: string;
  tier: 1 | 2;
  sense_id: string;
  chosen_formal_hindi: string;
  reason: "not_in_candidates" | "no_candidates_in_sources";
  available_cstt: string[];
  available_hwn: string[];
  kaikki_matched: boolean;
}

export interface DraftProviderRequest {
  headword: string;
  attempt: number;
  lintErrors: string[];
  kaikkiHint?: KaikkiHintRecord;
  officialHint?: OfficialHintRecord;
  attestationNote?: string;
}

export interface DraftProviderResponse {
  payload: EntryPayload;
  draftConfidence: DraftConfidence;
  reviewerFlag: string | null;
  authorModel: string;
  ms?: number;
  usage?: Record<string, unknown>;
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
  verbose?: boolean;
  hints?: Map<string, KaikkiHintRecord>;
  officialHints?: Map<string, OfficialHintRecord>;
  attestationRetry?: boolean;
  now?: () => string;
}

export interface EntryReviewSignal {
  flag: string | null;
  confidence: DraftConfidence;
  warnings: string[];
}

export interface DraftWordResult {
  headword: string;
  headwordNorm: string;
  status: "created" | "skipped" | "dry_run" | "failed";
  attempts: number;
  outPath: string;
  draft?: Draft;
  entry?: Entry;
  attestation?: AttestationMatch;
  unattestedRecords?: UnattestedRecord[];
  usageRecords?: UsageRecord[];
  errors?: string[];
  review?: EntryReviewSignal;
}

export interface DraftRunSummary {
  total: number;
  created: number;
  skipped: number;
  dryRun: number;
  failed: number;
  flagged: number;
  attestation?: AttestationCounts;
  unattested?: UnattestedRecord[];
  usage?: UsageRecord[];
  aborted?: string;
  results: DraftWordResult[];
}
