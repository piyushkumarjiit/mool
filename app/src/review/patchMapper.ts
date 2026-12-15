import { lintPayload, type LintResult } from "@mool/lint";
import {
  normalizeNfc,
  normalizeNfcString,
  validateMoolAcceptV1,
  type Entry,
  type EntryPayload,
  type Gender,
  type MoolAcceptV1,
  type Sense,
} from "@mool/schema";
import type { FeedbackReason, ReviewFeedbackPayload } from "./reviewApi";

const PURE_DEVANAGARI_RE = /^[\u0900-\u097F \u002D]+$/;
const HAS_DEVANAGARI_RE = /[\u0900-\u097F]/;
const EDGE_PUNCT_RE = /^([,.?!;:"'()\u0964\u0965-]*)(.*?)([,.?!;:"'()\u0964\u0965-]*)$/;
const URL_RE = /(?::\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|in|co|dev|app|xyz|me)\b)/i;

export interface PatchDiffRow {
  field: string;
  path: string;
  before: string;
  after: string;
}

export type PatchMapResult =
  | {
      mode: "one_tap";
      kind: "gender" | "spelling";
      patchedPayload: EntryPayload;
      diffs: PatchDiffRow[];
      unchangedTranslit: string | null;
      lint: LintResult;
    }
  | {
      mode: "one_tap_new_word";
      kind: "new_word";
      headword: string;
      diffs: PatchDiffRow[];
    }
  | {
      mode: "edit_required";
      kind: Exclude<FeedbackReason, "new_word">;
      basePayload: EntryPayload;
      sense: Sense;
      diffs: PatchDiffRow[];
      lint: LintResult;
      reason: string;
    }
  | {
      mode: "needs_refresh";
      reason: "stale_snapshot" | "entry_not_found" | "sense_not_found";
      message: string;
    };

export interface MapPatchOptions {
  snapshotVersion?: number;
}

/** Compute Levenshtein edit distance over Unicode code points. */
export function levenshteinDistance(a: string, b: string): number {
  const ca = Array.from(a);
  const cb = Array.from(b);
  const m = ca.length;
  const n = cb.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = ca[i - 1] === cb[j - 1] ? 0 : 1;
      curr[j] = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n] ?? 0;
}

/** Parse a reader gender suggestion into "m" | "f" | "mf", or null if ambiguous/free-text. */
export function parseGenderFix(raw: string | null): Gender | null {
  if (!raw) return null;
  const s = normalizeNfcString(raw).trim().toLowerCase();
  if (s === "m" || s === "masc" || s === "masculine" || s === "पुल्लिंग") return "m";
  if (s === "f" || s === "fem" || s === "feminine" || s === "स्त्रीलिंग") return "f";
  if (
    s === "mf" ||
    s === "m/f" ||
    s === "f/m" ||
    s === "both" ||
    s === "m or f" ||
    s === "उभयलिंग"
  ) {
    return "mf";
  }
  return null;
}

/** Sanitize optional reader credit name for MoolAcceptV1 (<= 50 chars, no URLs). */
export function sanitizeCreditName(name: string | null | undefined): string | null {
  if (!name) return null;
  const nfc = normalizeNfcString(name).trim();
  if (!nfc || nfc.length > 50 || URL_RE.test(nfc)) return null;
  return nfc;
}

function clonePayload(payload: EntryPayload): EntryPayload {
  return normalizeNfc(JSON.parse(JSON.stringify(payload))) as EntryPayload;
}

interface SpellingMatch {
  field: string;
  path: string;
  before: string;
  after: string;
  translit: string;
  apply: (payload: EntryPayload, senseIdx: number) => void;
}

function findSpellingMatches(
  sense: Sense,
  fixNfc: string,
): { matches: SpellingMatch[]; alreadyPresent: boolean } {
  const matches: SpellingMatch[] = [];
  let alreadyPresent = false;

  const checkWhole = (
    field: string,
    path: string,
    current: string,
    translit: string,
    apply: (p: EntryPayload, si: number) => void,
  ) => {
    const curNfc = normalizeNfcString(current).trim();
    const dist = levenshteinDistance(curNfc, fixNfc);
    if (dist === 0) alreadyPresent = true;
    if (dist > 0 && dist <= 2) {
      matches.push({ field, path, before: curNfc, after: fixNfc, translit, apply });
    }
  };

  checkWhole(
    "Formal Hindi",
    "formal_hindi.devanagari",
    sense.formal_hindi.devanagari,
    sense.formal_hindi.transliteration_simple,
    (p, si) => {
      const s = p.senses[si];
      if (s) s.formal_hindi.devanagari = fixNfc;
    },
  );

  sense.alt_formal_hindi.forEach((alt, idx) => {
    checkWhole(
      `Alt Formal Hindi #${idx + 1}`,
      `alt_formal_hindi[${idx}].devanagari`,
      alt.devanagari,
      alt.transliteration_simple,
      (p, si) => {
        const target = p.senses[si]?.alt_formal_hindi[idx];
        if (target) target.devanagari = fixNfc;
      },
    );
  });

  sense.also_heard.forEach((ah, idx) => {
    checkWhole(
      `Also heard #${idx + 1}`,
      `also_heard[${idx}].devanagari`,
      ah.devanagari,
      ah.roman,
      (p, si) => {
        const target = p.senses[si]?.also_heard[idx];
        if (target) target.devanagari = fixNfc;
      },
    );
  });

  const exampleTokens = normalizeNfcString(sense.example.hindi_devanagari).split(/(\s+)/);
  exampleTokens.forEach((tok, tokIdx) => {
    if (!tok || /^\s+$/.test(tok)) return;
    const m = EDGE_PUNCT_RE.exec(tok);
    if (!m) return;
    const lead = m[1] ?? "";
    const core = m[2] ?? "";
    const trail = m[3] ?? "";
    if (!core || !HAS_DEVANAGARI_RE.test(core)) return;
    const dist = levenshteinDistance(core, fixNfc);
    if (dist > 0 && dist <= 2) {
      matches.push({
        field: "Example sentence",
        path: "example.hindi_devanagari",
        before: core,
        after: fixNfc,
        translit: sense.example.hindi_transliteration_simple,
        apply: (p, si) => {
          const s = p.senses[si];
          if (!s) return;
          const parts = normalizeNfcString(s.example.hindi_devanagari).split(/(\s+)/);
          parts[tokIdx] = `${lead}${fixNfc}${trail}`;
          s.example.hindi_devanagari = parts.join("");
        },
      });
    }
  });

  return { matches, alreadyPresent };
}

/**
 * Deterministically map a feedback item against the current entry snapshot.
 * Runs live `@mool/lint` on every candidate patch before allowing 1-tap accept.
 */
export function mapFeedbackToPatch(
  feedback: ReviewFeedbackPayload,
  entry: Entry | null,
  opts?: MapPatchOptions,
): PatchMapResult {
  if (feedback.reason === "new_word") {
    const headword = normalizeNfcString(feedback.headword).trim();
    return {
      mode: "one_tap_new_word",
      kind: "new_word",
      headword,
      diffs: [{ field: "New word", path: "headword", before: "—", after: headword }],
    };
  }

  if (
    feedback.snapshot != null &&
    opts?.snapshotVersion != null &&
    feedback.snapshot > opts.snapshotVersion
  ) {
    return {
      mode: "needs_refresh",
      reason: "stale_snapshot",
      message: "Your offline dictionary is behind this feedback. Refresh dictionary to review.",
    };
  }

  if (!entry) {
    return {
      mode: "needs_refresh",
      reason: "entry_not_found",
      message: "Entry not found in your offline dictionary. Refresh dictionary to review.",
    };
  }

  const basePayload = clonePayload(entry.published_revision.payload);
  const senseIdx = basePayload.senses.findIndex((s) => s.sense_id === feedback.sense_id);
  const sense = senseIdx >= 0 ? basePayload.senses[senseIdx] : undefined;
  if (!sense) {
    return {
      mode: "needs_refresh",
      reason: "sense_not_found",
      message: "This sense changed in a newer dictionary revision. Refresh dictionary to review.",
    };
  }

  if (feedback.reason === "gender") {
    const parsedGender = parseGenderFix(feedback.fix);
    if (parsedGender && sense.formal_hindi.gender !== parsedGender) {
      const patchedPayload = clonePayload(basePayload);
      const targetSense = patchedPayload.senses[senseIdx];
      if (targetSense) {
        const before = targetSense.formal_hindi.gender ?? "none";
        targetSense.formal_hindi.gender = parsedGender;
        const lint = lintPayload(patchedPayload);
        if (lint.ok) {
          return {
            mode: "one_tap",
            kind: "gender",
            patchedPayload,
            diffs: [
              {
                field: "Gender",
                path: "formal_hindi.gender",
                before,
                after: parsedGender,
              },
            ],
            unchangedTranslit: null,
            lint,
          };
        }
        return {
          mode: "edit_required",
          kind: "gender",
          basePayload,
          sense,
          diffs: [],
          lint,
          reason: lint.errors[0]?.message ?? "Patch failed lint rules",
        };
      }
    }
    return {
      mode: "edit_required",
      kind: "gender",
      basePayload,
      sense,
      diffs: [],
      lint: lintPayload(basePayload),
      reason: "Gender suggestion requires manual edit",
    };
  }

  if (feedback.reason === "spelling") {
    const fixNfc = normalizeNfcString(feedback.fix ?? "").trim();
    if (fixNfc && PURE_DEVANAGARI_RE.test(fixNfc) && HAS_DEVANAGARI_RE.test(fixNfc)) {
      const { matches, alreadyPresent } = findSpellingMatches(sense, fixNfc);
      if (!alreadyPresent && matches.length === 1) {
        const match = matches[0]!;
        const patchedPayload = clonePayload(basePayload);
        match.apply(patchedPayload, senseIdx);
        const lint = lintPayload(patchedPayload);
        if (lint.ok) {
          return {
            mode: "one_tap",
            kind: "spelling",
            patchedPayload,
            diffs: [
              {
                field: match.field,
                path: match.path,
                before: match.before,
                after: match.after,
              },
            ],
            unchangedTranslit: match.translit,
            lint,
          };
        }
        return {
          mode: "edit_required",
          kind: "spelling",
          basePayload,
          sense,
          diffs: [],
          lint,
          reason: lint.errors[0]?.message ?? "Patch failed lint rules",
        };
      }
      return {
        mode: "edit_required",
        kind: "spelling",
        basePayload,
        sense,
        diffs: [],
        lint: lintPayload(basePayload),
        reason: alreadyPresent
          ? "Suggested spelling already present; edit to confirm"
          : matches.length === 0
            ? "No single Devanagari match within 2 edits"
            : "Multiple Devanagari matches found; edit to choose",
      };
    }
    return {
      mode: "edit_required",
      kind: "spelling",
      basePayload,
      sense,
      diffs: [],
      lint: lintPayload(basePayload),
      reason: "Spelling suggestion is not pure Devanagari; edit before accepting",
    };
  }

  return {
    mode: "edit_required",
    kind: feedback.reason,
    basePayload,
    sense,
    diffs: [],
    lint: lintPayload(basePayload),
    reason: "Suggestion requires manual edit before accepting",
  };
}

export type BuildAcceptResult =
  { ok: true; accept: MoolAcceptV1 } | { ok: false; errors: string[] };

/** Build and schema-validate a MoolAcceptV1 payload for POST /v1/review/accept. */
export function buildMoolAcceptV1(
  params:
    | {
        kind: "new_word";
        feedback: ReviewFeedbackPayload;
        includeCredit?: boolean;
      }
    | {
        kind: "edit";
        feedback: ReviewFeedbackPayload;
        entry: Entry;
        patchedPayload: EntryPayload;
        includeCredit?: boolean;
      },
): BuildAcceptResult {
  const credit_name =
    params.includeCredit === false ? null : sanitizeCreditName(params.feedback.name);

  const candidate: MoolAcceptV1 =
    params.kind === "new_word"
      ? {
          v: 1,
          schema: "mool-accept-v1",
          action: "accept_new_word",
          feedback_id: params.feedback.feedback_id,
          headword: normalizeNfcString(params.feedback.headword).trim(),
          credit_name,
        }
      : {
          v: 1,
          schema: "mool-accept-v1",
          action: "accept",
          feedback_id: params.feedback.feedback_id,
          entry_id: params.entry.entry_id,
          base_revision_id: params.entry.published_revision.revision_id,
          sense_id: params.feedback.sense_id ?? "",
          patched_payload: normalizeNfc(params.patchedPayload) as EntryPayload,
          credit_name,
        };

  const v = validateMoolAcceptV1(candidate);
  return v.ok ? { ok: true, accept: v.value } : { ok: false, errors: v.errors };
}
