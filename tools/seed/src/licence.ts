import { createHash } from "node:crypto";

export interface SourceConfig {
  name: string;
  version: string;
  url: string;
  licence_spdx: string;
  licence_verified?: boolean;
  sha256: string | null;
}
export interface ReferenceSourceConfig {
  role: string;
  name: string;
  organization: string;
  url: string;
  licence_spdx: string;
  blessing_date: string;
  blessing_channel: string;
  conditions_stated: string;
  redistribution_mode: string;
}
export interface SourcesManifest {
  allowed_data_licences: string[];
  sources: Record<string, SourceConfig>;
  reference_sources?: Record<string, ReferenceSourceConfig>;
}
export type FrequencyBranch = "ngsl" | "wordfreq";
export interface BranchSelection {
  branch: FrequencyBranch;
  sourceName: string;
  licenceSpdx: string;
  reason: string;
}

const CC_BY_SA_RE =
  /(?:creative\s+commons\s+attribution[- ]share\s*alike|cc[- ]by[- ]sa)[\s-]*(?:version\s*)?(1\.0|2\.0|2\.5|3\.0|4\.0)/i;
const CC_BY_RE =
  /(?:creative\s+commons\s+attribution(?!\s*[- ]*(?:noncommercial|noderivs|nc|nd))|cc[- ]by(?!\s*[- ]*(?:nc|nd)))[\s-]*(?:version\s*)?(1\.0|2\.0|2\.5|3\.0|4\.0)/i;
const DISALLOWED_RE =
  /\b(?:by[- ]nc|by[- ]nd|nc[- ]sa|non[- ]?commercial|no[- ]?deriv(?:ative)?s?|a?gpl|lgpl|proprietary|all rights reserved)\b/i;

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function assertSha256(actual: string, expected: string | null, label: string): void {
  if (expected === null) return;
  if (actual !== expected.toLowerCase())
    throw new Error(`SHA-256 mismatch for ${label}: expected ${expected}, got ${actual}`);
}

export function verifySha256(data: string | Buffer, expected: string | null, label: string): void {
  if (expected === null) return;
  assertSha256(sha256Hex(data), expected, label);
}

export function verifyNgslLicence(
  licenceText: string | null,
  ngsl: SourceConfig | undefined,
  allowedLicences: string[],
) {
  if (!ngsl) return { allowed: false, detectedLicence: null, reason: "ngsl missing" };
  if (!allowedLicences.includes(ngsl.licence_spdx))
    return {
      allowed: false,
      detectedLicence: ngsl.licence_spdx,
      reason: `disallowed ${ngsl.licence_spdx}`,
    };
  if (!licenceText?.trim()) {
    return ngsl.licence_verified
      ? { allowed: true, detectedLicence: ngsl.licence_spdx, reason: "manifest verified" }
      : { allowed: false, detectedLicence: null, reason: "NGSL LICENSE missing" };
  }
  if (DISALLOWED_RE.test(licenceText))
    return { allowed: false, detectedLicence: null, reason: "NGSL LICENSE disallowed" };
  const sa = licenceText.match(CC_BY_SA_RE);
  const by = sa ? null : licenceText.match(CC_BY_RE);
  const detected = sa?.[1] ? `CC-BY-SA-${sa[1]}` : by?.[1] ? `CC-BY-${by[1]}` : null;
  if (detected) {
    return allowedLicences.includes(detected)
      ? { allowed: true, detectedLicence: detected, reason: detected }
      : { allowed: false, detectedLicence: detected, reason: `disallowed ${detected}` };
  }
  return { allowed: false, detectedLicence: null, reason: "NGSL LICENSE unverified" };
}

export function selectFrequencyBranch(
  manifest: SourcesManifest,
  ngslLicenceText: string | null,
  hasNgslData: boolean,
): BranchSelection {
  const { ngsl, wordfreq } = manifest.sources;
  if (!wordfreq) throw new Error("wordfreq fallback missing from sources.json");
  if (!hasNgslData)
    return {
      branch: "wordfreq",
      sourceName: wordfreq.name,
      licenceSpdx: wordfreq.licence_spdx,
      reason: "NGSL input absent",
    };
  const check = verifyNgslLicence(ngslLicenceText, ngsl, manifest.allowed_data_licences);
  if (check.allowed && ngsl) {
    return {
      branch: "ngsl",
      sourceName: ngsl.name,
      licenceSpdx: check.detectedLicence ?? ngsl.licence_spdx,
      reason: check.reason,
    };
  }
  return {
    branch: "wordfreq",
    sourceName: wordfreq.name,
    licenceSpdx: wordfreq.licence_spdx,
    reason: `NGSL rejected (${check.reason}); using wordfreq fallback`,
  };
}

export function renderLicenceAudit(
  manifest: SourcesManifest,
  sel: BranchSelection,
  wordCount: number,
  tier1Count: number,
): string {
  const sources = Object.keys(manifest.sources)
    .sort()
    .map((k) => {
      const s = manifest.sources[k]!;
      return `- **${k}** (${s.version}): ${s.url} | \`${s.licence_spdx}\` | sha256=\`${s.sha256 ?? "unpinned"}\``;
    });
  const refEntries = Object.keys(manifest.reference_sources ?? {})
    .sort()
    .map((k) => {
      const r = manifest.reference_sources![k]!;
      return `- **${k}** (${r.name}) — ${r.organization} | ${r.url} | \`${r.licence_spdx}\` | Blessing date: ${r.blessing_date} | Channel: ${r.blessing_channel} | Conditions stated: ${r.conditions_stated} | Redistribution: \`${r.redistribution_mode}\``;
    });
  const refSection =
    refEntries.length > 0
      ? `\n## Reference Lexicon Blessings (Non-Redistributed Helpers)\n\n${refEntries.join("\n")}\n`
      : "";
  return `# Seed Licence Audit\n\n- Selected frequency branch: \`${sel.branch}\` (${sel.sourceName})\n- Branch licence: \`${sel.licenceSpdx}\`\n- Reason: ${sel.reason}\n- Total headwords: ${wordCount} (Tier 1: ${tier1Count}, Tier 2: ${wordCount - tier1Count})\n\n## Pinned Sources\n\n${sources.join("\n")}\n${refSection}`;
}
