const HOUR = 3600;
const DAY = 86_400;

export const utcDayKey = (s: number) => new Date(s * 1000).toISOString().slice(0, 10);
export const utcHourKey = (s: number) => new Date(s * 1000).toISOString().slice(0, 13);

export async function hashIpForBucket(ip: string, day: string, salt: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${salt}:${day}:${ip}`),
  );
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

const SQL_HIT =
  "INSERT INTO rate_limits (bucket_key,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET count=count+1 WHERE rate_limits.count<? RETURNING count";

async function hit(db: D1Database, key: string, lim: number, exp: number): Promise<boolean> {
  return (await db.prepare(SQL_HIT).bind(key, exp, lim).first<{ count: number }>()) !== null;
}

export async function checkFeedbackLimits(db: D1Database, ip: string, now: number, salt: string) {
  const day = utcDayKey(now);
  const hour = utcHourKey(now);
  const hash = await hashIpForBucket(ip, day, salt);
  const hRem = HOUR - (now % HOUR);
  const dRem = DAY - (now % DAY);
  // Narrowest bucket first so rejected requests never burn wider quotas.
  if (!(await hit(db, `fb:ip_hr:${hash}:${hour}`, 5, now + hRem + 60)))
    return { allowed: false, retryAfterSec: hRem };
  if (!(await hit(db, `fb:ip_day:${hash}:${day}`, 20, now + dRem + 60)))
    return { allowed: false, retryAfterSec: dRem };
  if (!(await hit(db, `fb:global:${day}`, 300, now + dRem + 60)))
    return { allowed: false, retryAfterSec: dRem };
  return { allowed: true, retryAfterSec: 0 };
}

const SQL_RESERVE =
  "INSERT INTO idempotency_keys (client_ref,feedback_id,created_at,expires_at) VALUES (?,?,?,?) ON CONFLICT(client_ref) DO UPDATE SET feedback_id=excluded.feedback_id,created_at=excluded.created_at,expires_at=excluded.expires_at WHERE idempotency_keys.expires_at<=excluded.created_at RETURNING feedback_id";

export async function reserveIdempotency(db: D1Database, ref: string, id: string, now: number) {
  const won = await db
    .prepare(SQL_RESERVE)
    .bind(ref, id, now, now + 7 * DAY)
    .first<{ feedback_id: string }>();
  if (won) return won.feedback_id;
  const q = "SELECT feedback_id FROM idempotency_keys WHERE client_ref=?";
  const r = await db.prepare(q).bind(ref).first<{ feedback_id: string }>();
  return r?.feedback_id ?? null;
}

export async function releaseIdempotency(db: D1Database, ref: string, id: string) {
  await db
    .prepare("DELETE FROM idempotency_keys WHERE client_ref=? AND feedback_id=?")
    .bind(ref, id)
    .run();
}

export async function storeContactEmail(db: D1Database, id: string, email: string, now: number) {
  const q =
    "INSERT OR REPLACE INTO contact_emails (feedback_id,email,created_at,expires_at) VALUES (?,?,?,?)";
  await db
    .prepare(q)
    .bind(id, email, now, now + 30 * DAY)
    .run();
}

export async function deleteContactEmail(db: D1Database, id: string): Promise<boolean> {
  const r = await db.prepare("DELETE FROM contact_emails WHERE feedback_id=?").bind(id).run();
  return (r.meta.changes ?? 0) > 0;
}

export async function purgeExpiredRows(db: D1Database, now: number) {
  const [rl, idem, email, inv] = await db.batch([
    db.prepare("DELETE FROM rate_limits WHERE expires_at<=?").bind(now),
    db.prepare("DELETE FROM idempotency_keys WHERE expires_at<=?").bind(now),
    db.prepare("DELETE FROM contact_emails WHERE expires_at<=?").bind(now),
    db.prepare("DELETE FROM invite_codes WHERE expires_at<=?").bind(now - 30 * DAY),
  ]);
  return {
    rateLimits: rl?.meta.changes ?? 0,
    idempotencyKeys: idem?.meta.changes ?? 0,
    contactEmails: email?.meta.changes ?? 0,
    inviteCodes: inv?.meta.changes ?? 0,
  };
}
