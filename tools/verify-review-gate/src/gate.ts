import { lintEntry } from "@mool/lint";
import {
  canonicalJson,
  validateCreditsRegistry,
  validateDraft,
  validateEntry,
  validateExpertsRegistry,
  type Draft,
  type Entry,
  type Expert,
  type ExpertsRegistry,
} from "@mool/schema";

export type GateRule = "F1" | "F2" | "F6" | "F7" | "F8";
export interface GateViolation {
  rule: GateRule;
  path: string;
  message: string;
}
export interface GateResult {
  ok: boolean;
  violations: GateViolation[];
}
export interface GateInput {
  headEntries: Record<string, unknown>;
  baseEntries: Record<string, unknown>;
  baseDrafts: Record<string, unknown>;
  headDrafts: Record<string, unknown>;
  experts: unknown;
  baseExperts?: unknown;
  baseCredits?: unknown;
  headCredits?: unknown;
  changedFiles: string[];
  codeownersText?: string;
  prAuthorLogin?: string | null;
  botLogin?: string;
}

const PROTECTED_FILES = ["data/experts.json", "CODEOWNERS"] as const;
const DEFAULT_BOT_LOGIN = "mool-bot[bot]";
const FB_REF_RE = /^feedback:[^\s]+$/;
const isBotLogin = (input: GateInput): boolean =>
  Boolean(input.prAuthorLogin) &&
  input.prAuthorLogin!.toLowerCase() === (input.botLogin ?? DEFAULT_BOT_LOGIN).toLowerCase();

function globToRegex(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    if (glob[i] === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (glob[i] === "*") {
      out += "[^/]*";
    } else if (glob[i] === "?") {
      out += "[^/]";
    } else {
      out += glob[i]!.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return out;
}

function codeownersPatternMatches(pattern: string, target: string): boolean {
  const isDir = pattern.endsWith("/");
  const stripped = isDir ? pattern.slice(0, -1) : pattern;
  const hasLeadingSlash = stripped.startsWith("/");
  const body = hasLeadingSlash ? stripped.slice(1) : stripped;
  if (!body) return false;
  const anchored = hasLeadingSlash || body.includes("/");
  const re = globToRegex(body);
  if (isDir) {
    return new RegExp(anchored ? `^${re}/.+` : `(?:^|/)${re}/.+`).test(target);
  }
  return new RegExp(anchored ? `^${re}$` : `(?:^|/)${re}$`).test(target);
}

function getCodeownersForPath(text: string, target: string): Set<string> {
  let handles = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const [pattern = "", ...owners] = line.split(/\s+/);
    if (pattern && codeownersPatternMatches(pattern, target)) {
      handles = new Set<string>();
      for (const t of owners) {
        if (t.startsWith("@") && t.length > 1) handles.add(t.slice(1).toLowerCase());
      }
    }
  }
  return handles;
}

function claimRemovedAiSeedDraft(
  ids: string[],
  headwordNorm: string,
  base: Record<string, unknown>,
  head: Record<string, unknown>,
  claimedKeys: Set<string>,
  expectedSha256?: string,
): Draft | null {
  for (const [key, raw] of Object.entries(base)) {
    if (key in head || claimedKeys.has(key)) continue;
    const v = validateDraft(raw);
    if (
      v.ok &&
      v.value.headword_norm === headwordNorm &&
      ids.includes(v.value.draft_revision.revision_id) &&
      v.value.draft_revision.author_type === "ai_seed" &&
      (expectedSha256 === undefined || v.value.draft_revision.content_sha256 === expectedSha256)
    ) {
      claimedKeys.add(key);
      return v.value;
    }
  }
  return null;
}

function activeCodeownersAdmins(
  reg: ExpertsRegistry,
  codeownersText: string,
  target: string,
): Expert[] {
  const owners = getCodeownersForPath(codeownersText, target);
  return reg.experts.filter(
    (e) =>
      e.status === "active" &&
      e.role === "admin" &&
      e.github_username !== null &&
      owners.has(e.github_username.toLowerCase()),
  );
}

function checkRegistry(
  input: GateInput,
  headReg: ExpertsRegistry,
  baseReg: ExpertsRegistry,
  out: GateViolation[],
): void {
  const bot = isBotLogin(input);
  const protectedList = bot ? PROTECTED_FILES : [...PROTECTED_FILES, "data/credits.json"];
  const changedProtected = protectedList.filter((f) => input.changedFiles.includes(f));
  if (changedProtected.length === 0) return;

  // Live PR approval by a CODEOWNERS admin is enforced by GitHub Ruleset 2 (review-required, spec v3.1 §4.5).
  const headCodeowners = input.codeownersText ?? "";
  if (headReg.experts.length > 0 || baseReg.experts.length > 0) {
    const requiredFiles = changedProtected.includes("data/credits.json")
      ? protectedList
      : PROTECTED_FILES;
    for (const file of requiredFiles) {
      const headAdmins = activeCodeownersAdmins(headReg, headCodeowners, file);
      if (headAdmins.length === 0) {
        out.push({
          rule: "F7",
          path: "CODEOWNERS",
          message: `CODEOWNERS must retain an active admin from experts.json for ${file}`,
        });
      }
    }
  }
}

const ENTRY_FILE_RE = /^data\/entries\/.+\.json$/;
const REQUESTED_WORDS_FILE = "tools/seed/requested-words.txt";
const CREDITS_FILE = "data/credits.json";
const MAX_BOT_ENTRIES = 50;

function checkBotScope(
  input: GateInput,
  usesReaderFeedback: boolean,
  referencedFeedbackIds: Set<string>,
  out: GateViolation[],
): void {
  if (!isBotLogin(input) && !usesReaderFeedback) return;
  const files = input.changedFiles;
  const hasCredits = files.includes(CREDITS_FILE);
  const hasRequestedWords = files.includes(REQUESTED_WORDS_FILE);
  const entryFiles = files.filter((f) => ENTRY_FILE_RE.test(f));
  const invalidFiles = files.filter(
    (f) => !ENTRY_FILE_RE.test(f) && f !== CREDITS_FILE && f !== REQUESTED_WORDS_FILE,
  );
  if (invalidFiles.length > 0) {
    out.push({
      rule: "F2",
      path: invalidFiles[0]!,
      message:
        "Bot/reader_feedback PR may only touch data/entries/*.json (1..50), optional data/credits.json, and optional tools/seed/requested-words.txt",
    });
  } else if (entryFiles.length > MAX_BOT_ENTRIES) {
    out.push({
      rule: "F2",
      path: entryFiles[MAX_BOT_ENTRIES] ?? "PR",
      message: `Bot/reader_feedback PR may touch at most ${MAX_BOT_ENTRIES} entries`,
    });
  } else if (entryFiles.length === 0 && !hasRequestedWords) {
    out.push({
      rule: "F2",
      path: files[0] ?? "PR",
      message:
        "Bot/reader_feedback PR must touch at least 1 entry or tools/seed/requested-words.txt",
    });
  } else if (hasCredits && entryFiles.length === 0) {
    out.push({
      rule: "F2",
      path: CREDITS_FILE,
      message: "Bot/reader_feedback PR cannot touch data/credits.json without an entry",
    });
  }
  if (!hasCredits) return;
  if (input.headCredits === undefined) {
    out.push({
      rule: "F2",
      path: CREDITS_FILE,
      message: "Bot PR cannot delete credits.json",
    });
    return;
  }
  const bRes = validateCreditsRegistry(input.baseCredits ?? { schema_version: 1, credits: {} });
  const hRes = validateCreditsRegistry(input.headCredits);
  if (!bRes.ok || !hRes.ok) {
    out.push({ rule: "F1", path: CREDITS_FILE, message: "Invalid credits.json schema" });
    return;
  }
  const [bMap, hMap] = [bRes.value.credits, hRes.value.credits];
  const mutated = Object.entries(bMap).some(
    ([k, v]) => !(k in hMap) || canonicalJson(hMap[k]) !== canonicalJson(v),
  );
  if (mutated) {
    out.push({
      rule: "F2",
      path: CREDITS_FILE,
      message: "Bot PR cannot edit/delete existing credit key",
    });
    return;
  }
  const unreferenced = Object.keys(hMap).filter(
    (k) => !(k in bMap) && !referencedFeedbackIds.has(k),
  );
  if (unreferenced.length > 0) {
    out.push({
      rule: "F2",
      path: CREDITS_FILE,
      message: `Bot PR cannot add unreferenced credit key '${unreferenced[0]}'`,
    });
  }
}

function checkActiveAuthor(
  authorHandle: string,
  experts: Map<string, Expert>,
  fail: (rule: GateRule, message: string) => void,
): void {
  const author = experts.get(authorHandle);
  if (!author || author.status !== "active" || author.contributor_terms_version !== "v1") {
    fail("F8", `author_handle '${authorHandle}' must be active with contributor_terms_version v1`);
  }
}

function checkTransition(
  path: string,
  head: Entry,
  base: Entry | null,
  experts: Map<string, Expert>,
  input: GateInput,
  claimedDraftKeys: Set<string>,
  out: GateViolation[],
): void {
  const fail = (rule: GateRule, message: string) => out.push({ rule, path, message });
  const rev = head.published_revision;

  if (base !== null) {
    if (head.entry_id !== base.entry_id) {
      fail("F1", "entry_id is immutable");
    }
    if (head.revision_history.length < base.revision_history.length) {
      fail("F1", "revision_history cannot be truncated");
    } else {
      for (let i = 0; i < base.revision_history.length; i++) {
        if (canonicalJson(head.revision_history[i]) !== canonicalJson(base.revision_history[i])) {
          fail("F1", `revision_history[${i}] is immutable`);
        }
      }
    }
    if (canonicalJson(rev) === canonicalJson(base.published_revision)) {
      if (head.revision_history.length !== base.revision_history.length) {
        fail("F1", "Unexpected revision_history growth");
      } else if (canonicalJson(head) !== canonicalJson(base)) {
        fail("F1", "Entry metadata cannot change without a new reviewed revision");
      }
      return;
    }
  }

  if (rev.review_status === "ai_draft") {
    if (base !== null) fail("F1", "ai_draft cannot overwrite or downgrade an existing entry");
    if (isBotLogin(input)) fail("F2", "Bot cannot add ai_draft entries");
    if (input.prAuthorLogin) {
      const login = input.prAuthorLogin.toLowerCase();
      const isAdmin = [...experts.values()].some(
        (ex) =>
          ex.status === "active" &&
          ex.role === "admin" &&
          ex.github_username?.toLowerCase() === login,
      );
      const isOwner = getCodeownersForPath(input.codeownersText ?? "", path).has(login);
      if (!isAdmin && !isOwner) {
        fail(
          "F7",
          `PR author '${input.prAuthorLogin}' must be an active admin or CODEOWNERS owner to add ai_draft entries`,
        );
      }
    }
    return;
  }

  const rh = rev.reviewer_handle;
  const reviewer = rh ? experts.get(rh) : undefined;
  if (
    !reviewer ||
    reviewer.status !== "active" ||
    (reviewer.role !== "reviewer" && reviewer.role !== "admin")
  ) {
    fail(
      reviewer && reviewer.status !== "active" ? "F7" : "F1",
      `reviewer_handle '${rh ?? "null"}' must be an active reviewer or admin`,
    );
  } else if (reviewer.contributor_terms_version !== "v1") {
    fail("F8", `reviewer_handle '${rh}' must have contributor_terms_version v1`);
  }

  if (base === null) {
    if (head.revision_history.length !== 0) {
      fail("F1", "New entry must have empty revision_history");
    }
    if (rev.revision_number !== 1) {
      fail("F1", "New entry must have revision_number 1");
    }
  } else {
    if (rev.parent_revision_id !== base.published_revision.revision_id)
      fail("F6", "Stale parent_revision_id");
    if (rev.revision_number !== base.published_revision.revision_number + 1)
      fail("F1", "revision_number must increment");
    const archived = { ...base.published_revision, review_status: "superseded" as const };
    if (
      head.revision_history.length !== base.revision_history.length + 1 ||
      canonicalJson(head.revision_history[base.revision_history.length]) !== canonicalJson(archived)
    ) {
      fail("F1", "Prior published_revision must be archived verbatim as superseded");
    }
  }

  if (rev.author_handle !== null) {
    checkActiveAuthor(rev.author_handle, experts, fail);
  }

  if (rev.author_type === "human") {
    if (rev.self_approval_basis === "reader_feedback") {
      if (rev.author_handle !== null) {
        fail("F2", "reader_feedback revision requires null author_handle");
      }
      if (!isBotLogin(input)) {
        fail("F2", "reader_feedback revision requires bot PR author");
      }
      const rfProv = rev.provenance.filter((p) => p.source_type === "reader_feedback");
      if (rfProv.length !== 1 || !FB_REF_RE.test(rfProv[0]!.source_ref)) {
        fail(
          "F2",
          "reader_feedback self-approval requires exactly 1 reader_feedback provenance item with feedback:<opaque_id>",
        );
      }
    } else {
      if (!rev.author_handle) {
        fail("F2", "Human edit requires non-null author_handle");
      }
      if (rev.self_approval_basis === null) {
        if (rev.author_handle && rev.author_handle === rev.reviewer_handle) {
          fail("F2", "Human edit requires author_handle !== reviewer_handle");
        }
        if (
          input.prAuthorLogin &&
          reviewer?.github_username != null &&
          reviewer.github_username.toLowerCase() === input.prAuthorLogin.toLowerCase()
        ) {
          fail("F2", "PR author cannot review their own human edit");
        }
      } else if (rev.self_approval_basis === "ai_seed_edit") {
        const fromBaseAiDraft =
          base !== null &&
          base.published_revision.review_status === "ai_draft" &&
          base.published_revision.author_type === "ai_seed" &&
          rev.parent_revision_id === base.published_revision.revision_id;
        const fromRemovedDraft =
          rev.parent_revision_id !== null &&
          claimRemovedAiSeedDraft(
            [rev.parent_revision_id],
            head.headword_norm,
            input.baseDrafts,
            input.headDrafts,
            claimedDraftKeys,
          ) !== null;
        if (!fromBaseAiDraft && !fromRemovedDraft) {
          fail(
            "F2",
            "ai_seed_edit requires parent_revision_id from an ai_draft entry or an ai_seed draft removed in same PR",
          );
        }
      }
    }
  } else if (rev.author_type === "revert") {
    if (rev.self_approval_basis !== null) {
      fail("F2", "revert revision cannot set self_approval_basis");
    }
    if (base === null) {
      fail("F2", "New entry cannot have author_type revert");
    } else {
      const historical = [...base.revision_history, base.published_revision];
      const ok = historical.some(
        (h) =>
          (h.review_status === "superseded" || h.review_status === "approved") &&
          h.content_sha256 === rev.content_sha256,
      );
      if (!ok)
        fail("F2", "Revert content_sha256 must match an earlier approved/superseded revision");
    }
  } else if (rev.author_type === "ai_seed") {
    if (rev.self_approval_basis !== null) {
      fail("F2", "ai_seed revision cannot set self_approval_basis");
    }
    if (base !== null) {
      fail("F2", "ai_seed revision is only valid for new entries");
    }
    if (rev.author_handle !== null || !rev.author_model?.trim()) {
      fail("F2", "ai_seed revision requires null author_handle and non-empty author_model");
    }
    const draftIds = rev.parent_revision_id
      ? [rev.revision_id, rev.parent_revision_id]
      : [rev.revision_id];
    const draft = claimRemovedAiSeedDraft(
      draftIds,
      head.headword_norm,
      input.baseDrafts,
      input.headDrafts,
      claimedDraftKeys,
      rev.content_sha256,
    );
    if (!draft) {
      fail(
        "F2",
        "ai_seed revision requires a removed ai_seed draft with matching revision_id/parent_revision_id and content_sha256",
      );
    }
  }
}

/** Verify all v2 F1, F2, F6, F7, F8 review-gate invariants on base vs head state. */
export function verifyReviewGate(input: GateInput): GateResult {
  const out: GateViolation[] = [];
  const expertsRes = validateExpertsRegistry(input.experts);
  if (!expertsRes.ok) {
    return {
      ok: false,
      violations: expertsRes.errors.map((m) => ({
        rule: "F1",
        path: "data/experts.json",
        message: m,
      })),
    };
  }

  let baseExpertsReg = expertsRes.value;
  if (input.baseExperts !== undefined) {
    const baseExpertsRes = validateExpertsRegistry(input.baseExperts);
    if (!baseExpertsRes.ok) {
      return {
        ok: false,
        violations: baseExpertsRes.errors.map((m) => ({
          rule: "F1",
          path: "data/experts.json",
          message: `base experts.json: ${m}`,
        })),
      };
    }
    baseExpertsReg = baseExpertsRes.value;
  }

  const experts = new Map(expertsRes.value.experts.map((e) => [e.handle, e]));
  checkRegistry(input, expertsRes.value, baseExpertsReg, out);

  for (const basePath of Object.keys(input.baseEntries)) {
    if (!(basePath in input.headEntries))
      out.push({ rule: "F1", path: basePath, message: "Live entry cannot be deleted" });
  }

  const claimedDraftKeys = new Set<string>();
  const seenIds = new Set<string>();
  const seenNorms = new Set<string>();
  const referencedFeedbackIds = new Set<string>();
  let usesReaderFeedback = false;
  for (const [path, rawHead] of Object.entries(input.headEntries)) {
    if (rawHead !== null && typeof rawHead === "object" && "draft_meta" in rawHead) {
      out.push({ rule: "F1", path, message: "draft_meta is forbidden in data/entries/" });
    }
    const headRes = validateEntry(rawHead);
    if (!headRes.ok) {
      for (const message of headRes.errors) out.push({ rule: "F1", path, message });
      continue;
    }
    const lintRes = lintEntry(rawHead);
    if (!lintRes.ok) {
      for (const e of lintRes.errors)
        out.push({ rule: "F1", path, message: `${e.rule}: ${e.message}` });
    }

    const head = headRes.value;
    let base: Entry | null = null;
    if (path in input.baseEntries) {
      const baseRes = validateEntry(input.baseEntries[path]);
      if (!baseRes.ok) {
        out.push({ rule: "F1", path, message: "Base entry failed schema validation" });
        continue;
      }
      base = baseRes.value;
    }
    if (
      head.published_revision.self_approval_basis === "reader_feedback" &&
      (!base || canonicalJson(head.published_revision) !== canonicalJson(base.published_revision))
    ) {
      usesReaderFeedback = true;
      for (const p of head.published_revision.provenance) {
        if (p.source_type === "reader_feedback") {
          referencedFeedbackIds.add(p.source_ref);
        }
      }
    }
    checkTransition(path, head, base, experts, input, claimedDraftKeys, out);
    const expectedPath = `data/entries/${head.headword_norm}.json`;
    if (path !== expectedPath)
      out.push({ rule: "F1", path, message: `Entry path must equal ${expectedPath}` });
    if (seenIds.has(head.entry_id))
      out.push({ rule: "F1", path, message: `Duplicate entry_id '${head.entry_id}'` });
    else seenIds.add(head.entry_id);
    if (seenNorms.has(head.headword_norm))
      out.push({ rule: "F1", path, message: `Duplicate headword_norm '${head.headword_norm}'` });
    else seenNorms.add(head.headword_norm);
  }
  checkBotScope(input, usesReaderFeedback, referencedFeedbackIds, out);

  return { ok: out.length === 0, violations: out };
}
