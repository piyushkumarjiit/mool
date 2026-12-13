import { hashIpForBucket, utcDayKey, utcHourKey } from "./db.js";
import { isEligibleReviewer, type ExpertsCache, type RelayExpert } from "./experts.js";
import { timingSafeEqualStrings } from "./feedback.js";

const [HOUR, DAY, INVITE_TTL] = [3600, 86_400, 72 * 3600];
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{12}$/;
const S_HIT =
  "INSERT INTO rate_limits (bucket_key,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET count=count+1 WHERE rate_limits.count<? RETURNING count";
const S_DEV =
  "INSERT INTO reviewer_devices (id,token_hash,reviewer_handle,role,platform,label,created_at,last_used_at) VALUES (?,?,?,?,?,?,?,?)";
const S_INV =
  "INSERT INTO invite_codes (id,code_hash,reviewer_handle,role,created_by_handle,created_at,expires_at) VALUES (?,?,?,?,?,?,?)";
const S_GD =
  "SELECT id,reviewer_handle,role,platform,label,created_at,last_used_at FROM reviewer_devices WHERE token_hash=? AND revoked_at IS NULL";
const S_RD =
  "UPDATE invite_codes SET redeemed_at=?,redeemed_device_id=? WHERE code_hash=? AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at>? RETURNING id,reviewer_handle,role";
const S_DL =
  "SELECT id,reviewer_handle,role,platform,label,created_at,last_used_at FROM reviewer_devices WHERE revoked_at IS NULL ORDER BY created_at ASC";
const S_IL =
  "SELECT id,reviewer_handle,role,created_at,expires_at FROM invite_codes WHERE redeemed_at IS NULL AND revoked_at IS NULL AND expires_at>? ORDER BY created_at ASC";
const S_RV =
  "UPDATE reviewer_devices SET revoked_at=?,revoked_by_handle=? WHERE id=? AND revoked_at IS NULL AND (role<>'admin' OR EXISTS (SELECT 1 FROM reviewer_devices o WHERE o.role='admin' AND o.revoked_at IS NULL AND o.id<>reviewer_devices.id AND o.reviewer_handle IN (SELECT value FROM json_each(?))))";
const enc = new TextEncoder();
const J = (b: unknown, status: number, h?: Record<string, string>) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { "Content-Type": "application/json", ...h },
  });
const nowOf = (d: AuthDeps) => (d.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
const idOf = (d: AuthDeps, p: string) => `${p}_${(d.generateId ?? (() => crypto.randomUUID()))()}`;
const ipOf = (r: Request) => r.headers.get("CF-Connecting-IP") ?? "unknown";
const roleOf = (e: RelayExpert, r: string) =>
  e.role === "admin" && r === "admin" ? "admin" : "reviewer";
const q1 = <T>(db: D1Database, s: string, ...a: unknown[]) =>
  db
    .prepare(s)
    .bind(...a)
    .first<T>();
const qA = async <T>(db: D1Database, s: string, ...a: unknown[]) =>
  (
    await db
      .prepare(s)
      .bind(...a)
      .all<T>()
  ).results ?? [];
const qR = (db: D1Database, s: string, ...a: unknown[]) =>
  db
    .prepare(s)
    .bind(...a)
    .run();
const rl = (sec: number) => J({ error: "Rate limited" }, 429, { "Retry-After": String(sec) });
const b64u = (u: Uint8Array) =>
  btoa(String.fromCharCode(...u))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export interface AuthDeps {
  db: D1Database;
  experts: ExpertsCache;
  tokenPepper: string;
  ipHashSalt: string;
  adminBootstrapSecret?: string | undefined;
  nowSec?: () => number;
  generateId?: () => string;
}
export interface DeviceRow {
  id: string;
  reviewer_handle: string;
  role: "reviewer" | "admin";
  platform: "ios" | "android" | "other";
  label: string;
  created_at: number;
  last_used_at: number | null;
}

export async function hmacSha256Hex(pepper: string, msg: string): Promise<string> {
  const alg = { name: "HMAC", hash: "SHA-256" };
  const k = await crypto.subtle.importKey("raw", enc.encode(pepper), alg, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}
export function generateInviteCode(): string {
  const r = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => ALPHABET[b & 31]!).join(
    "",
  );
  return `MOOL-${r.slice(0, 4)}-${r.slice(4, 8)}-${r.slice(8, 12)}`;
}
export function normalizeInviteCode(input: string): string | null {
  let s = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (s.startsWith("MOOL")) s = s.slice(4);
  s = s.replace(/O/g, "0").replace(/[IL]/g, "1");
  return CODE_RE.test(s) ? s : null;
}
const hit = async (db: D1Database, k: string, lim: number, exp: number) =>
  (await q1(db, S_HIT, k, exp, lim)) !== null;
async function limPair(d: AuthDeps, p: string, req: Request, now: number, iL: number, gL: number) {
  const [day, hr, hR, dR] = [
    utcDayKey(now),
    utcHourKey(now),
    HOUR - (now % HOUR),
    DAY - (now % DAY),
  ];
  const h = await hashIpForBucket(ipOf(req), day, d.ipHashSalt);
  if (!(await hit(d.db, `auth:${p}_ip_hr:${h}:${hr}`, iL, now + hR + 60))) return rl(hR);
  return (await hit(d.db, `auth:${p}_global:${day}`, gL, now + dR + 60)) ? null : rl(dR);
}
function metaOf(b: Record<string, unknown> | null) {
  if (!b || (b.platform !== "ios" && b.platform !== "android")) return null;
  const def = b.platform === "ios" ? "iPhone" : "Android";
  if (b.label == null) return { platform: b.platform, label: def };
  const s = typeof b.label === "string" ? b.label.trim() : "";
  return typeof b.label === "string" && s.length <= 40
    ? { platform: b.platform, label: s || def }
    : null;
}
async function readObj(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
async function mint(
  d: AuthDeps,
  id: string,
  e: RelayExpert,
  role: "reviewer" | "admin",
  m: { platform: string; label: string },
  now: number,
) {
  const tok = `mool_rev_${b64u(crypto.getRandomValues(new Uint8Array(32)))}`;
  await qR(
    d.db,
    S_DEV,
    id,
    await hmacSha256Hex(d.tokenPepper, tok),
    e.handle,
    role,
    m.platform,
    m.label,
    now,
    now,
  );
  return J(
    { device_token: tok, device_id: id, handle: e.handle, display_name: e.display_name, role },
    200,
  );
}
async function findExp(d: AuthDeps, h: string, force = true) {
  try {
    return { ok: true as const, expert: await d.experts.find(h, force) };
  } catch {
    return { ok: false as const, response: J({ error: "Unavailable" }, 503) };
  }
}

export async function authenticateReviewer(
  req: Request,
  d: AuthDeps,
  opts?: { requireAdmin?: boolean },
): Promise<
  { ok: true; device: DeviceRow; expert: RelayExpert } | { ok: false; response: Response }
> {
  const now = nowOf(d);
  const [day, hr, hR] = [utcDayKey(now), utcHourKey(now), HOUR - (now % HOUR)];
  const key = `auth:bad_bearer:${await hashIpForBucket(ipOf(req), day, d.ipHashSalt)}:${hr}`;
  const cur = await q1<{ count: number }>(
    d.db,
    "SELECT count FROM rate_limits WHERE bucket_key=?",
    key,
  );
  if ((cur?.count ?? 0) >= 30) return { ok: false, response: rl(hR) };
  const fail = async () => ({
    ok: false as const,
    response: (await hit(d.db, key, 30, now + hR + 60))
      ? J({ error: "Unauthorized" }, 401)
      : rl(hR),
  });
  const hdr = req.headers.get("Authorization") ?? "";
  const tok = hdr.startsWith("Bearer ") ? hdr.slice(7).trim() : "";
  if (!tok) return fail();
  const device = await q1<DeviceRow>(d.db, S_GD, await hmacSha256Hex(d.tokenPepper, tok));
  if (!device) return fail();
  const ex = await findExp(d, device.reviewer_handle, !!opts?.requireAdmin);
  if (!ex.ok) return ex;
  if (!isEligibleReviewer(ex.expert))
    return { ok: false, response: J({ error: "Reviewer access has ended." }, 403) };
  if (opts?.requireAdmin && (device.role !== "admin" || ex.expert.role !== "admin"))
    return { ok: false, response: J({ error: "Forbidden" }, 403) };
  if (device.last_used_at === null || now - device.last_used_at >= 300) {
    await qR(d.db, "UPDATE reviewer_devices SET last_used_at=? WHERE id=?", now, device.id);
    device.last_used_at = now;
  }
  return { ok: true, device, expert: ex.expert };
}

export async function handleAdminBootstrap(req: Request, d: AuthDeps): Promise<Response> {
  if (!d.adminBootstrapSecret) return J({ error: "Bootstrap disabled" }, 403);
  const now = nowOf(d);
  const lim = await limPair(d, "boot", req, now, 5, 10);
  if (lim) return lim;
  const b = await readObj(req);
  const m = metaOf(b);
  const h = typeof b?.handle === "string" ? b.handle.trim() : "";
  const sec = typeof b?.bootstrap_secret === "string" ? b.bootstrap_secret : "";
  if (!m || !h || !sec) return J({ error: "Bad request" }, 400);
  if (!(await timingSafeEqualStrings(sec, d.adminBootstrapSecret)))
    return J({ error: "Unauthorized" }, 401);
  const ex = await findExp(d, h, true);
  if (!ex.ok) return ex.response;
  return isEligibleReviewer(ex.expert) && ex.expert.role === "admin"
    ? mint(d, idOf(d, "dev"), ex.expert, "admin", m, now)
    : J({ error: "Not an active admin" }, 403);
}
export async function handleRedeem(req: Request, d: AuthDeps): Promise<Response> {
  const now = nowOf(d);
  const lim = await limPair(d, "redeem", req, now, 5, 20);
  if (lim) return lim;
  const b = await readObj(req);
  const m = metaOf(b);
  if (!b || !m || typeof b.code !== "string") return J({ error: "Bad request" }, 400);
  const norm = normalizeInviteCode(b.code);
  if (!norm) return J({ error: "Invalid or expired invite code" }, 401);
  let experts: RelayExpert[];
  try {
    experts = await d.experts.load(true);
  } catch {
    return J({ error: "Unavailable" }, 503);
  }
  const devId = idOf(d, "dev");
  const red = await q1<{ id: string; reviewer_handle: string; role: string }>(
    d.db,
    S_RD,
    now,
    devId,
    await hmacSha256Hex(d.tokenPepper, norm),
    now,
  );
  if (!red) return J({ error: "Invalid or expired invite code" }, 401);
  const e = experts.find((x) => x.handle === red.reviewer_handle);
  if (!isEligibleReviewer(e)) return J({ error: "Reviewer not eligible" }, 403);
  try {
    return await mint(d, devId, e, roleOf(e, red.role), m, now);
  } catch (err) {
    await qR(
      d.db,
      "UPDATE invite_codes SET redeemed_at=NULL,redeemed_device_id=NULL WHERE id=? AND redeemed_device_id=?",
      red.id,
      devId,
    );
    throw err;
  }
}
export async function handleAuthMe(req: Request, d: AuthDeps): Promise<Response> {
  const a = await authenticateReviewer(req, d);
  if (!a.ok) return a.response;
  const { handle, display_name } = a.expert;
  return J(
    { device_id: a.device.id, handle, display_name, role: roleOf(a.expert, a.device.role) },
    200,
  );
}
export async function handleLogout(req: Request, d: AuthDeps): Promise<Response> {
  const a = await authenticateReviewer(req, d);
  if (!a.ok) return a.response;
  await qR(
    d.db,
    "UPDATE reviewer_devices SET revoked_at=?,revoked_by_handle=? WHERE id=?",
    nowOf(d),
    a.device.reviewer_handle,
    a.device.id,
  );
  return J({ ok: true }, 200);
}
export async function handleAdminReviewers(req: Request, d: AuthDeps): Promise<Response> {
  const a = await authenticateReviewer(req, d, { requireAdmin: true });
  if (!a.ok) return a.response;
  const list = (await d.experts.load(false)).filter(isEligibleReviewer);
  const devs = await qA<DeviceRow>(d.db, S_DL);
  const invs = await qA<{ reviewer_handle: string }>(d.db, S_IL, nowOf(d));
  const reviewers = list.map((e) => ({
    handle: e.handle,
    display_name: e.display_name,
    role: e.role,
    devices: devs.filter((x) => x.reviewer_handle === e.handle),
    pending_invites: invs.filter((x) => x.reviewer_handle === e.handle),
  }));
  return J({ reviewers }, 200);
}
export async function handleAdminCreateInvite(req: Request, d: AuthDeps): Promise<Response> {
  const a = await authenticateReviewer(req, d, { requireAdmin: true });
  if (!a.ok) return a.response;
  const handle = String((await readObj(req))?.reviewer_handle ?? "").trim();
  if (!handle) return J({ error: "Bad request" }, 400);
  const ex = await findExp(d, handle, false);
  if (!ex.ok) return ex.response;
  if (!isEligibleReviewer(ex.expert)) return J({ error: "Ineligible handle" }, 403);
  const now = nowOf(d);
  const cntSql =
    "SELECT COUNT(*) AS n FROM invite_codes WHERE redeemed_at IS NULL AND revoked_at IS NULL AND expires_at>?";
  if (((await q1<{ n: number }>(d.db, cntSql, now))?.n ?? 0) >= 10)
    return J({ error: "Too many active invites" }, 429);
  const [id, code, expires_at] = [idOf(d, "inv"), generateInviteCode(), now + INVITE_TTL];
  const ch = await hmacSha256Hex(d.tokenPepper, normalizeInviteCode(code)!);
  await qR(
    d.db,
    S_INV,
    id,
    ch,
    ex.expert.handle,
    ex.expert.role,
    a.device.reviewer_handle,
    now,
    expires_at,
  );
  return J({ id, code, reviewer_handle: ex.expert.handle, role: ex.expert.role, expires_at }, 201);
}
export async function handleAdminRevokeInvite(req: Request, id: string, d: AuthDeps) {
  const a = await authenticateReviewer(req, d, { requireAdmin: true });
  if (!a.ok) return a.response;
  const sql =
    "UPDATE invite_codes SET revoked_at=? WHERE id=? AND redeemed_at IS NULL AND revoked_at IS NULL";
  const r = await qR(d.db, sql, nowOf(d), id);
  return (r.meta.changes ?? 0) > 0 ? J({ revoked: true }, 200) : J({ error: "Not found" }, 404);
}
export async function handleAdminRevokeDevice(req: Request, id: string, d: AuthDeps) {
  const a = await authenticateReviewer(req, d, { requireAdmin: true });
  if (!a.ok) return a.response;
  const admins = (await d.experts.load(false))
    .filter((e) => isEligibleReviewer(e) && e.role === "admin")
    .map((e) => e.handle);
  const r = await qR(d.db, S_RV, nowOf(d), a.device.reviewer_handle, id, JSON.stringify(admins));
  if ((r.meta.changes ?? 0) > 0) return J({ revoked: true }, 200);
  const live = await q1(
    d.db,
    "SELECT id FROM reviewer_devices WHERE id=? AND revoked_at IS NULL",
    id,
  );
  return live
    ? J({ error: "Cannot revoke sole remaining admin device" }, 409)
    : J({ error: "Not found" }, 404);
}
