import { canonicalJson, computePayloadSha256, utf8Bytes } from "./canonical.js";
import {
  ALSO_HEARD_KINDS,
  AUTHOR_TYPES,
  CREDIT_STATUSES,
  DRAFT_CONFIDENCE_VALUES,
  EXPERT_ROLES,
  EXPERT_STATUSES,
  GENDER_VALUES,
  POS_VALUES,
  REVIEW_STATUSES,
  SELF_APPROVAL_BASES,
  SOURCE_TYPES,
  type CreditEntry,
  type CreditsRegistry,
  type Draft,
  type DraftRevision,
  type Entry,
  type EntryPayload,
  type ExpertsRegistry,
  type MoolAcceptAttestedV1,
  type MoolAcceptV1,
  type ProvenanceItem,
  type Revision,
} from "./types.js";

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const SHA256_RE = /^[0-9a-f]{64}$/;
const FB_RE = /^feedback:[^\s]+$/;
const URL_RE = /https?:\/\/|www\./i;
const HANDLE_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const isEnum = <T extends string>(v: unknown, a: readonly T[]): v is T =>
  typeof v === "string" && (a as readonly string[]).includes(v);
const isPosInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 1;
const res = <T>(e: string[], v: unknown): ValidationResult<T> =>
  e.length === 0 ? { ok: true, value: v as T } : { ok: false, errors: e };

function str(
  e: string[],
  p: string,
  v: unknown,
  req = true,
  max?: number,
  noUrl = false,
): v is string {
  if (typeof v !== "string") return (e.push(`${p}: expected string`), false);
  if (req && v.trim().length === 0) return (e.push(`${p}: must be non-empty`), false);
  if (max !== undefined && v.length > max) return (e.push(`${p}: exceeds max ${max}`), false);
  if (noUrl && URL_RE.test(v)) return (e.push(`${p}: URLs not allowed`), false);
  return true;
}

const strs = (e: string[], p: string, o: Obj, keys: readonly string[], max?: number) =>
  keys.forEach((k) => str(e, `${p}.${k}`, o[k], true, max));
const optStrs = (
  e: string[],
  p: string,
  o: Obj,
  keys: readonly string[],
  max?: number,
  req = true,
) =>
  keys.forEach((k) => {
    if (o[k] !== null) str(e, `${p}.${k}`, o[k], req, max);
  });
const bools = (e: string[], p: string, o: Obj, keys: readonly string[]) =>
  keys.forEach((k) => {
    if (typeof o[k] !== "boolean") e.push(`${p}.${k}: expected boolean`);
  });

function arr(
  e: string[],
  p: string,
  v: unknown,
  fn: (item: unknown, path: string) => void,
  nonEmpty = false,
): void {
  if (!Array.isArray(v)) e.push(`${p}: expected array`);
  else if (nonEmpty && v.length === 0) e.push(`${p}: expected non-empty array`);
  else v.forEach((item, i) => fn(item, `${p}[${i}]`));
}

const FORMAL_HINDI_KEYS = ["devanagari", "transliteration_simple", "gender"] as const;
const ALSO_HEARD_KEYS = ["devanagari", "roman", "kind", "note"] as const;

function checkFormalHindi(e: string[], p: string, v: unknown, reqGender: boolean): void {
  if (!isObj(v)) return void e.push(`${p}: expected object`);
  noExtraKeys(e, p, v, FORMAL_HINDI_KEYS);
  strs(e, p, v, ["devanagari", "transliteration_simple"]);
  if (v["gender"] === null) {
    if (reqGender) e.push(`${p}.gender: required for noun`);
  } else if (!isEnum(v["gender"], GENDER_VALUES)) e.push(`${p}.gender: invalid`);
}

const PAYLOAD_KEYS = ["schema_version", "headword", "senses"] as const;
const SENSE_KEYS = [
  "sense_id",
  "sense_order",
  "pos",
  "english_gloss",
  "formal_hindi",
  "alt_formal_hindi",
  "also_heard",
  "example",
  "usage_note",
] as const;
const EXAMPLE_KEYS = ["hindi_devanagari", "hindi_transliteration_simple", "english"] as const;

function noExtraKeys(e: string[], p: string, o: Obj, allowed: readonly string[]): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) e.push(`${p}.${k}: unknown key`);
  }
}

function checkPayload(e: string[], p: string, v: unknown): void {
  if (!isObj(v)) return void e.push(`${p}: expected object`);
  const startErrors = e.length;
  noExtraKeys(e, p, v, PAYLOAD_KEYS);
  if (v["schema_version"] !== 1) e.push(`${p}.schema_version: expected 1`);
  str(e, `${p}.headword`, v["headword"]);
  arr(
    e,
    `${p}.senses`,
    v["senses"],
    (s, sp) => {
      if (!isObj(s)) return void e.push(`${sp}: expected object`);
      noExtraKeys(e, sp, s, SENSE_KEYS);
      strs(e, sp, s, ["sense_id", "english_gloss"]);
      if (!isPosInt(s["sense_order"])) e.push(`${sp}.sense_order: expected positive int`);
      if (!isEnum(s["pos"], POS_VALUES)) e.push(`${sp}.pos: invalid`);
      checkFormalHindi(e, `${sp}.formal_hindi`, s["formal_hindi"], s["pos"] === "noun");
      arr(e, `${sp}.alt_formal_hindi`, s["alt_formal_hindi"], (a, ap) =>
        checkFormalHindi(e, ap, a, false),
      );
      arr(e, `${sp}.also_heard`, s["also_heard"], (h, hp) => {
        if (!isObj(h)) return void e.push(`${hp}: expected object`);
        noExtraKeys(e, hp, h, ALSO_HEARD_KEYS);
        strs(e, hp, h, ["devanagari", "roman"]);
        if (!isEnum(h["kind"], ALSO_HEARD_KINDS)) e.push(`${hp}.kind: invalid`);
        str(e, `${hp}.note`, h["note"], false, 500);
      });
      if (!isObj(s["example"])) e.push(`${sp}.example: expected object`);
      else {
        noExtraKeys(e, `${sp}.example`, s["example"], EXAMPLE_KEYS);
        strs(
          e,
          `${sp}.example`,
          s["example"],
          ["hindi_devanagari", "hindi_transliteration_simple", "english"],
          500,
        );
      }
      str(e, `${sp}.usage_note`, s["usage_note"], false, 500);
    },
    true,
  );
  if (Array.isArray(v["senses"]) && v["senses"].length > 8) e.push(`${p}.senses: max 8 senses`);
  if (e.length === startErrors && utf8Bytes(canonicalJson(v)).length > 16384)
    e.push(`${p}: exceeds 16384 bytes`);
}

function checkProv(e: string[], p: string, v: unknown): void {
  if (!isObj(v)) return void e.push(`${p}: expected object`);
  if (!isEnum(v["source_type"], SOURCE_TYPES)) e.push(`${p}.source_type: invalid`);
  if (
    str(e, `${p}.source_ref`, v["source_ref"]) &&
    v["source_type"] === "reader_feedback" &&
    !FB_RE.test(v["source_ref"])
  ) {
    e.push(`${p}.source_ref: must match feedback:<opaque_id>`);
  }
  if (
    v["dump_date"] !== undefined &&
    v["dump_date"] !== null &&
    typeof v["dump_date"] !== "string"
  ) {
    e.push(`${p}.dump_date: expected string or null`);
  }
  str(e, `${p}.licence_spdx`, v["licence_spdx"]);
}

function checkRev(e: string[], p: string, v: unknown): v is Revision {
  if (!isObj(v)) return (e.push(`${p}: expected object`), false);
  if ("draft_meta" in v) e.push(`${p}.draft_meta: not allowed`);
  strs(e, p, v, ["revision_id", "licence_spdx", "created_at"]);
  if (!isPosInt(v["revision_number"])) e.push(`${p}.revision_number: expected positive int`);
  if (typeof v["content_sha256"] !== "string" || !SHA256_RE.test(v["content_sha256"]))
    e.push(`${p}.content_sha256: invalid`);
  if (!isEnum(v["author_type"], AUTHOR_TYPES)) e.push(`${p}.author_type: invalid`);
  if (v["self_approval_basis"] !== null && !isEnum(v["self_approval_basis"], SELF_APPROVAL_BASES))
    e.push(`${p}.self_approval_basis: invalid`);
  if (!isEnum(v["review_status"], REVIEW_STATUSES)) e.push(`${p}.review_status: invalid`);
  str(e, `${p}.change_summary`, v["change_summary"], false, 500);
  optStrs(e, p, v, [
    "parent_revision_id",
    "author_handle",
    "author_model",
    "reviewer_handle",
    "reviewed_at",
  ]);
  if (v["review_notes"] !== null) str(e, `${p}.review_notes`, v["review_notes"], false, 500);
  arr(e, `${p}.provenance`, v["provenance"], (item, ip) => checkProv(e, ip, item), true);
  const payloadStartErrors = e.length;
  checkPayload(e, `${p}.payload`, v["payload"]);
  if (
    e.length === payloadStartErrors &&
    typeof v["content_sha256"] === "string" &&
    SHA256_RE.test(v["content_sha256"]) &&
    v["content_sha256"] !== computePayloadSha256(v["payload"] as EntryPayload)
  ) {
    e.push(`${p}.content_sha256: mismatch`);
  }
  return true;
}

function checkHeader(e: string[], v: Obj): void {
  if (v["schema_version"] !== 1) e.push("schema_version: expected 1");
  for (const k of ["entry_id", "headword", "headword_norm"] as const) str(e, k, v[k]);
  if (v["tier"] !== 1 && v["tier"] !== 2) e.push("tier: expected 1 or 2");
  if (v["freq_rank"] !== null && !isPosInt(v["freq_rank"]))
    e.push("freq_rank: expected positive int or null");
}

export const validateEntryPayload = (d: unknown): ValidationResult<EntryPayload> => {
  const e: string[] = [];
  return (checkPayload(e, "payload", d), res(e, d));
};

export const validateProvenanceItem = (d: unknown): ValidationResult<ProvenanceItem> => {
  const e: string[] = [];
  return (checkProv(e, "provenance", d), res(e, d));
};

export function validateEntry(d: unknown): ValidationResult<Entry> {
  if (!isObj(d)) return { ok: false, errors: ["entry: expected object"] };
  const e: string[] = [];
  if ("draft_meta" in d || "draft_revision" in d) e.push("entry: draft fields not allowed");
  checkHeader(e, d);
  if (typeof d["is_archived"] !== "boolean") e.push("is_archived: expected boolean");
  if (checkRev(e, "published_revision", d["published_revision"])) {
    const pub = d["published_revision"];
    if (pub.review_status === "approved") {
      const rh: unknown = pub.reviewer_handle;
      if (typeof rh !== "string" || !rh.trim())
        e.push("published_revision.reviewer_handle: must be non-null");
    } else if (pub.review_status === "ai_draft") {
      const hasAiSeed =
        Array.isArray(pub.provenance) &&
        pub.provenance.some((p) => isObj(p) && p["source_type"] === "ai_seed");
      if (
        pub.author_type !== "ai_seed" ||
        pub.author_handle !== null ||
        pub.reviewer_handle !== null ||
        pub.reviewed_at !== null ||
        pub.self_approval_basis !== null ||
        typeof pub.author_model !== "string" ||
        !pub.author_model.trim() ||
        pub.revision_number !== 1 ||
        pub.parent_revision_id !== null ||
        !hasAiSeed
      ) {
        e.push("published_revision: invalid ai_draft metadata");
      }
      if (!Array.isArray(d["revision_history"]) || d["revision_history"].length !== 0) {
        e.push("revision_history: must be empty for ai_draft");
      }
    } else {
      e.push("published_revision.review_status: must be approved or ai_draft");
    }
  }
  arr(e, "revision_history", d["revision_history"], (r, rp) => {
    if (checkRev(e, rp, r) && r.review_status !== "superseded" && r.review_status !== "approved") {
      e.push(`${rp}.review_status: must be superseded or approved`);
    }
  });
  return res(e, d);
}

export function validateDraft(d: unknown): ValidationResult<Draft> {
  if (!isObj(d)) return { ok: false, errors: ["draft: expected object"] };
  const e: string[] = [];
  checkHeader(e, d);
  if (d["is_archived"] !== undefined && typeof d["is_archived"] !== "boolean")
    e.push("is_archived: expected boolean");
  if (checkRev(e, "draft_revision", d["draft_revision"])) {
    const dr = d["draft_revision"] as DraftRevision;
    if (
      dr.author_type !== "ai_seed" ||
      dr.author_handle !== null ||
      typeof dr.author_model !== "string" ||
      !dr.author_model.trim() ||
      dr.reviewer_handle !== null ||
      dr.review_status !== "draft"
    ) {
      e.push("draft_revision: invalid draft metadata");
    }
  }
  const m = d["draft_meta"];
  if (!isObj(m)) e.push("draft_meta: expected object");
  else {
    if (!isEnum(m["draft_confidence"], DRAFT_CONFIDENCE_VALUES))
      e.push("draft_meta.draft_confidence: invalid");
    if (m["reviewer_flag"] !== null && typeof m["reviewer_flag"] !== "string")
      e.push("draft_meta.reviewer_flag: expected string or null");
    arr(e, "draft_meta.lint_warnings", m["lint_warnings"], (w, wp) => {
      if (typeof w !== "string") e.push(`${wp}: expected string`);
    });
    if (typeof m["needs_second_opinion"] !== "boolean")
      e.push("draft_meta.needs_second_opinion: expected boolean");
  }
  return res(e, d);
}

export function validateExpertsRegistry(d: unknown): ValidationResult<ExpertsRegistry> {
  if (!isObj(d)) return { ok: false, errors: ["experts: expected object"] };
  const e: string[] = [];
  if (d["schema_version"] !== 1) e.push("schema_version: expected 1");
  const seenHandles = new Set<string>();
  arr(e, "experts", d["experts"], (x, p) => {
    if (!isObj(x)) return void e.push(`${p}: expected object`);
    strs(e, p, x, [
      "handle",
      "contributor_terms_version",
      "contributor_terms_accepted_at",
      "created_at",
    ]);
    if (typeof x["handle"] === "string" && x["handle"].trim().length > 0) {
      if (!HANDLE_RE.test(x["handle"])) {
        e.push(`${p}.handle: must match /^[a-z0-9][a-z0-9_-]{1,31}$/`);
      } else {
        const lower = x["handle"].toLowerCase();
        if (seenHandles.has(lower)) e.push(`${p}.handle: duplicate handle '${x["handle"]}'`);
        seenHandles.add(lower);
      }
    }
    if (x["github_username"] === null) {
      if (x["role"] === "admin") e.push(`${p}.github_username: required for admin`);
    } else str(e, `${p}.github_username`, x["github_username"]);
    str(e, `${p}.display_name`, x["display_name"], true, 50, true);
    str(e, `${p}.bio`, x["bio"], false, 300, true);
    if (!isEnum(x["role"], EXPERT_ROLES)) e.push(`${p}.role: invalid`);
    if (!isEnum(x["status"], EXPERT_STATUSES)) e.push(`${p}.status: invalid`);
    bools(e, p, x, ["is_hindi_expert", "anonymize_attribution"]);
  });
  return res(e, d);
}

export function validateCreditsRegistry(d: unknown): ValidationResult<CreditsRegistry> {
  if (!isObj(d)) return { ok: false, errors: ["credits: expected object"] };
  const e: string[] = [];
  if (d["schema_version"] !== 1) e.push("schema_version: expected 1");
  if (!isObj(d["credits"])) e.push("credits: expected object");
  else {
    for (const [k, v] of Object.entries(d["credits"])) {
      if (!FB_RE.test(k)) e.push(`credits[${k}]: invalid key`);
      if (!isObj(v)) e.push(`credits[${k}]: expected object`);
      else {
        const c = v as Partial<CreditEntry>;
        str(e, `credits[${k}].name`, c.name, true, 50, true);
        if (!isEnum(c.status, CREDIT_STATUSES)) e.push(`credits[${k}].status: invalid`);
      }
    }
  }
  return res(e, d);
}

export function validateMoolAcceptV1(d: unknown): ValidationResult<MoolAcceptV1> {
  if (!isObj(d)) return { ok: false, errors: ["mool-accept-v1: expected object"] };
  const e: string[] = [];
  if (d["v"] !== 1) e.push("v: expected 1");
  if (d["schema"] !== "mool-accept-v1") e.push("schema: expected mool-accept-v1");
  if (str(e, "feedback_id", d["feedback_id"]) && !FB_RE.test(d["feedback_id"]))
    e.push("feedback_id: must match feedback:<opaque_id>");
  if (d["credit_name"] !== null) str(e, "credit_name", d["credit_name"], true, 50, true);
  if (d["action"] === "accept") {
    for (const k of ["entry_id", "base_revision_id", "sense_id"] as const) str(e, k, d[k]);
    checkPayload(e, "patched_payload", d["patched_payload"]);
  } else if (d["action"] === "accept_new_word") str(e, "headword", d["headword"]);
  else e.push("action: expected accept or accept_new_word");
  return res(e, d);
}

export function validateMoolAcceptAttestedV1(d: unknown): ValidationResult<MoolAcceptAttestedV1> {
  if (!isObj(d)) return { ok: false, errors: ["mool-accept-attested-v1: expected object"] };
  const e: string[] = [];
  if (d["v"] !== 1) e.push("v: expected 1");
  if (d["schema"] !== "mool-accept-attested-v1") e.push("schema: expected mool-accept-attested-v1");
  if (!isPosInt(d["issue_number"])) e.push("issue_number: expected positive int");
  for (const k of ["reviewer_handle", "reviewer_device_id"] as const) str(e, k, d[k]);
  if (str(e, "attested_at", d["attested_at"]) && Number.isNaN(Date.parse(d["attested_at"])))
    e.push("attested_at: invalid ISO timestamp");
  if (typeof d["attestation_hmac"] !== "string" || !SHA256_RE.test(d["attestation_hmac"]))
    e.push("attestation_hmac: expected 64-char lowercase hex");
  const inner = validateMoolAcceptV1(d["accept"]);
  if (!inner.ok) inner.errors.forEach((err) => e.push(`accept.${err}`));
  return res(e, d);
}
