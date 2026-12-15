import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  validateCreditsRegistry,
  validateEntry,
  validateExpertsRegistry,
  type CreditsRegistry,
  type Entry,
  type ExpertsRegistry,
  type Revision,
} from "@mool/schema";
import { buildCsv, buildSqliteBuffer, collectContributors } from "./formats.js";
import type {
  ExpertsSnapshot,
  SnapshotManifest,
  SnapshotOptions,
  SnapshotResult,
} from "./types.js";

const FORMER = "Former Contributor";
const DEFAULT_RELEASE_BASE_URL = "https://github.com/piyushkumarjiit/mool/releases/download";
type ReadReg<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function readReg<T>(p: string, fn: (d: unknown) => ReadReg<T>, fallback: T): T {
  if (!existsSync(p)) return fallback;
  const res = fn(JSON.parse(readFileSync(p, "utf8")) as unknown);
  if (!res.ok) throw new Error(`Invalid ${p}: ${res.errors.join("; ")}`);
  return res.value;
}

function readEntryFiles(dir: string, out: Entry[] = []): Entry[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (lstatSync(full).isSymbolicLink()) throw new Error(`Symbolic links not allowed: ${full}`);
    if (lstatSync(full).isDirectory()) readEntryFiles(full, out);
    else if (name.endsWith(".json")) {
      const res = validateEntry(JSON.parse(readFileSync(full, "utf8")) as unknown);
      if (!res.ok) throw new Error(`Invalid entry ${full}: ${res.errors.join("; ")}`);
      if (
        res.value.published_revision.review_status !== "approved" &&
        res.value.published_revision.review_status !== "ai_draft"
      )
        throw new Error(`Entry ${full} is not approved or ai_draft`);
      if (!res.value.is_archived) out.push(res.value);
    }
  }
  return out;
}

function buildExpertsSnapshot(
  entries: Entry[],
  reg: ExpertsRegistry,
  version: number,
  builtAt: string,
): ExpertsSnapshot {
  const approved = new Map<string, number>();
  const reviewed = new Map<string, number>();
  for (const e of entries) {
    const pub = e.published_revision;
    if (pub.author_handle)
      approved.set(pub.author_handle, (approved.get(pub.author_handle) ?? 0) + 1);
    for (const r of [pub, ...e.revision_history]) {
      if (r.reviewer_handle)
        reviewed.set(r.reviewer_handle, (reviewed.get(r.reviewer_handle) ?? 0) + 1);
    }
  }
  return {
    schema_version: 1,
    version,
    built_at: builtAt,
    experts: reg.experts.map((ex) => {
      const anon = ex.anonymize_attribution || ex.status === "anonymized";
      return {
        handle: anon ? FORMER : ex.handle,
        display_name: anon ? FORMER : ex.display_name,
        role: ex.role,
        is_hindi_expert: ex.is_hindi_expert,
        bio: anon ? "" : ex.bio,
        status: anon ? "anonymized" : ex.status,
        approved_count: approved.get(ex.handle) ?? 0,
        reviewed_count: reviewed.get(ex.handle) ?? 0,
      };
    }),
  };
}

function buildAttributionMd(
  experts: ExpertsSnapshot,
  credits: CreditsRegistry,
  entries: Entry[],
  anon: (h: string | null) => string | null,
  version: number,
  builtAt: string,
): string {
  const contributors = [
    ...new Set([
      ...experts.experts.map((e) => e.handle),
      ...entries.flatMap((e) => collectContributors(e, anon)),
    ]),
  ].sort();
  const readers = Object.entries(credits.credits)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, c]) => (c.status === "anonymized" ? "a reader" : c.name));
  let approvedCount = 0;
  let aiDraftCount = 0;
  let csttCount = 0;
  let hwnCount = 0;
  let bothCount = 0;
  const models = new Set<string>();
  for (const e of entries) {
    const rev = e.published_revision;
    if (rev.review_status === "ai_draft") {
      aiDraftCount++;
      if (rev.author_model) models.add(rev.author_model);
    } else approvedCount++;
    const hasCstt = rev.provenance.some((p) => p.source_type === "cstt");
    const hasHwn = rev.provenance.some((p) => p.source_type === "iitb_hindi_wordnet");
    if (hasCstt) csttCount++;
    if (hasHwn) hwnCount++;
    if (hasCstt && hasHwn) bothCount++;
  }
  const modelList = [...models].sort();
  return [
    `# Mool Dictionary Attribution (Snapshot v${version})\n`,
    `Built: ${builtAt}\nData Licence: CC BY-SA 4.0 (see LICENCE-DATA.txt)\n`,
    "## Upstream Sources\n- Wiktionary / Kaikki.org (CC BY-SA 4.0)\n- New General Service List (NGSL) / wordfreq (CC BY-SA 4.0)\n",
    "## Reference Sources & Acknowledgements",
    "- **Commission for Scientific and Technical Terminology (CSTT), Ministry of Education, Government of India** — consulted as a reference helper with permission/blessing, not redistributed as-is.",
    "- **Center for Indian Language Technology (CFILT), IIT Bombay (Hindi WordNet / IndoWordNet)** — consulted as a reference helper with permission/blessing, not redistributed as-is.",
    `- CSTT-attested entries: ${csttCount}`,
    `- IITB Hindi WordNet-attested entries: ${hwnCount}`,
    `- Attested by both: ${bothCount}\n`,
    "## AI-Drafted Seed Entries",
    `- Approved entries: ${approvedCount}`,
    `- AI draft entries: ${aiDraftCount}`,
    `- Models: ${modelList.length ? modelList.join(", ") : "(none)"}\n`,
    "## Contributors",
    ...(contributors.length ? contributors.map((n) => `- ${n}`) : ["- (none yet)"]),
    "\n## Reader Feedback Credits",
    ...(readers.length ? readers.map((n) => `- ${n}`) : ["- (none yet)"]),
    "",
  ].join("\n");
}

function writeArtifact(outDir: string, filename: string, content: Buffer | string): Buffer {
  const buf = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  writeFileSync(join(outDir, filename), buf);
  return buf;
}

/** Build all approved-only snapshot artifacts from `data/entries/`, `data/experts.json`, and `data/credits.json`. */
export function buildSnapshot(opts: SnapshotOptions): SnapshotResult {
  if (!Number.isInteger(opts.version) || opts.version < 1) {
    throw new Error(`Snapshot version must be a positive integer, got ${opts.version}`);
  }
  const builtAt = opts.builtAt ?? new Date().toISOString();
  const entries = readEntryFiles(join(opts.rootDir, "data", "entries")).sort((a, b) =>
    a.headword_norm.localeCompare(b.headword_norm),
  );
  const experts = readReg(join(opts.rootDir, "data", "experts.json"), validateExpertsRegistry, {
    schema_version: 1,
    experts: [],
  });
  const credits = readReg(join(opts.rootDir, "data", "credits.json"), validateCreditsRegistry, {
    schema_version: 1,
    credits: {},
  });

  const anonSet = new Set(
    experts.experts
      .filter((e) => e.anonymize_attribution || e.status === "anonymized")
      .map((e) => e.handle),
  );
  const anon = (h: string | null): string | null => (h && anonSet.has(h) ? FORMER : h);
  const anonRev = (r: Revision): Revision => ({
    ...r,
    author_handle: anon(r.author_handle),
    reviewer_handle: anon(r.reviewer_handle),
  });

  const jsonl = entries
    .map((e) =>
      JSON.stringify({
        ...e,
        published_revision: anonRev(e.published_revision),
        revision_history: e.revision_history.map(anonRev),
      }),
    )
    .join("\n");
  const expertsSnap = buildExpertsSnapshot(entries, experts, opts.version, builtAt);

  mkdirSync(opts.outDir, { recursive: true });
  const licenceSrc = join(opts.rootDir, "LICENCE-DATA.txt");
  if (!existsSync(licenceSrc)) throw new Error(`Missing LICENCE-DATA.txt at ${licenceSrc}`);
  copyFileSync(licenceSrc, join(opts.outDir, "LICENCE-DATA.txt"));

  const v = opts.version;
  const jsonlFilename = `dictionary-v${v}.jsonl.gz`;
  const jsonlBuf = writeArtifact(
    opts.outDir,
    jsonlFilename,
    gzipSync(Buffer.from(jsonl ? `${jsonl}\n` : "")),
  );
  writeArtifact(opts.outDir, `experts-v${v}.json`, `${JSON.stringify(expertsSnap, null, 2)}\n`);
  writeArtifact(
    opts.outDir,
    `dictionary-v${v}.csv.gz`,
    gzipSync(Buffer.from(buildCsv(entries, anon))),
  );
  writeArtifact(
    opts.outDir,
    `dictionary-v${v}.sqlite.gz`,
    gzipSync(buildSqliteBuffer(entries, v, builtAt, anon)),
  );
  writeArtifact(
    opts.outDir,
    "ATTRIBUTION.md",
    buildAttributionMd(expertsSnap, credits, entries, anon, v, builtAt),
  );

  const baseUrl = (opts.releaseBaseUrl ?? DEFAULT_RELEASE_BASE_URL).replace(/\/+$/, "");
  const manifest: SnapshotManifest = {
    schema_version: 1,
    latest_version: v,
    published_at: builtAt,
    entry_count: entries.length,
    snapshot: {
      jsonl_gz_url: `${baseUrl}/data-v${v}/${jsonlFilename}`,
      jsonl_gz_sha256: createHash("sha256").update(jsonlBuf).digest("hex"),
      jsonl_gz_bytes: jsonlBuf.length,
    },
  };
  writeFileSync(join(opts.outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  if (opts.appBundlePath) {
    mkdirSync(dirname(opts.appBundlePath), { recursive: true });
    writeFileSync(
      opts.appBundlePath,
      `${JSON.stringify({
        schema_version: 1,
        version: v,
        jsonl_gz_base64: jsonlBuf.toString("base64"),
      })}\n`,
    );
  }
  return { manifest, experts: expertsSnap, outDir: opts.outDir };
}
