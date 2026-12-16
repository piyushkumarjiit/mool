import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  assertSha256,
  renderLicenceAudit,
  selectFrequencyBranch,
  verifySha256,
  type FrequencyBranch,
  type SourcesManifest,
} from "./licence.js";
import {
  buildSeedList,
  indexKaikki,
  isSeedHeadword,
  kaikkiHints,
  parseFrequencyList,
  parseWordList,
  toJsonl,
} from "./tiering.js";

export interface SeedCliOptions {
  sourcesPath: string;
  curatedPath: string;
  stoplistPath: string;
  editorialStoplistPath?: string;
  denylistPath?: string;
  ngslPath?: string;
  ngslLicencePath?: string;
  wordfreqPath?: string;
  kaikkiPath?: string;
  outDir: string;
  totalCount: number;
  tier1Count: number;
  writeAudit: boolean;
  headwordFilter?: boolean;
}

function readKaikkiIndex(path: string, headwords: string[], expectedSha: string | null) {
  const hash = expectedSha !== null ? createHash("sha256") : null;
  const fd = openSync(path, "r");
  const buf = Buffer.allocUnsafe(64 * 1024);
  const decoder = new StringDecoder("utf8");
  let leftover = "";
  function* iterKaikkiLines(): Generator<string> {
    try {
      let bytesRead: number;
      while ((bytesRead = readSync(fd, buf, 0, buf.length, null)) > 0) {
        const chunk = buf.subarray(0, bytesRead);
        hash?.update(chunk);
        const text = leftover + decoder.write(chunk);
        const parts = text.split(/\r?\n/);
        leftover = parts.pop() ?? "";
        for (const line of parts) yield line;
      }
      const tail = leftover + decoder.end();
      if (tail.length > 0) yield tail;
    } finally {
      closeSync(fd);
    }
  }
  const index = indexKaikki(headwords, iterKaikkiLines());
  if (hash) assertSha256(hash.digest("hex"), expectedSha, "kaikki");
  return index;
}

export function runSeedCli(opts: SeedCliOptions) {
  const manifest = JSON.parse(readFileSync(opts.sourcesPath, "utf8")) as SourcesManifest;
  const curated = parseWordList(readFileSync(opts.curatedPath, "utf8"));
  const stoplist = [
    ...parseWordList(readFileSync(opts.stoplistPath, "utf8")),
    ...(opts.editorialStoplistPath
      ? parseWordList(readFileSync(opts.editorialStoplistPath, "utf8"))
      : []),
    ...(opts.denylistPath ? parseWordList(readFileSync(opts.denylistPath, "utf8")) : []),
  ];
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

  if (opts.headwordFilter && !opts.kaikkiPath)
    throw new Error("--headword-filter requires a --kaikki path");
  const frequencyList = parseFrequencyList(freqRaw);

  const index = opts.kaikkiPath
    ? readKaikkiIndex(
        opts.kaikkiPath,
        [...curated, ...frequencyList.map((i) => i.headword)],
        manifest.sources.kaikki_en_wiktionary?.sha256 ?? null,
      )
    : null;
  const seedWords = buildSeedList({
    curated,
    stoplist,
    frequencyList,
    branch: sel.branch,
    totalCount: opts.totalCount,
    tier1Count: opts.tier1Count,
    ...(opts.headwordFilter && index
      ? { isEligible: (w, item) => isSeedHeadword(w, index.get(w), item.lowercase ?? true) }
      : {}),
  });

  mkdirSync(opts.outDir, { recursive: true });
  const seedWordsPath = resolve(opts.outDir, "seed-words-v1.jsonl");
  writeFileSync(seedWordsPath, toJsonl(seedWords), "utf8");

  let kaikkiHintsPath: string | null = null;
  let kaikkiHintCount = 0;
  if (index) {
    const hints = kaikkiHints(seedWords, index);
    kaikkiHintCount = hints.length;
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
    kaikkiHints: kaikkiHintCount,
    seedWordsPath,
    kaikkiHintsPath,
    auditPath,
  };
}

function parseNonNegativeInt(raw: string, flag: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed))
    throw new Error(`Invalid --${flag} value "${raw}": expected a non-negative integer`);
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n))
    throw new Error(`Invalid --${flag} value "${raw}": integer out of range`);
  return n;
}

export function parseCliArgs(argv: string[]): SeedCliOptions {
  const s = { type: "string" } as const;
  const { values: v } = parseArgs({
    args: argv,
    allowNegative: true,
    options: {
      sources: { ...s, default: "tools/seed/sources.json" },
      curated: { ...s, default: "tools/seed/curated-everyday-terms.txt" },
      stoplist: { ...s, default: "tools/seed/stoplist-function-words.txt" },
      "editorial-stoplist": { ...s, default: "tools/seed/stoplist-editorial.txt" },
      denylist: { ...s, default: "tools/seed/data/proper-name-denylist.txt" },
      ngsl: s,
      "ngsl-licence": s,
      wordfreq: s,
      kaikki: s,
      "out-dir": { ...s, default: "tools/seed" },
      total: { ...s, default: "3000" },
      tier1: { ...s, default: "1000" },
      audit: { type: "boolean", default: true },
      "headword-filter": { type: "boolean" },
    },
  });
  const totalCount = parseNonNegativeInt(v.total, "total");
  const tier1Count = parseNonNegativeInt(v.tier1, "tier1");
  if (tier1Count > totalCount)
    throw new Error(`Invalid --tier1 (${tier1Count}): exceeds --total (${totalCount})`);
  const opts: SeedCliOptions = {
    sourcesPath: resolve(v.sources),
    curatedPath: resolve(v.curated),
    stoplistPath: resolve(v.stoplist),
    editorialStoplistPath: resolve(v["editorial-stoplist"]),
    denylistPath: resolve(v.denylist),
    outDir: resolve(v["out-dir"]),
    totalCount,
    tier1Count,
    writeAudit: v.audit,
    headwordFilter: v["headword-filter"] ?? v.kaikki !== undefined,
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
