import type { ExpertRole, ExpertStatus } from "@mool/schema";

export interface SnapshotOptions {
  rootDir: string;
  outDir: string;
  version: number;
  builtAt?: string;
  releaseBaseUrl?: string;
  appBundlePath?: string;
}

export interface SnapshotManifest {
  schema_version: 1;
  latest_version: number;
  published_at: string;
  entry_count: number;
  snapshot: {
    jsonl_gz_url: string;
    jsonl_gz_sha256: string;
    jsonl_gz_bytes: number;
  };
}

export interface SnapshotExpert {
  handle: string;
  display_name: string;
  role: ExpertRole;
  is_hindi_expert: boolean;
  bio: string;
  status: ExpertStatus;
  approved_count: number;
  reviewed_count: number;
}

export interface ExpertsSnapshot {
  schema_version: 1;
  version: number;
  built_at: string;
  experts: SnapshotExpert[];
}

export interface SnapshotResult {
  manifest: SnapshotManifest;
  experts: ExpertsSnapshot;
  outDir: string;
}
