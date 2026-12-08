import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseSeedContent, runDraftPipeline } from "./draft.js";
import { createProviderFromEnv } from "./provider.js";
import type { DraftRunSummary, SeedInput } from "./types.js";

function parseArgs(argv: string[]) {
  const opts = {
    input: "",
    words: "",
    outDir: "data/drafts",
    provider: undefined as string | undefined,
    dryRun: false,
    maxRetries: 2,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (next === undefined) continue;
    else if (arg === "--input") opts.input = (i++, next);
    else if (arg === "--words") opts.words = (i++, next);
    else if (arg === "--out-dir") opts.outDir = (i++, next);
    else if (arg === "--provider") opts.provider = (i++, next);
    else if (arg === "--max-retries") opts.maxRetries = (i++, Number(next));
  }
  return opts;
}

export async function runCli(argv: string[]): Promise<DraftRunSummary> {
  const opts = parseArgs(argv);
  const seeds: SeedInput[] = [
    ...(opts.input ? parseSeedContent(readFileSync(resolve(opts.input), "utf8")) : []),
    ...opts.words
      .split(",")
      .map((w) => w.trim())
      .filter(Boolean)
      .map((headword) => ({ headword, tier: 1 as const, freq_rank: null })),
  ];
  if (seeds.length === 0) throw new Error("Provide --input <path> or --words <w1,w2,...>");

  const summary = await runDraftPipeline(seeds, createProviderFromEnv(process.env, opts.provider), {
    outDir: resolve(opts.outDir),
    dryRun: opts.dryRun,
    maxRetries: opts.maxRetries,
  });
  if (summary.failed > 0) process.exitCode = 1;
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli(process.argv.slice(2))
    .then((s) =>
      console.log(
        JSON.stringify({
          total: s.total,
          created: s.created,
          skipped: s.skipped,
          dryRun: s.dryRun,
          failed: s.failed,
        }),
      ),
    )
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
