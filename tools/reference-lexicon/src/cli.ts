import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { mergeReferenceLexicons, type CoverageSummary } from "./merge.js";
import { parseReferenceFile, type ParsedLexiconRow, type ReferenceSource } from "./normalize.js";

export interface ReferenceLexiconCliOptions {
  seedPath: string;
  csttPaths: string[];
  hwnPaths: string[];
  kaikkiPath?: string;
  outPath: string;
  coverageOutPath?: string;
}

const readJsonl = <T>(p: string): T[] =>
  readFileSync(p, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);

function loadSources(paths: string[], src: ReferenceSource) {
  if (!paths.length) return { rows: [] as ParsedLexiconRow[], sha256: null };
  const h = createHash("sha256");
  const rows = paths.flatMap((p) => {
    const raw = readFileSync(p, "utf8");
    return (h.update(raw), parseReferenceFile(raw, src, p));
  });
  return { rows, sha256: h.digest("hex") };
}

/** Run the reference-lexicon join, deduplication, and coverage output pipeline. */
export function runReferenceLexiconCli(opts: ReferenceLexiconCliOptions): CoverageSummary {
  const cstt = loadSources(opts.csttPaths, "cstt");
  const hwn = loadSources(opts.hwnPaths, "iitb_hindi_wordnet");
  const { records, coverage } = mergeReferenceLexicons({
    seedWords: readJsonl(opts.seedPath),
    csttRows: cstt.rows,
    hwnRows: hwn.rows,
    ...(opts.kaikkiPath ? { kaikkiHints: readJsonl(opts.kaikkiPath) } : {}),
    inputSha256: { cstt: cstt.sha256, hwn: hwn.sha256 },
  });
  mkdirSync(dirname(opts.outPath), { recursive: true });
  writeFileSync(
    opts.outPath,
    records.length ? `${records.map((r) => JSON.stringify(r)).join("\n")}\n` : "",
  );
  if (opts.coverageOutPath) {
    mkdirSync(dirname(opts.coverageOutPath), { recursive: true });
    writeFileSync(opts.coverageOutPath, `${JSON.stringify(coverage, null, 2)}\n`);
  }
  return coverage;
}

export function main(argv = process.argv.slice(2)): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      seed: { type: "string", default: "tools/seed/seed-words-v1.jsonl" },
      cstt: { type: "string", multiple: true, default: [] },
      hwn: { type: "string", multiple: true, default: [] },
      kaikki: { type: "string" },
      out: { type: "string", default: ".cache/official/official-hints-v1.jsonl" },
      "coverage-out": { type: "string" },
    },
  });
  process.stdout.write(
    `${JSON.stringify(
      runReferenceLexiconCli({
        seedPath: resolve(values.seed),
        csttPaths: values.cstt.map((p) => resolve(p)),
        hwnPaths: values.hwn.map((p) => resolve(p)),
        ...(values.kaikki ? { kaikkiPath: resolve(values.kaikki) } : {}),
        outPath: resolve(values.out),
        ...(values["coverage-out"] ? { coverageOutPath: resolve(values["coverage-out"]) } : {}),
      }),
    )}\n`,
  );
}
