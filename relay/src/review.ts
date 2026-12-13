import { authenticateReviewer, hmacSha256Hex, type AuthDeps } from "./auth.js";
import { deleteContactEmail } from "./db.js";
import { inertJson } from "./feedback.js";
import type { GitHubIssue, MoolBotClient } from "./github.js";
import { canonicalJson } from "../../packages/schema/src/canonical.js";

export { canonicalJson };

const MINUTE = 60;
const MAX_BYTES = 16_384;
const FB_RE = /^feedback:[^\s]+$/;
const URL_RE = /(?::\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|in|co|dev|app|xyz|me)\b)/i;
const S_HIT =
  "INSERT INTO rate_limits (bucket_key,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET count=count+1 WHERE rate_limits.count<? RETURNING count";
const json = (b: unknown, status: number, h?: Record<string, string>) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { "Content-Type": "application/json", ...h },
  });
const nowOf = (d: Pick<AuthDeps, "nowSec">) =>
  (d.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isPos = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const isStr = (v: unknown, max = 500): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.trim().length <= max;
const hasLbl = (i: GitHubIssue, n: string) => i.labels.some((l) => l.name.toLowerCase() === n);
const unavail = () => json({ error: "Unavailable" }, 503);
const badReq = () => json({ error: "Bad request" }, 400);

export interface ReviewDeps extends AuthDeps {
  github: MoolBotClient;
  relayAttestSecret: string;
}

async function authAndLimit(req: Request, d: AuthDeps) {
  const a = await authenticateReviewer(req, d);
  if (!a.ok) return a;
  const now = nowOf(d);
  const rem = MINUTE - (now % MINUTE);
  const key = `rev:dev_min:${a.device.id}:${Math.floor(now / MINUTE)}`;
  const row = await d.db
    .prepare(S_HIT)
    .bind(key, now + rem + 60, 60)
    .first<{ count: number }>();
  return row
    ? a
    : {
        ok: false as const,
        response: json({ error: "Rate limited" }, 429, { "Retry-After": String(rem) }),
      };
}

async function readObj(req: Request) {
  try {
    const v: unknown = await req.json();
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

export function validateAcceptPayload(raw: unknown): raw is Record<string, unknown> {
  if (!isObj(raw) || raw.v !== 1 || raw.schema !== "mool-accept-v1") return false;
  if (typeof raw.feedback_id !== "string" || !FB_RE.test(raw.feedback_id)) return false;
  if (raw.credit_name !== null && (!isStr(raw.credit_name, 50) || URL_RE.test(raw.credit_name)))
    return false;
  if (raw.action === "accept") {
    if (!isStr(raw.entry_id) || !isStr(raw.base_revision_id) || !isStr(raw.sense_id)) return false;
    const ok = isObj(raw.patched_payload);
    return (
      ok && new TextEncoder().encode(canonicalJson(raw.patched_payload)).byteLength <= MAX_BYTES
    );
  }
  return raw.action === "accept_new_word" && isStr(raw.headword);
}

function bodyFeedbackId(i: GitHubIssue): unknown {
  try {
    const p: unknown = JSON.parse(i.body ?? "");
    return isObj(p) ? p.feedback_id : undefined;
  } catch {
    return undefined;
  }
}

async function loadReviewable(d: ReviewDeps, n: number, feedbackId: string, allowRejected = false) {
  let issue: GitHubIssue;
  try {
    issue = await d.github.getIssue(n);
  } catch {
    return { ok: false as const, res: unavail() };
  }
  const rejected = hasLbl(issue, "rejected");
  if (
    issue.state !== "open" ||
    !hasLbl(issue, "feedback") ||
    hasLbl(issue, "accepted") ||
    (rejected && !allowRejected)
  )
    return { ok: false as const, res: json({ error: "Issue is not reviewable" }, 409) };
  if (bodyFeedbackId(issue) !== feedbackId)
    return { ok: false as const, res: json({ error: "feedback_id does not match issue" }, 409) };
  return { ok: true as const, rejected };
}

export async function handleReviewQueue(req: Request, d: ReviewDeps): Promise<Response> {
  const a = await authAndLimit(req, d);
  if (!a.ok) return a.response;
  let issues: GitHubIssue[];
  try {
    issues = await d.github.listIssues(["feedback"], "open");
  } catch {
    return unavail();
  }
  const items = [];
  for (const i of issues) {
    if (hasLbl(i, "accepted") || hasLbl(i, "rejected") || !i.body) continue;
    try {
      const p: unknown = JSON.parse(i.body);
      if (!isObj(p)) continue;
      const { email: _omit, has_email, ...rest } = p;
      void _omit;
      const feedback = { ...rest, has_email: Boolean(has_email) };
      items.push({ issue_number: i.number, created_at: i.created_at, feedback });
    } catch {
      continue;
    }
  }
  return json({ items }, 200);
}

export async function handleFeedbackContactGet(req: Request, rawId: string, d: AuthDeps) {
  const a = await authAndLimit(req, d);
  if (!a.ok) return a.response;
  let dec: string;
  try {
    dec = decodeURIComponent(rawId);
  } catch {
    return json({ error: "Bad id" }, 400);
  }
  const id = dec.startsWith("feedback:") ? dec : `feedback:${dec}`;
  const sql = "SELECT email FROM contact_emails WHERE feedback_id=? AND expires_at>?";
  const row = await d.db.prepare(sql).bind(id, nowOf(d)).first<{ email: string }>();
  return row ? json({ email: row.email }, 200) : json({ error: "Not found" }, 404);
}

export async function handleReviewAccept(req: Request, d: ReviewDeps): Promise<Response> {
  if (!d.relayAttestSecret) return unavail();
  const a = await authAndLimit(req, d);
  if (!a.ok) return a.response;
  const b = await readObj(req);
  if (!b || !isPos(b.issue_number) || !validateAcceptPayload(b.accept)) return badReq();
  const c = await loadReviewable(d, b.issue_number, b.accept.feedback_id as string);
  if (!c.ok) return c.res;
  const unsigned = {
    v: 1 as const,
    schema: "mool-accept-attested-v1" as const,
    issue_number: b.issue_number,
    reviewer_handle: a.expert.handle,
    reviewer_device_id: a.device.id,
    attested_at: new Date(nowOf(d) * 1000).toISOString(),
    accept: b.accept,
  };
  const msg = `mool-accept-attested-v1:${canonicalJson(unsigned)}`;
  const attestation_hmac = await hmacSha256Hex(d.relayAttestSecret, msg);
  try {
    // Comment MUST succeed before adding the label that triggers accept.yml.
    await d.github.createComment(b.issue_number, inertJson({ ...unsigned, attestation_hmac }));
  } catch {
    return json({ error: "Failed to post attestation comment" }, 502);
  }
  try {
    await d.github.addLabels(b.issue_number, ["accepted"]);
  } catch {
    return json({ error: "Failed to label issue" }, 502);
  }
  return json(
    {
      ok: true,
      issue_number: b.issue_number,
      feedback_id: b.accept.feedback_id,
      attested_at: unsigned.attested_at,
    },
    200,
  );
}

export async function handleReviewReject(req: Request, d: ReviewDeps): Promise<Response> {
  const a = await authAndLimit(req, d);
  if (!a.ok) return a.response;
  const b = await readObj(req);
  if (
    !b ||
    !isPos(b.issue_number) ||
    typeof b.feedback_id !== "string" ||
    !FB_RE.test(b.feedback_id)
  )
    return badReq();
  const c = await loadReviewable(d, b.issue_number, b.feedback_id, true);
  if (!c.ok) return c.res;
  const audit = {
    v: 1 as const,
    schema: "mool-reject-v1" as const,
    issue_number: b.issue_number,
    feedback_id: b.feedback_id,
    reviewer_handle: a.expert.handle,
    reviewer_device_id: a.device.id,
    attested_at: new Date(nowOf(d) * 1000).toISOString(),
  };
  try {
    await deleteContactEmail(d.db, b.feedback_id);
  } catch {
    return unavail();
  }
  try {
    if (!c.rejected) {
      await d.github.createComment(b.issue_number, inertJson(audit));
      await d.github.addLabels(b.issue_number, ["rejected"]);
    }
    await d.github.closeIssue(b.issue_number);
  } catch {
    return json({ error: "Failed to reject issue" }, 502);
  }
  return json({ ok: true, issue_number: b.issue_number, feedback_id: b.feedback_id }, 200);
}
