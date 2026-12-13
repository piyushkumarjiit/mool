import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { lintPayload, lintRevisionMeta, type LintIssue } from "@mool/lint";
import {
  ALSO_HEARD_KINDS,
  computePayloadSha256,
  GENDER_VALUES,
  normalizeNfc,
  normalizeNfcString,
  POS_VALUES,
  sha256Hex,
  validateEntry,
  validateExpertsRegistry,
  type AlsoHeard,
  type Entry,
  type EntryPayload,
  type Expert,
  type Gender,
  type PartOfSpeech,
  type Revision,
} from "@mool/schema";

export interface SuggestionEvent {
  issue: { number: number; user?: { login?: string | null } | null; body?: string | null };
  sender?: { login?: string | null } | null;
}
export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const normalizeHeadword = (hw: string): string =>
  hw
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "entry";

const makeId = (prefix: string, seed: string): string =>
  sha256Hex(`${prefix}:${seed}`).slice(0, 26).toUpperCase();

function parseSections(body: string): Map<string, string> {
  const sections = new Map<string, string>();
  let cur: string | null = null;
  let buf: string[] = [];
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    const m = /^###\s+(.+?)\s*$/.exec(line);
    if (m) {
      if (cur !== null) sections.set(cur, buf.join("\n").trim());
      cur = m[1]!;
      buf = [];
    } else if (cur !== null) buf.push(line);
  }
  if (cur !== null) sections.set(cur, buf.join("\n").trim());
  return sections;
}

const val = (s: Map<string, string>, label: string): string => {
  const raw = s.get(label) ?? "";
  return raw === "_No response_" ? "" : normalizeNfcString(raw).trim();
};

function parseAlsoHeard(raw: string): ParseResult<AlsoHeard[]> {
  if (!raw) return { ok: true, value: [] };
  const items: AlsoHeard[] = [];
  for (const t of raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)) {
    const parts = t.split("|").map((p) => p.trim());
    if (parts.length < 3 || parts.length > 4)
      return { ok: false, error: `Malformed also_heard: ${t}` };
    const [devanagari = "", roman = "", kind = "", note = ""] = parts;
    if (!devanagari || !roman || !(ALSO_HEARD_KINDS as readonly string[]).includes(kind)) {
      return { ok: false, error: `Invalid also_heard entry: ${t}` };
    }
    items.push({ devanagari, roman, kind: kind as AlsoHeard["kind"], note });
  }
  return { ok: true, value: items };
}

export function parseIssueFormBody(body: string) {
  if (!body?.trim()) return { ok: false as const, error: "Issue body is empty" };
  const s = parseSections(body);
  const labels = [
    "Headword",
    "Part of speech",
    "English gloss",
    "Formal Hindi (Devanagari)",
    "Formal Hindi (transliteration)",
    "Gender",
    "Example sentence (Hindi Devanagari)",
    "Example sentence (transliteration)",
    "Example sentence (English)",
    "Change summary",
  ] as const;
  const v = labels.map((l) => val(s, l));
  if (v.some((x) => !x))
    return { ok: false as const, error: "Missing required issue form field(s)" };
  const terms = val(s, "Contributor Terms v1");
  if ((terms.match(/^-\s+\[[xX]\]\s+/gm) ?? []).length < 3 || /^-\s+\[\s\]\s+/m.test(terms)) {
    return { ok: false as const, error: "All Contributor Terms v1 checkboxes must be checked" };
  }
  const [headword, pos, english_gloss, dev, trans, genderRaw, exHi, exTr, exEn, change_summary] =
    v as string[];
  if (!(POS_VALUES as readonly string[]).includes(pos!))
    return { ok: false as const, error: `Invalid pos: ${pos}` };
  if (genderRaw !== "none" && !(GENDER_VALUES as readonly string[]).includes(genderRaw!)) {
    return { ok: false as const, error: `Invalid gender: ${genderRaw}` };
  }
  if (change_summary!.length > 500) {
    return { ok: false as const, error: "Change summary must be at most 500 characters" };
  }
  const also = parseAlsoHeard(val(s, "Also heard (optional)"));
  if (!also.ok) return also;
  return {
    ok: true as const,
    value: {
      headword: headword!,
      pos: pos as PartOfSpeech,
      english_gloss: english_gloss!,
      formal_hindi: {
        devanagari: dev!,
        transliteration_simple: trans!,
        gender: genderRaw === "none" ? null : (genderRaw as Gender),
      },
      also_heard: also.value,
      example: { hindi_devanagari: exHi!, hindi_transliteration_simple: exTr!, english: exEn! },
      usage_note: val(s, "Usage note (optional)"),
      change_summary: change_summary!,
    },
  };
}

export function findActiveExpert(regData: unknown, login: string): ParseResult<Expert> {
  const reg = validateExpertsRegistry(regData);
  if (!reg.ok) return { ok: false, error: `Invalid experts registry: ${reg.errors.join("; ")}` };
  const target = login.trim().toLowerCase();
  const expert = target
    ? reg.value.experts.find(
        (e) => e.github_username !== null && e.github_username.toLowerCase() === target,
      )
    : undefined;
  if (!expert) return { ok: false, error: `Author '${login}' is not an invited expert` };
  if (expert.status !== "active" || expert.contributor_terms_version !== "v1") {
    return {
      ok: false,
      error: `Expert '${expert.handle}' is not active with Contributor Terms v1`,
    };
  }
  return { ok: true, value: expert };
}

export function processSuggestionEvent(opts: {
  event: SuggestionEvent;
  rootDir: string;
  nowIso?: string;
}): ParseResult<{
  headwordNorm: string;
  entryPath: string;
  entry: Record<string, unknown>;
  expert: Expert;
}> {
  const expertsData = JSON.parse(
    readFileSync(join(opts.rootDir, "data/experts.json"), "utf8"),
  ) as unknown;
  const issueLogin = opts.event.issue.user?.login ?? "";
  if (
    opts.event.sender != null &&
    (opts.event.sender.login ?? "").trim().toLowerCase() !== issueLogin.trim().toLowerCase()
  ) {
    return { ok: false, error: "Event sender does not match issue author" };
  }
  const expertRes = findActiveExpert(expertsData, issueLogin);
  if (!expertRes.ok) return expertRes;
  const parsedRes = parseIssueFormBody(opts.event.issue.body ?? "");
  if (!parsedRes.ok) return parsedRes;

  const p = parsedRes.value;
  const headwordNorm = normalizeHeadword(p.headword);
  const entryPath = `data/entries/${headwordNorm}.json`;
  const entryAbs = join(opts.rootDir, entryPath);
  let existing: Entry | null = null;
  if (existsSync(entryAbs)) {
    const res = validateEntry(JSON.parse(readFileSync(entryAbs, "utf8")) as unknown);
    if (!res.ok) return { ok: false, error: `Existing entry invalid: ${res.errors.join("; ")}` };
    existing = res.value;
  }

  const prevSenses = existing?.published_revision.payload.senses ?? [];
  const nextOrder = prevSenses.length + 1;
  const sense = {
    sense_id: makeId("sense", `${headwordNorm}:${nextOrder}:${opts.event.issue.number}`),
    sense_order: nextOrder,
    pos: p.pos,
    english_gloss: p.english_gloss,
    formal_hindi: p.formal_hindi,
    alt_formal_hindi: [],
    also_heard: p.also_heard,
    example: p.example,
    usage_note: p.usage_note,
  };
  const payload: EntryPayload = normalizeNfc({
    schema_version: 1,
    headword: p.headword,
    senses: [...prevSenses, sense],
  });
  const lint = lintPayload(payload);
  if (!lint.ok)
    return { ok: false, error: lint.errors.map((e) => `${e.rule}: ${e.message}`).join("; ") };

  const revNum = existing ? existing.published_revision.revision_number + 1 : 1;
  const publishedRevision: Revision = {
    revision_id: makeId("rev", `${headwordNorm}:${revNum}:${opts.event.issue.number}`),
    revision_number: revNum,
    parent_revision_id: existing?.published_revision.revision_id ?? null,
    content_sha256: computePayloadSha256(payload),
    licence_spdx: "CC-BY-SA-4.0",
    author_type: "human",
    author_handle: expertRes.value.handle,
    author_model: null,
    reviewer_handle: null,
    self_approval_basis: null,
    review_status: "submitted",
    change_summary: p.change_summary,
    review_notes: null,
    created_at: opts.nowIso ?? new Date().toISOString(),
    reviewed_at: null,
    provenance: [
      {
        source_type: "human_original",
        source_ref: `issue:${opts.event.issue.number}`,
        dump_date: null,
        licence_spdx: "CC-BY-SA-4.0",
      },
    ],
    payload,
  };
  const metaIssues: LintIssue[] = [];
  lintRevisionMeta(publishedRevision, "published_revision", metaIssues);
  const metaErrors = metaIssues.filter((i) => i.severity === "error");
  if (metaErrors.length > 0) {
    return { ok: false, error: metaErrors.map((e) => `${e.rule}: ${e.message}`).join("; ") };
  }
  const entry: Record<string, unknown> = {
    schema_version: 1,
    entry_id: existing?.entry_id ?? makeId("entry", headwordNorm),
    headword: p.headword,
    headword_norm: headwordNorm,
    tier: existing?.tier ?? 2,
    freq_rank: existing?.freq_rank ?? null,
    is_archived: existing?.is_archived ?? false,
    published_revision: publishedRevision,
    revision_history: existing
      ? [
          ...existing.revision_history,
          { ...existing.published_revision, review_status: "superseded" as const },
        ]
      : [],
  };
  return { ok: true, value: { headwordNorm, entryPath, entry, expert: expertRes.value } };
}

export function runCli(argv: string[] = process.argv.slice(2)): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      event: { type: "string" },
      root: { type: "string", default: process.cwd() },
      "pr-body-out": { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const eventPath = values.event ?? process.env["GITHUB_EVENT_PATH"];
  if (!eventPath) throw new Error("Missing --event or GITHUB_EVENT_PATH");
  const rootDir = resolve(values.root);
  const event = JSON.parse(readFileSync(resolve(eventPath), "utf8")) as SuggestionEvent;
  const res = processSuggestionEvent({ event, rootDir });
  if (!res.ok) {
    console.error(`suggestion-to-pr: rejected: ${res.error}`);
    process.exitCode = 1;
    return;
  }
  const { headwordNorm, entryPath, entry, expert } = res.value;
  if (!values["dry-run"]) {
    mkdirSync(dirname(join(rootDir, entryPath)), { recursive: true });
    writeFileSync(join(rootDir, entryPath), `${JSON.stringify(entry, null, 2)}\n`);
  }
  if (values["pr-body-out"]) {
    const body = `Automated entry suggestion from issue #${event.issue.number} by @${expert.github_username} (\`${expert.handle}\`).\n\nCloses #${event.issue.number}\n\n### Reviewer checklist\n- Verify Hindi content, transliteration, and example sentence.\n- Set \`published_revision.reviewer_handle\`, \`reviewed_at\`, and \`review_status: "approved"\` before merging.\n`;
    writeFileSync(resolve(values["pr-body-out"]), body);
  }
  if (process.env["GITHUB_OUTPUT"]) {
    writeFileSync(
      process.env["GITHUB_OUTPUT"],
      `headword_norm=${headwordNorm}\nentry_path=${entryPath}\nbranch=suggest/issue-${event.issue.number}-${headwordNorm}\n`,
      { flag: "a" },
    );
  }
  console.log(`suggestion-to-pr: prepared ${entryPath} (issue #${event.issue.number})`);
}
