import type { ExpertRole, ExpertStatus } from "@mool/schema";

export interface SnapshotOptions {
  rootDir: string;
  outDir: string;
  version: number;
  builtAt?: string;
}

export interface ArtifactInfo {
  filename: string;
  sha256: string;
  bytes: number;
}

export interface SnapshotManifest {
  schema_version: 1;
  version: number;
  built_at: string;
  entry_count: number;
  licence_spdx: "CC-BY-SA-4.0";
  artifacts: Record<string, ArtifactInfo>;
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
