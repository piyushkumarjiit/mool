import { readFileSync } from "node:fs";
import { canonicalDevanagariKey, normalizeHeadword as refNorm } from "@mool/reference-lexicon";
import type { EntryPayload, ProvenanceItem } from "@mool/schema";
import type {
  AttestationCounts,
  AttestationMatch,
  KaikkiHintRecord,
  OfficialHintRecord,
  SeedInput,
  UnattestedRecord,
} from "./types.js";

function loadJsonl<T extends { headword: string; headword_norm?: string }>(path: string) {
  const map = new Map<string, T>();
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const rec = JSON.parse(line) as T;
    if (rec.headword?.trim()) map.set(refNorm(rec.headword_norm ?? rec.headword), rec);
  }
  return map;
}
export const loadOfficialHints = (p: string) => loadJsonl<OfficialHintRecord>(p);
export const loadKaikkiHints = (p: string) => loadJsonl<KaikkiHintRecord>(p);

export function checkAttestation(p: EntryPayload, hint?: OfficialHintRecord): AttestationMatch {
  const cstt = (hint?.candidates ?? []).filter((c) => c.sources.includes("cstt"));
  const hwn = (hint?.candidates ?? []).filter((c) => c.sources.includes("iitb_hindi_wordnet"));
  const csttKeys = new Set(cstt.map((c) => canonicalDevanagariKey(c.devanagari)));
  const hwnKeys = new Set(hwn.map((c) => canonicalDevanagariKey(c.devanagari)));
  const kaikkiKeys = new Set((hint?.kaikki_candidates ?? []).map(canonicalDevanagariKey));
  const matchedCsttSenseIds: string[] = [];
  const matchedHwnSenseIds: string[] = [];
  const unattestedSenses: Array<{ senseId: string; chosen: string }> = [];
  let matchedCsttAlt = false;
  let matchedHwnAlt = false;
  let kaikkiMatched = false;
  for (const s of p.senses) {
    const fk = canonicalDevanagariKey(s.formal_hindi.devanagari);
    const inC = csttKeys.has(fk);
    const inH = hwnKeys.has(fk);
    if (inC) matchedCsttSenseIds.push(s.sense_id);
    if (inH) matchedHwnSenseIds.push(s.sense_id);
    if (!inC && !inH)
      unattestedSenses.push({ senseId: s.sense_id, chosen: s.formal_hindi.devanagari });
    if (kaikkiKeys.has(fk)) kaikkiMatched = true;
    for (const alt of s.alt_formal_hindi) {
      const ak = canonicalDevanagariKey(alt.devanagari);
      matchedCsttAlt ||= csttKeys.has(ak);
      matchedHwnAlt ||= hwnKeys.has(ak);
    }
  }
  const availableCstt = cstt.map((c) => c.devanagari);
  const availableHwn = hwn.map((c) => c.devanagari);
  const reason = !hint?.candidates?.length
    ? "no_candidates_in_sources"
    : unattestedSenses.length
      ? "not_in_candidates"
      : "attested";
  return {
    matchedCsttSenseIds,
    matchedHwnSenseIds,
    matchedCsttAlt,
    matchedHwnAlt,
    unattestedSenses,
    reason,
    availableCstt,
    availableHwn,
    kaikkiMatched,
  };
}

export const buildAttestationNote = (id: string, chosen: string, hint: OfficialHintRecord) =>
  `Attestation check: sense ${id} formal_hindi "${chosen}" is not in the CSTT / IIT Bombay Hindi WordNet candidates [${hint.candidates
    .slice(0, 8)
    .map((c) => c.devanagari)
    .join(
      ", ",
    )}]. If one of these attested terms accurately matches this everyday sense, use it as formal_hindi; otherwise keep "${chosen}" if none of the candidates fit the everyday meaning.`;

const hitFlags = (a: AttestationMatch) =>
  [
    a.matchedCsttSenseIds.length > 0 || a.matchedCsttAlt,
    a.matchedHwnSenseIds.length > 0 || a.matchedHwnAlt,
  ] as const;

export function buildProvenance(
  norm: string,
  authorModel: string,
  att: AttestationMatch | undefined,
  kaikki: KaikkiHintRecord | undefined,
  official: OfficialHintRecord | undefined,
  dumpDate: string,
): ProvenanceItem[] {
  const prov: ProvenanceItem[] = [
    { source_type: "ai_seed", source_ref: authorModel, licence_spdx: "CC-BY-SA-4.0" },
  ];
  const [c, h] = att ? hitFlags(att) : [false, false];
  const f = (ids: string[]) => (ids.length ? `#${ids.join(",")}` : "");
  if (c && att)
    prov.push({
      source_type: "cstt",
      source_ref: `cstt:shabd:${norm}${f(att.matchedCsttSenseIds)}`,
      dump_date: dumpDate,
      licence_spdx: "LicenseRef-CSTT-Permission",
    });
  if (h && att)
    prov.push({
      source_type: "iitb_hindi_wordnet",
      source_ref: `iitb-hwn:${norm}${f(att.matchedHwnSenseIds)}`,
      dump_date: dumpDate,
      licence_spdx: "LicenseRef-IITB-HWN-Permission",
    });
  const kRef = kaikki?.source_ref ?? official?.kaikki_source_ref;
  if (kaikki || kRef)
    prov.push({
      source_type: "wiktionary_kaikki",
      source_ref: kRef ?? `https://en.wiktionary.org/wiki/${norm}`,
      ...(kaikki?.dump_date ? { dump_date: kaikki.dump_date } : {}),
      licence_spdx: "CC-BY-SA-4.0",
    });
  return prov;
}

export function formatEntryChangeSummary(att?: AttestationMatch): string {
  if (!att) return "Initial AI-drafted seed entry (lint-verified, unreviewed).";
  const [c, h] = hitFlags(att);
  const tag =
    c && h
      ? "attested via CSTT and IIT Bombay Hindi WordNet"
      : c
        ? "attested via CSTT"
        : h
          ? "attested via IIT Bombay Hindi WordNet"
          : "formal term unattested in CSTT/Hindi WordNet";
  return `Initial AI-drafted seed entry (lint-verified, unreviewed; ${tag}).`;
}

export const buildUnattestedRecords = (
  seed: SeedInput,
  norm: string,
  att: AttestationMatch,
): UnattestedRecord[] =>
  att.unattestedSenses.map((u) => ({
    headword: seed.headword,
    headword_norm: norm,
    tier: seed.tier ?? 1,
    sense_id: u.senseId,
    chosen_formal_hindi: u.chosen,
    reason:
      att.availableCstt.length || att.availableHwn.length
        ? "not_in_candidates"
        : "no_candidates_in_sources",
    available_cstt: att.availableCstt,
    available_hwn: att.availableHwn,
    kaikki_matched: att.kaikkiMatched,
  }));

export function countAttestation(counts: AttestationCounts, att: AttestationMatch): void {
  const [c, h] = hitFlags(att);
  if (c && h) counts.both++;
  else if (c) counts.csttOnly++;
  else if (h) counts.hwnOnly++;
  else if (att.reason === "not_in_candidates") counts.unattestedWithCandidates++;
  else counts.unattestedNoCandidates++;
}
