import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  renderLicenceAudit,
  selectFrequencyBranch,
  verifySha256,
  type FrequencyBranch,
  type SourcesManifest,
} from "./licence.js";
import {
  buildSeedList,
  extractKaikkiHints,
  parseFrequencyList,
  parseWordList,
  toJsonl,
} from "./tiering.js";

export interface SeedCliOptions {
  sourcesPath: string;
  curatedPath: string;
  stoplistPath: string;
  ngslPath?: string;
  ngslLicencePath?: string;
  wordfreqPath?: string;
  kaikkiPath?: string;
  outDir: string;
  totalCount: number;
  tier1Count: number;
  writeAudit: boolean;
}

export function runSeedCli(opts: SeedCliOptions) {
  const manifest = JSON.parse(readFileSync(opts.sourcesPath, "utf8")) as SourcesManifest;
  const curated = parseWordList(readFileSync(opts.curatedPath, "utf8"));
  const stoplist = parseWordList(readFileSync(opts.stoplistPath, "utf8"));
  const ngslRaw = opts.ngslPath ? readFileSync(opts.ngslPath, "utf8") : null;
  const ngslLic = opts.ngslLicencePath ? readFileSync(opts.ngslLicencePath, "utf8") : null;
  const sel = selectFrequencyBranch(manifest, ngslLic, ngslRaw !== null);

  let freqRaw: string;
  if (sel.branch === "ngsl" && ngslRaw !== null) {
    verifySha256(ngslRaw, manifest.sources.ngsl?.sha256 ?? null, "ngsl");
    freqRaw = ngslRaw;
  } else {
    if (!opts.wordfreqPath)
      throw new Error("wordfreq fallback selected, but --wordfreq path was not provided");
    freqRaw = readFileSync(opts.wordfreqPath, "utf8");
  }

  const seedWords = buildSeedList({
    curated,
    stoplist,
    frequencyList: parseFrequencyList(freqRaw),
    branch: sel.branch,
    totalCount: opts.totalCount,
    tier1Count: opts.tier1Count,
  });

  mkdirSync(opts.outDir, { recursive: true });
  const seedWordsPath = resolve(opts.outDir, "seed-words-v1.jsonl");
  writeFileSync(seedWordsPath, toJsonl(seedWords), "utf8");

  let kaikkiHintsPath: string | null = null;
  let kaikkiHints = 0;
  if (opts.kaikkiPath) {
    const kaikkiRaw = readFileSync(opts.kaikkiPath, "utf8");
    verifySha256(kaikkiRaw, manifest.sources.kaikki_en_wiktionary?.sha256 ?? null, "kaikki");
    const hints = extractKaikkiHints(seedWords, kaikkiRaw);
    kaikkiHints = hints.length;
    kaikkiHintsPath = resolve(opts.outDir, "kaikki-hints-v1.jsonl");
    writeFileSync(kaikkiHintsPath, toJsonl(hints), "utf8");
  }

  const tier1Words = seedWords.filter((w) => w.tier === 1).length;
  let auditPath: string | null = null;
  if (opts.writeAudit) {
    auditPath = resolve(opts.outDir, "LICENCE-AUDIT.md");
    writeFileSync(
      auditPath,
      renderLicenceAudit(manifest, sel, seedWords.length, tier1Words),
      "utf8",
    );
  }
  return {
    branch: sel.branch as FrequencyBranch,
    totalWords: seedWords.length,
    tier1Words,
    tier2Words: seedWords.length - tier1Words,
    kaikkiHints,
    seedWordsPath,
    kaikkiHintsPath,
    auditPath,
  };
}

export function parseCliArgs(argv: string[]): SeedCliOptions {
  const s = { type: "string" } as const;
  const { values: v } = parseArgs({
    args: argv,
    options: {
      sources: { ...s, default: "tools/seed/sources.json" },
      curated: { ...s, default: "tools/seed/curated-everyday-terms.txt" },
      stoplist: { ...s, default: "tools/seed/stoplist-function-words.txt" },
      ngsl: s,
      "ngsl-licence": s,
      wordfreq: s,
      kaikki: s,
      "out-dir": { ...s, default: "tools/seed" },
      total: { ...s, default: "3000" },
      tier1: { ...s, default: "1000" },
      audit: { type: "boolean", default: true },
    },
  });
  const opts: SeedCliOptions = {
    sourcesPath: resolve(v.sources),
    curatedPath: resolve(v.curated),
    stoplistPath: resolve(v.stoplist),
    outDir: resolve(v["out-dir"]),
    totalCount: Number(v.total),
    tier1Count: Number(v.tier1),
    writeAudit: v.audit,
  };
  if (v.ngsl) opts.ngslPath = resolve(v.ngsl);
  if (v["ngsl-licence"]) opts.ngslLicencePath = resolve(v["ngsl-licence"]);
  if (v.wordfreq) opts.wordfreqPath = resolve(v.wordfreq);
  if (v.kaikki) opts.kaikkiPath = resolve(v.kaikki);
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(`${JSON.stringify(runSeedCli(parseCliArgs(process.argv.slice(2))))}\n`);
}
