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
    const arg = argv[i]!;
    if (arg === "--dry-run") {
      opts.dryRun = true;
      continue;
    }
    if (
      arg === "--input" ||
      arg === "--words" ||
      arg === "--out-dir" ||
      arg === "--provider" ||
      arg === "--max-retries"
    ) {
      const next = argv[i + 1];
      if (next === undefined) throw new Error(`Missing value for ${arg}`);
      i++;
      if (arg === "--input") opts.input = next;
      else if (arg === "--words") opts.words = next;
      else if (arg === "--out-dir") opts.outDir = next;
      else if (arg === "--provider") opts.provider = next;
      else {
        const n = Number(next);
        if (next.trim() === "" || !Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --max-retries value: ${next}`);
        }
        opts.maxRetries = n;
      }
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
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
