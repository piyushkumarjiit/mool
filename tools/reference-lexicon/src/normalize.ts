import { normalizeNfcString } from "@mool/schema";

export type ReferenceSource = "cstt" | "iitb_hindi_wordnet";
export interface ParsedLexiconRow {
  headword: string;
  headword_norm: string;
  hindi_raw: string;
  pos?: string;
  domain?: string;
  synset_id?: string;
}

export const FORMAL_DEVANAGARI_RE = /^[\u0900-\u097F \u002D]+$/;
const NASAL_RE = /\u0928\u094D[\u0924\u0926\u0925\u0927]|\u092E\u094D[\u092A\u092C\u092D\u092B]/;
const CSTT_RE = /^cstt$/i;
const HWN_RE = /^(?:indowordnet|hindi.?wordnet|iwn|hwn)$/i;

/** Normalize an English headword for seed-list matching. */
export const normalizeHeadword = (w: string): string => w.normalize("NFC").trim().toLowerCase();

/** Clean a raw Hindi cell into validated formal Devanagari candidates. */
export function cleanDevanagariCandidates(raw: string): string[] {
  const out: string[] = [];
  const stripped = raw.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
  for (const part of stripped.split(/[,;/|\u0964]/)) {
    const s = part.replace(/^\s*[\d\u0966-\u096F]+\s*[.):-]\s*/u, "");
    const c = normalizeNfcString(s).replace(/\s+/g, " ").trim();
    if (c.length > 0 && c.length <= 80 && FORMAL_DEVANAGARI_RE.test(c)) out.push(c);
  }
  return out;
}

/** Build a canonical Devanagari key for deduplication and attestation matching. */
export const canonicalDevanagariKey = (v: string): string =>
  normalizeNfcString(v)
    .replace(/[\s-]+/g, " ")
    .trim()
    .replace(/\u093C/g, "")
    .replace(/\u0928\u094D([\u0924\u0926\u0925\u0927])/g, "\u0902$1")
    .replace(/\u092E\u094D([\u092A\u092C\u092D\u092B])/g, "\u0902$1");

/** Choose the preferred display spelling between two equivalent candidates. */
export function preferDisplayForm(
  cur: string,
  inc: string,
  curCstt: boolean,
  incCstt: boolean,
): string {
  if (NASAL_RE.test(cur) !== NASAL_RE.test(inc)) return NASAL_RE.test(inc) ? cur : inc;
  if (cur.includes("\u093C") !== inc.includes("\u093C")) return inc.includes("\u093C") ? inc : cur;
  return incCstt && !curCstt ? inc : cur;
}

const splitCsv = (line: string, delim: string): string[] => {
  if (delim === "\t") return line.split("\t").map((c) => c.trim());
  const out: string[] = [];
  let cur = "",
    q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q && ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') q = !q;
    else if (!q && ch === delim) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  return [...out, cur.trim()];
};

const pick = (o: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return undefined;
};

function mapRow(raw: Record<string, unknown>, src: ReferenceSource): ParsedLexiconRow | null {
  const o = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.trim().toLowerCase(), v]));
  const sL = pick(o, ["srclanguage", "src_language"]);
  const tL = pick(o, ["tgtlanguage", "tgt_language"]);
  const col = pick(o, ["collectionsource", "collection_source"]);
  if ((sL && !/^(?:en|english)$/i.test(sL)) || (tL && !/^(?:hi|hindi)$/i.test(tL))) return null;
  if (col && !(src === "cstt" ? CSTT_RE : HWN_RE).test(col)) return null;
  const hw = pick(o, ["srctext", "english", "headword", "en"]);
  const hi = pick(o, ["tgttext", "hindi", "devanagari", "hi"]);
  if (!hw || !hi) return null;
  const pos = pick(o, ["pos"]),
    domain = pick(o, ["domain"]),
    synset_id = pick(o, ["synset_id", "synsetid"]);
  return {
    headword: hw,
    headword_norm: normalizeHeadword(hw),
    hindi_raw: hi,
    ...(pos ? { pos } : {}),
    ...(domain ? { domain } : {}),
    ...(synset_id ? { synset_id } : {}),
  };
}

/** Parse a CSV, TSV, or JSONL reference lexicon file with strict source filtering. */
export function parseReferenceFile(raw: string, src: ReferenceSource, filePath = "") {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson") || lines[0]!.trim().startsWith("{")) {
    return lines
      .map((l) => mapRow(JSON.parse(l) as Record<string, unknown>, src))
      .filter((r): r is ParsedLexiconRow => r !== null);
  }
  const delim = lower.endsWith(".tsv")
    ? "\t"
    : lower.endsWith(".csv") || !lines[0]!.includes("\t")
      ? ","
      : "\t";
  const headers = splitCsv(lines[0]!, delim);
  return lines.slice(1).flatMap((line) => {
    const cells = splitCsv(line, delim);
    const obj = Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""]));
    const row = mapRow(obj, src);
    return row ? [row] : [];
  });
}
