import { normalizeNfcString, type EntryPayload, type Revision, type Sense } from "@mool/schema";

export type LintRuleId =
  | "schema-nfc"
  | "allowed-chars"
  | "noun-gender"
  | "alt-formal-hindi"
  | "also-heard"
  | "example-loanword-ban"
  | "stem-check"
  | "provenance-hygiene";

export type LintSeverity = "error" | "warning";

export interface LintIssue {
  rule: LintRuleId;
  severity: LintSeverity;
  path: string;
  message: string;
}

const FORMAL_DEVANAGARI_RE = /^[\u0900-\u097F \u002D]+$/;
const EXAMPLE_DEVANAGARI_RE = /^[\u0900-\u097F \u002D,.?!;:"'()\u0964\u0965]+$/;
const NON_ASCII_RE = /[^\x20-\x7E]/;
const HTML_TAG_RE = /<\/?[a-zA-Z][^>]*>/;
const URL_RE = /https?:\/\/|www\./i;
const TRAILING_MATRA_RE = /[\u093E\u0940\u0947\u094B]$/;

function isPredominantlyDevanagari(text: string): boolean {
  const nonWs = text.replace(/\s+/g, "");
  if (nonWs.length === 0) return false;
  const devaCount = (nonWs.match(/[\u0900-\u097F]/g) ?? []).length;
  return devaCount / nonWs.length > 0.5;
}

function err(issues: LintIssue[], rule: LintRuleId, path: string, message: string): void {
  issues.push({ rule, severity: "error", path, message });
}

function warn(issues: LintIssue[], rule: LintRuleId, path: string, message: string): void {
  issues.push({ rule, severity: "warning", path, message });
}

function checkNfc(issues: LintIssue[], path: string, value: string): void {
  if (value !== normalizeNfcString(value)) {
    err(issues, "schema-nfc", path, "Devanagari string must be Unicode NFC normalized");
  }
}

function checkHygiene(issues: LintIssue[], path: string, value: string): void {
  if (HTML_TAG_RE.test(value)) err(issues, "provenance-hygiene", path, "HTML tags are not allowed");
  if (URL_RE.test(value)) err(issues, "provenance-hygiene", path, "URLs are not allowed");
}

function containsLoanword(exampleNfc: string, loanNfc: string): boolean {
  const needle = loanNfc.replace(/[\s-]+/g, " ").trim();
  if (!needle) return false;
  const normalized = exampleNfc
    .replace(/[,.?!;:"'()\u0964\u0965-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ` ${normalized} `.includes(` ${needle} `);
}

/** Run all F12 deterministic rules on a single Sense. */
export function lintSense(sense: Sense, basePath: string, issues: LintIssue[]): void {
  const formalDeva = sense.formal_hindi.devanagari;
  const formalNfc = normalizeNfcString(formalDeva).trim();

  // Rule 1: NFC on Devanagari strings
  checkNfc(issues, `${basePath}.formal_hindi.devanagari`, formalDeva);
  sense.alt_formal_hindi.forEach((alt, i) =>
    checkNfc(issues, `${basePath}.alt_formal_hindi[${i}].devanagari`, alt.devanagari),
  );
  sense.also_heard.forEach((ah, i) =>
    checkNfc(issues, `${basePath}.also_heard[${i}].devanagari`, ah.devanagari),
  );
  checkNfc(issues, `${basePath}.example.hindi_devanagari`, sense.example.hindi_devanagari);

  // Rule 2: Allowed character sets
  const charMsg = "Only Devanagari (U+0900-U+097F), space, and hyphen allowed";
  const asciiMsg = "Only printable ASCII characters allowed in transliteration/roman";
  if (!FORMAL_DEVANAGARI_RE.test(formalDeva))
    err(issues, "allowed-chars", `${basePath}.formal_hindi.devanagari`, charMsg);
  if (NON_ASCII_RE.test(sense.formal_hindi.transliteration_simple))
    err(issues, "allowed-chars", `${basePath}.formal_hindi.transliteration_simple`, asciiMsg);
  sense.alt_formal_hindi.forEach((alt, i) => {
    if (!FORMAL_DEVANAGARI_RE.test(alt.devanagari))
      err(issues, "allowed-chars", `${basePath}.alt_formal_hindi[${i}].devanagari`, charMsg);
    if (NON_ASCII_RE.test(alt.transliteration_simple))
      err(
        issues,
        "allowed-chars",
        `${basePath}.alt_formal_hindi[${i}].transliteration_simple`,
        asciiMsg,
      );
  });
  if (!EXAMPLE_DEVANAGARI_RE.test(sense.example.hindi_devanagari))
    err(
      issues,
      "allowed-chars",
      `${basePath}.example.hindi_devanagari`,
      "Example contains disallowed characters",
    );
  if (NON_ASCII_RE.test(sense.example.hindi_transliteration_simple))
    err(issues, "allowed-chars", `${basePath}.example.hindi_transliteration_simple`, asciiMsg);

  // Rule 3: Mandatory noun gender
  if (sense.pos === "noun") {
    if (
      sense.formal_hindi.gender !== "m" &&
      sense.formal_hindi.gender !== "f" &&
      sense.formal_hindi.gender !== "mf"
    )
      err(issues, "noun-gender", `${basePath}.formal_hindi.gender`, "Noun must have m/f/mf gender");
  } else {
    if (sense.formal_hindi.gender !== null)
      err(
        issues,
        "noun-gender",
        `${basePath}.formal_hindi.gender`,
        "Non-noun must have gender === null",
      );
    sense.alt_formal_hindi.forEach((alt, i) => {
      if (alt.gender !== null)
        err(
          issues,
          "noun-gender",
          `${basePath}.alt_formal_hindi[${i}].gender`,
          "Non-noun alt_formal_hindi must have gender === null",
        );
    });
  }

  // Rule 4 & 5: alt_formal_hindi / also_heard validation & example loanword ban
  const exampleNfc = normalizeNfcString(sense.example.hindi_devanagari);
  const altFormalNfcs = new Set(
    sense.alt_formal_hindi.map((alt) => normalizeNfcString(alt.devanagari).trim()),
  );
  sense.alt_formal_hindi.forEach((alt, i) => {
    const altNfc = normalizeNfcString(alt.devanagari).trim();
    if (altNfc === formalNfc)
      err(
        issues,
        "alt-formal-hindi",
        `${basePath}.alt_formal_hindi[${i}].devanagari`,
        "Duplicates formal_hindi.devanagari",
      );
  });
  sense.also_heard.forEach((ah, i) => {
    const ahPath = `${basePath}.also_heard[${i}]`;
    const ahNfc = normalizeNfcString(ah.devanagari).trim();
    if (ahNfc === formalNfc)
      err(issues, "also-heard", `${ahPath}.devanagari`, "Duplicates formal_hindi.devanagari");
    if (altFormalNfcs.has(ahNfc))
      err(issues, "also-heard", `${ahPath}.devanagari`, "Duplicates alt_formal_hindi[].devanagari");
    if (!FORMAL_DEVANAGARI_RE.test(ah.devanagari))
      err(issues, "also-heard", `${ahPath}.devanagari`, charMsg);
    if (NON_ASCII_RE.test(ah.roman)) err(issues, "allowed-chars", `${ahPath}.roman`, asciiMsg);
    if (isPredominantlyDevanagari(ah.note))
      err(
        issues,
        "provenance-hygiene",
        `${ahPath}.note`,
        "Note must be written in English, not predominantly Devanagari",
      );
    if (ah.kind === "english_loan" && containsLoanword(exampleNfc, ahNfc))
      err(
        issues,
        "example-loanword-ban",
        `${basePath}.example.hindi_devanagari`,
        `Example must not contain english_loan "${ah.devanagari}"`,
      );
  });
  if (isPredominantlyDevanagari(sense.usage_note)) {
    err(
      issues,
      "provenance-hygiene",
      `${basePath}.usage_note`,
      "Note must be written in English, not predominantly Devanagari",
    );
  }

  // Rule 6: Stem check (soft warning, never hard fail)
  const firstToken = formalNfc.split(/\s+/)[0] ?? "";
  const stem = firstToken.replace(TRAILING_MATRA_RE, "");
  if (stem.length > 0 && !exampleNfc.includes(stem))
    warn(
      issues,
      "stem-check",
      `${basePath}.example.hindi_devanagari`,
      `Example does not contain formal stem "${stem}"`,
    );

  // Rule 7 (text hygiene): No HTML tags or URLs in any dictionary text field
  const textFields: [string, string][] = [
    [`${basePath}.english_gloss`, sense.english_gloss],
    [`${basePath}.formal_hindi.devanagari`, formalDeva],
    [`${basePath}.formal_hindi.transliteration_simple`, sense.formal_hindi.transliteration_simple],
    [`${basePath}.example.hindi_devanagari`, sense.example.hindi_devanagari],
    [
      `${basePath}.example.hindi_transliteration_simple`,
      sense.example.hindi_transliteration_simple,
    ],
    [`${basePath}.example.english`, sense.example.english],
    [`${basePath}.usage_note`, sense.usage_note],
    ...sense.alt_formal_hindi.flatMap((a, i): [string, string][] => [
      [`${basePath}.alt_formal_hindi[${i}].devanagari`, a.devanagari],
      [`${basePath}.alt_formal_hindi[${i}].transliteration_simple`, a.transliteration_simple],
    ]),
    ...sense.also_heard.flatMap((h, i): [string, string][] => [
      [`${basePath}.also_heard[${i}].devanagari`, h.devanagari],
      [`${basePath}.also_heard[${i}].roman`, h.roman],
      [`${basePath}.also_heard[${i}].note`, h.note],
    ]),
  ];
  textFields.forEach(([p, val]) => checkHygiene(issues, p, val));
}

/** Run Rule 7 (provenance & text hygiene) on a Revision wrapper. */
export function lintRevisionMeta(revision: Revision, basePath: string, issues: LintIssue[]): void {
  if (revision.licence_spdx !== "CC-BY-SA-4.0") {
    err(
      issues,
      "provenance-hygiene",
      `${basePath}.licence_spdx`,
      'licence_spdx must be "CC-BY-SA-4.0"',
    );
  }
  if (revision.provenance.length === 0) {
    err(issues, "provenance-hygiene", `${basePath}.provenance`, "provenance must be non-empty");
  }
  checkHygiene(issues, `${basePath}.change_summary`, revision.change_summary);
  if (revision.review_notes !== null) {
    checkHygiene(issues, `${basePath}.review_notes`, revision.review_notes);
  }
}

/** Run payload-level F12 rules on a validated EntryPayload. */
export function lintValidatedPayload(
  payload: EntryPayload,
  basePath: string,
  issues: LintIssue[],
): void {
  checkHygiene(issues, `${basePath}.headword`, payload.headword);
  payload.senses.forEach((sense, i) => lintSense(sense, `${basePath}.senses[${i}]`, issues));
}
