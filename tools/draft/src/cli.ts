import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadKaikkiHints, loadOfficialHints } from "./attestation.js";
import { parseSeedContent, runDraftPipeline } from "./draft.js";
import { createProviderFromEnv } from "./provider.js";
import type { DraftMode, DraftRunSummary, SeedInput } from "./types.js";

const DEFAULT_STOPLIST = fileURLToPath(
  new URL("../../seed/stoplist-editorial.txt", import.meta.url),
);

const stopKey = (word: string) => word.normalize("NFC").trim().toLowerCase();

function loadStoplist(path: string): Set<string> {
  return new Set(
    readFileSync(path, "utf8")
      .split(/\r?\n/)
      .map(stopKey)
      .filter((w) => w && !w.startsWith("#")),
  );
}

function parseNonNegInt(flag: string, raw: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid ${flag} value: ${raw}`);
  }
  return n;
}

function parseArgs(argv: string[]) {
  const opts = {
    input: "",
    words: "",
    outDir: "",
    mode: "draft" as DraftMode,
    provider: undefined as string | undefined,
    dryRun: false,
    maxRetries: 2,
    concurrency: 5,
    offset: 0,
    limit: undefined as number | undefined,
    hints: "",
    officialHints: "",
    failedOut: "",
    unattestedOut: "",
    usageOut: "",
    stoplist: DEFAULT_STOPLIST,
    attestationRetry: true,
    verbose: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--dry-run") {
      opts.dryRun = true;
      continue;
    }
    if (arg === "--no-attestation-retry") {
      opts.attestationRetry = false;
      continue;
    }
    if (arg === "--verbose") {
      opts.verbose = true;
      continue;
    }
    if (
      arg === "--input" ||
      arg === "--words" ||
      arg === "--out-dir" ||
      arg === "--mode" ||
      arg === "--provider" ||
      arg === "--max-retries" ||
      arg === "--concurrency" ||
      arg === "--offset" ||
      arg === "--limit" ||
      arg === "--hints" ||
      arg === "--official-hints" ||
      arg === "--failed-out" ||
      arg === "--unattested-out" ||
      arg === "--usage-out" ||
      arg === "--stoplist"
    ) {
      const next = argv[i + 1];
      if (next === undefined) throw new Error(`Missing value for ${arg}`);
      i++;
      if (arg === "--input") opts.input = next;
      else if (arg === "--words") opts.words = next;
      else if (arg === "--out-dir") opts.outDir = next;
      else if (arg === "--mode") {
        if (next !== "draft" && next !== "entry") throw new Error(`Invalid --mode value: ${next}`);
        opts.mode = next;
      } else if (arg === "--provider") opts.provider = next;
      else if (arg === "--max-retries") opts.maxRetries = parseNonNegInt(arg, next, 0);
      else if (arg === "--concurrency") opts.concurrency = parseNonNegInt(arg, next, 1, 10);
      else if (arg === "--offset") opts.offset = parseNonNegInt(arg, next, 0);
      else if (arg === "--limit") opts.limit = parseNonNegInt(arg, next, 1);
      else if (arg === "--hints") opts.hints = next;
      else if (arg === "--official-hints") opts.officialHints = next;
      else if (arg === "--failed-out") opts.failedOut = next;
      else if (arg === "--unattested-out") opts.unattestedOut = next;
      else if (arg === "--stoplist") opts.stoplist = next;
      else opts.usageOut = next;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function writeJsonl(filePath: string, rows: unknown[]): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}

export async function runCli(argv: string[]): Promise<DraftRunSummary> {
  const opts = parseArgs(argv);
  const allSeeds: SeedInput[] = [
    ...(opts.input ? parseSeedContent(readFileSync(resolve(opts.input), "utf8")) : []),
    ...opts.words
      .split(",")
      .map((w) => w.trim())
      .filter(Boolean)
      .map((headword) => ({ headword, tier: 1 as const, freq_rank: null })),
  ];
  if (allSeeds.length === 0) throw new Error("Provide --input <path> or --words <w1,w2,...>");

  const stoplist = loadStoplist(resolve(opts.stoplist));
  const sliced =
    opts.limit !== undefined
      ? allSeeds.slice(opts.offset, opts.offset + opts.limit)
      : allSeeds.slice(opts.offset);
  const seeds = sliced.filter((s) => !stoplist.has(stopKey(s.headword)));
  const stopped = sliced.filter((s) => stoplist.has(stopKey(s.headword)));
  if (stopped.length) {
    console.error(`skipped (editorial stoplist): ${stopped.map((s) => s.headword).join(", ")}`);
  }

  const hints = opts.hints ? loadKaikkiHints(resolve(opts.hints)) : undefined;
  const officialHints = opts.officialHints
    ? loadOfficialHints(resolve(opts.officialHints))
    : undefined;

  const summary = await runDraftPipeline(seeds, createProviderFromEnv(process.env, opts.provider), {
    outDir: resolve(opts.outDir || (opts.mode === "entry" ? "data/entries" : "data/drafts")),
    mode: opts.mode,
    dryRun: opts.dryRun,
    maxRetries: opts.maxRetries,
    concurrency: opts.concurrency,
    attestationRetry: opts.attestationRetry,
    verbose: opts.verbose,
    ...(hints ? { hints } : {}),
    ...(officialHints ? { officialHints } : {}),
  });

  if (opts.failedOut) {
    const failedSeeds = seeds.filter((_s, i) => summary.results[i]?.status === "failed");
    writeJsonl(opts.failedOut, failedSeeds);
  }
  if (opts.unattestedOut) writeJsonl(opts.unattestedOut, summary.unattested ?? []);
  if (opts.usageOut) writeJsonl(opts.usageOut, summary.usage ?? []);
  for (const { headword, review } of summary.results) {
    if (review) console.error(`flagged ${JSON.stringify({ headword, ...review })}`);
  }
  if (summary.aborted !== undefined) {
    console.error(`aborted: ${summary.aborted}`);
    process.exitCode = 1;
  }
  if (summary.failed > 0) {
    for (const r of summary.results) {
      if (r.status === "failed") {
        console.error(`failed ${r.headword}: ${(r.errors ?? []).join("; ")}`);
      }
    }
    process.exitCode = 1;
  }
  return summary;
}

export function main(): void {
  runCli(process.argv.slice(2))
    .then((s) =>
      console.log(
        JSON.stringify({
          total: s.total,
          created: s.created,
          skipped: s.skipped,
          dryRun: s.dryRun,
          failed: s.failed,
          flagged: s.flagged,
          ...(s.attestation ? { attestation: s.attestation } : {}),
          ...(s.aborted !== undefined ? { aborted: s.aborted } : {}),
        }),
      ),
    )
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
