import * as db from "./db.js";
import type { MoolBotClient } from "./github.js";

const MAX_BYTES = 4096;
const REASONS = new Set(
  "wrong_word,spelling,gender,example,better_word,pronunciation,new_word,other,app_problem".split(
    ",",
  ),
);
const KEYS = new Set(
  "v,entry_id,headword,sense_id,reason,fix,name,email,app,snapshot,platform,client_ref".split(","),
);
const ID_RE = /^[0-9A-Za-z_-]{1,64}$/;
const SENSE_RE = /^[0-9A-Za-z_-]{1,32}$/;
const REF_RE = /^[0-9a-fA-F-]{8,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /(?::\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|in|co|dev|app|xyz|me)\b)/i;
const MD_ACTIVE = /[@#![\]<>`*_|~&./]/g;
export const inertJson = (v: unknown) =>
  JSON.stringify(v).replace(MD_ACTIVE, (c) =>
    c === "/" ? "\\/" : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
const json = (b: unknown, status: number, h?: Record<string, string>) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { "Content-Type": "application/json", ...h },
  });

function optStr(v: unknown, max: number): string | null | false {
  if (v == null) return null;
  if (typeof v !== "string") return false;
  const s = v.normalize("NFC").trim();
  return !s ? null : s.length <= max ? s : false;
}

export function validateFeedbackPayload(raw: unknown) {
  if (typeof raw !== "object" || !raw || Array.isArray(raw))
    return { ok: false as const, error: "bad body" };
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!KEYS.has(k)) return { ok: false as const, error: k };
  if (o.v !== 1 || typeof o.reason !== "string" || !REASONS.has(o.reason))
    return { ok: false as const, error: "bad v/reason" };
  const isAppProblem = o.reason === "app_problem";
  const headword = typeof o.headword === "string" ? o.headword.normalize("NFC").trim() : "";
  if (!headword || headword.length > 100 || (isAppProblem && o.headword !== "Mool app"))
    return { ok: false as const, error: "bad headword" };
  const isNew = o.reason === "new_word";
  const badIds =
    isNew || isAppProblem
      ? o.entry_id != null || o.sense_id != null
      : typeof o.entry_id !== "string" ||
        !ID_RE.test(o.entry_id) ||
        typeof o.sense_id !== "string" ||
        !SENSE_RE.test(o.sense_id);
  if (badIds) return { ok: false as const, error: "bad ids" };
  if (isAppProblem && (o.name != null || o.email != null))
    return { ok: false as const, error: "bad string field" };
  const [fix, name, email] = [
    optStr(o.fix, isAppProblem ? 500 : 300),
    optStr(o.name, 50),
    optStr(o.email, 254),
  ];
  if (fix === false || (isAppProblem && !fix) || name === false || email === false)
    return { ok: false as const, error: "bad string field" };
  if (name && URL_RE.test(name)) return { ok: false as const, error: "url in name" };
  if (email && !EMAIL_RE.test(email)) return { ok: false as const, error: "bad email" };
  const app = typeof o.app === "string" ? o.app.trim() : "";
  const badMeta =
    !app ||
    app.length > 32 ||
    !Number.isInteger(o.snapshot) ||
    (o.snapshot as number) < 0 ||
    (o.platform !== "ios" && o.platform !== "android") ||
    typeof o.client_ref !== "string" ||
    !REF_RE.test(o.client_ref);
  if (badMeta) return { ok: false as const, error: "bad meta" };
  const [entry_id, sense_id] =
    isNew || isAppProblem ? [null, null] : [o.entry_id as string, o.sense_id as string];
  const data = { v: 1 as const, entry_id, headword, sense_id, reason: o.reason, fix, name, email };
  return {
    ok: true as const,
    data: {
      ...data,
      app,
      snapshot: o.snapshot as number,
      platform: o.platform as "ios" | "android",
      client_ref: o.client_ref as string,
    },
  };
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const e = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", e.encode(a)),
    crypto.subtle.digest("SHA-256", e.encode(b)),
  ]);
  const vb = new Uint8Array(db);
  return new Uint8Array(da).reduce((acc, x, i) => acc | (x ^ (vb[i] ?? 0)), 0) === 0;
}

export interface FeedbackDeps {
  db: D1Database;
  github: MoolBotClient;
  ipHashSalt: string;
  closeHookSecret: string;
  nowSec?: () => number;
  generateId?: () => string;
}

const MIN_SALT = 16;

async function readCapped(req: Request): Promise<Uint8Array | null> {
  const out = new Uint8Array(MAX_BYTES);
  let n = 0;
  if (!req.body) return out.subarray(0, 0);
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out.subarray(0, n);
    if (n + value.byteLength > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    out.set(value, n);
    n += value.byteLength;
  }
}

export async function handleFeedbackPost(req: Request, deps: FeedbackDeps) {
  if (!deps.closeHookSecret || !deps.ipHashSalt || deps.ipHashSalt.length < MIN_SALT)
    return json({ error: "Unavailable" }, 503);
  const cl = req.headers.get("Content-Length");
  if (cl !== null && Number(cl) > MAX_BYTES) return json({ error: "Too large" }, 413);
  const buf = await readCapped(req);
  if (!buf) return json({ error: "Too large" }, 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(buf));
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const v = validateFeedbackPayload(parsed);
  if (!v.ok) return json({ error: v.error }, 400);
  const d = v.data;
  const now = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const id = `feedback:${(deps.generateId ?? (() => crypto.randomUUID()))()}`;
  const { email, client_ref: ref, ...pub } = d;
  const res = await db.reserveIdempotency(deps.db, ref, id, now).catch(() => null);
  if (res === null) return json({ error: "Unavailable" }, 503);
  if (res.kind === "done") return json({ id: res.id }, 202);
  if (res.kind === "pending") return json({ error: "In progress" }, 409, { "Retry-After": "30" });
  let charged: string[] = [];
  try {
    const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
    const lim = await db.checkFeedbackLimits(deps.db, ip, now, deps.ipHashSalt);
    if (!lim.allowed) {
      await db.abandonFeedback(deps.db, ref, id, []).catch(() => undefined);
      return json({ error: "Rate limited" }, 429, { "Retry-After": String(lim.retryAfterSec) });
    }
    charged = lim.keys;
    if (email !== null) await db.storeContactEmail(deps.db, id, email, now);
    const isAppProblem = d.reason === "app_problem";
    await deps.github.createIssue({
      title: isAppProblem ? `[app_problem] ${d.platform} ${d.app}` : `[${d.reason}] ${d.headword}`,
      body: inertJson({ ...pub, feedback_id: id, has_email: email !== null }),
      labels: isAppProblem ? ["app-problem"] : ["feedback", `reason:${d.reason}`],
    });
  } catch {
    await db.abandonFeedback(deps.db, ref, id, charged).catch(() => undefined);
    return json({ error: "Unavailable" }, 503);
  }
  await db.finalizeIdempotency(deps.db, ref, id, now).catch(() => undefined);
  return json({ id }, 202);
}

export async function handleFeedbackContactDelete(
  req: Request,
  rawId: string,
  deps: Pick<FeedbackDeps, "db" | "closeHookSecret">,
) {
  const tok = req.headers.get("X-Mool-Close-Secret");
  if (!tok || !deps.closeHookSecret || !(await timingSafeEqualStrings(tok, deps.closeHookSecret)))
    return json({ error: "Unauthorized" }, 401);
  let dec: string;
  try {
    dec = decodeURIComponent(rawId);
  } catch {
    return json({ error: "Bad id" }, 400);
  }
  const id = dec.startsWith("feedback:") ? dec : `feedback:${dec}`;
  return (await db.deleteContactEmail(deps.db, id))
    ? json({ deleted: true }, 200)
    : json({ error: "Not found" }, 404);
}
