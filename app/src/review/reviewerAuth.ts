import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export const REVIEWER_SESSION_KEY = "mool_reviewer_session_v1";

export const DEFAULT_RELAY_URL =
  typeof process !== "undefined" && process.env?.EXPO_PUBLIC_RELAY_URL
    ? process.env.EXPO_PUBLIC_RELAY_URL
    : "https://mool-relay.piyush-followup.workers.dev";

const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{12}$/;

export type ReviewerRole = "reviewer" | "admin";

export interface ReviewerSession {
  device_token: string;
  device_id: string;
  handle: string;
  display_name: string;
  role: ReviewerRole;
}

export interface EnrolledDevice {
  id: string;
  reviewer_handle: string;
  role: ReviewerRole;
  platform: "ios" | "android" | "other";
  label: string;
  created_at: number;
  last_used_at: number | null;
}

export interface PendingInvite {
  id: string;
  reviewer_handle: string;
  role: ReviewerRole;
  created_at: number;
  expires_at: number;
}

export interface ManagedReviewer {
  handle: string;
  display_name: string;
  role: ReviewerRole;
  devices: EnrolledDevice[];
  pending_invites: PendingInvite[];
}

export interface CreatedInvite {
  id: string;
  code: string;
  reviewer_handle: string;
  role: ReviewerRole;
  expires_at: number;
}

export interface RelayClientOptions {
  relayUrl?: string;
  fetchFn?: typeof fetch;
}

export type RedeemResult =
  | { ok: true; session: ReviewerSession }
  | {
      ok: false;
      kind: "invalid_code" | "ineligible" | "rate_limited" | "offline";
      message: string;
      retryAfterSec?: number;
    };

export type AdminBootstrapResult =
  | { ok: true; session: ReviewerSession }
  | {
      ok: false;
      kind: "unauthorized" | "forbidden" | "rate_limited" | "bad_request" | "offline";
      message: string;
    };

export type VerifySessionResult =
  | { status: "signed_out" }
  | { status: "active"; session: ReviewerSession }
  | { status: "revoked" }
  | { status: "offline"; session: ReviewerSession };

export type AdminReviewersResult =
  | { ok: true; reviewers: ManagedReviewer[] }
  | { ok: false; kind: "revoked" | "not_admin" | "offline"; message: string };

export type CreateInviteResult =
  | { ok: true; invite: CreatedInvite }
  | {
      ok: false;
      kind: "invite_cap" | "ineligible" | "revoked" | "not_admin" | "offline";
      message: string;
    };

export type RevokeResult =
  | { ok: true }
  | {
      ok: false;
      kind: "sole_admin" | "not_found" | "revoked" | "not_admin" | "offline";
      message: string;
    };

const UNIFORM_INVALID_CODE_MSG =
  "Invalid or expired invite code. Check the code or ask an admin for a new one.";
const OFFLINE_MSG = "Couldn’t reach the server. Check your internet connection and try again.";

function baseUrl(opts?: RelayClientOptions): string {
  return (opts?.relayUrl ?? DEFAULT_RELAY_URL).replace(/\/+$/, "");
}

function getFetch(opts?: RelayClientOptions): typeof fetch {
  return opts?.fetchFn ?? fetch;
}

function currentPlatform(): "ios" | "android" {
  return Platform.OS === "ios" ? "ios" : "android";
}

function isReviewerSession(v: unknown): v is ReviewerSession {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.device_token === "string" &&
    o.device_token.length > 0 &&
    typeof o.device_id === "string" &&
    o.device_id.length > 0 &&
    typeof o.handle === "string" &&
    o.handle.length > 0 &&
    typeof o.display_name === "string" &&
    (o.role === "reviewer" || o.role === "admin")
  );
}

/** Normalize a Crockford Base32 invite code, stripping MOOL prefix/hyphens/spaces and mapping O->0, I/L->1. */
export function normalizeInviteCode(input: string): string | null {
  let s = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (s.startsWith("MOOL")) s = s.slice(4);
  s = s.replace(/O/g, "0").replace(/[IL]/g, "1");
  return CODE_RE.test(s) ? s : null;
}

/** Format a normalized 12-char Crockford Base32 code as MOOL-XXXX-XXXX-XXXX. */
export function formatInviteCode(normalized: string): string {
  return `MOOL-${normalized.slice(0, 4)}-${normalized.slice(4, 8)}-${normalized.slice(8, 12)}`;
}

/** Load the reviewer session from OS secure storage (expo-secure-store), or null if absent/corrupt. */
export async function loadReviewerSession(): Promise<ReviewerSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(REVIEWER_SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isReviewerSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Persist the reviewer session in OS secure storage (never AsyncStorage). */
export async function saveReviewerSession(session: ReviewerSession): Promise<void> {
  await SecureStore.setItemAsync(REVIEWER_SESSION_KEY, JSON.stringify(session), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

/** Remove the reviewer session from OS secure storage. */
export async function clearReviewerSession(): Promise<void> {
  await SecureStore.deleteItemAsync(REVIEWER_SESSION_KEY);
}

let accessEndedNoticePending = false;

/** Flag that a 401/403 ended reviewer access so Settings can surface the notice after navigation. */
export function markAccessEndedNoticePending(): void {
  accessEndedNoticePending = true;
}

/** Read and clear the pending access-ended notice flag. */
export function consumeAccessEndedNoticePending(): boolean {
  const pending = accessEndedNoticePending;
  accessEndedNoticePending = false;
  return pending;
}

async function safeJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await res.json();
    return data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function formatRetryMinutes(retryAfterHeader: string | null): { sec: number; text: string } {
  const parsed = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : NaN;
  const sec = Number.isFinite(parsed) && parsed > 0 ? parsed : 3600;
  const mins = Math.max(1, Math.ceil(sec / 60));
  return { sec, text: mins === 1 ? "1 minute" : `${mins} minutes` };
}

/** Redeem a one-time Crockford Base32 invite code via POST /v1/auth/redeem. */
export async function redeemInviteCode(
  codeInput: string,
  opts?: RelayClientOptions,
): Promise<RedeemResult> {
  const normalized = normalizeInviteCode(codeInput);
  if (!normalized) {
    return { ok: false, kind: "invalid_code", message: UNIFORM_INVALID_CODE_MSG };
  }
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/auth/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: formatInviteCode(normalized),
        platform: currentPlatform(),
      }),
    });
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 200) {
    const data = await safeJson(res);
    if (isReviewerSession(data)) {
      await saveReviewerSession(data);
      return { ok: true, session: data };
    }
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 401 || res.status === 400) {
    return { ok: false, kind: "invalid_code", message: UNIFORM_INVALID_CODE_MSG };
  }
  if (res.status === 403) {
    return {
      ok: false,
      kind: "ineligible",
      message: "This reviewer account is no longer active. Contact an admin for help.",
    };
  }
  if (res.status === 429) {
    const { sec, text } = formatRetryMinutes(res.headers.get("Retry-After"));
    return {
      ok: false,
      kind: "rate_limited",
      retryAfterSec: sec,
      message: `Too many sign-in attempts. Please wait ${text} and try again.`,
    };
  }
  return { ok: false, kind: "offline", message: OFFLINE_MSG };
}

/** Enroll an admin device via POST /v1/auth/admin-bootstrap; bootstrapSecret is never persisted. */
export async function adminBootstrap(
  handle: string,
  bootstrapSecret: string,
  opts?: RelayClientOptions,
): Promise<AdminBootstrapResult> {
  const trimmedHandle = handle.trim();
  if (!trimmedHandle || !bootstrapSecret) {
    return {
      ok: false,
      kind: "bad_request",
      message: "Enter both your admin handle and bootstrap secret.",
    };
  }
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/auth/admin-bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        handle: trimmedHandle,
        bootstrap_secret: bootstrapSecret,
        platform: currentPlatform(),
      }),
    });
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 200) {
    const data = await safeJson(res);
    if (isReviewerSession(data)) {
      await saveReviewerSession(data);
      return { ok: true, session: data };
    }
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 401) {
    return { ok: false, kind: "unauthorized", message: "Invalid bootstrap secret." };
  }
  if (res.status === 403) {
    return {
      ok: false,
      kind: "forbidden",
      message: "Admin setup is disabled on the relay or this handle is not an active admin.",
    };
  }
  if (res.status === 429) {
    return {
      ok: false,
      kind: "rate_limited",
      message: "Too many attempts. Please wait and try again later.",
    };
  }
  if (res.status === 400) {
    return {
      ok: false,
      kind: "bad_request",
      message: "Enter both your admin handle and bootstrap secret.",
    };
  }
  return { ok: false, kind: "offline", message: OFFLINE_MSG };
}

/**
 * Verify the stored reviewer session against GET /v1/auth/me.
 * Clears SecureStore on 401/403; preserves local session when offline/5xx.
 */
export async function verifyReviewerSession(
  opts?: RelayClientOptions,
): Promise<VerifySessionResult> {
  const session = await loadReviewerSession();
  if (!session) return { status: "signed_out" };
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/auth/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${session.device_token}` },
    });
  } catch {
    return { status: "offline", session };
  }
  if (res.status === 200) {
    const data = await safeJson(res);
    if (
      data &&
      typeof data.device_id === "string" &&
      typeof data.handle === "string" &&
      typeof data.display_name === "string" &&
      (data.role === "reviewer" || data.role === "admin")
    ) {
      const updated: ReviewerSession = {
        device_token: session.device_token,
        device_id: data.device_id,
        handle: data.handle,
        display_name: data.display_name,
        role: data.role,
      };
      if (
        updated.device_id !== session.device_id ||
        updated.handle !== session.handle ||
        updated.display_name !== session.display_name ||
        updated.role !== session.role
      ) {
        await saveReviewerSession(updated);
      }
      return { status: "active", session: updated };
    }
    return { status: "active", session };
  }
  if (res.status === 401 || res.status === 403) {
    await clearReviewerSession();
    return { status: "revoked" };
  }
  return { status: "offline", session };
}

/** Sign out of reviewing: best-effort POST /v1/auth/logout and always clear SecureStore. */
export async function signOutReviewer(opts?: RelayClientOptions): Promise<void> {
  const session = await loadReviewerSession();
  if (session) {
    try {
      await getFetch(opts)(`${baseUrl(opts)}/v1/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.device_token}` },
      });
    } catch {
      // Best-effort network logout; local token is always cleared below.
    }
  }
  await clearReviewerSession();
}

/**
 * Map an admin-endpoint 401/403 to a result. 403 "Forbidden" means the device is still a reviewer
 * but no longer an admin; anything else means reviewer access ended. The local session is left for
 * verifyReviewerSession to clear so Settings can show the access-ended notice.
 */
async function adminAuthFailure(
  res: Response,
  body?: Record<string, unknown> | null,
): Promise<{ ok: false; kind: "revoked" | "not_admin"; message: string }> {
  const data = res.status === 403 ? (body !== undefined ? body : await safeJson(res)) : null;
  if (res.status === 403 && data?.error !== "Reviewer access has ended.") {
    return { ok: false, kind: "not_admin", message: "Admin access required." };
  }
  return { ok: false, kind: "revoked", message: "Reviewer access has ended." };
}

/** Admin: fetch active reviewers, enrolled devices, and pending invites. */
export async function fetchAdminReviewers(
  token: string,
  opts?: RelayClientOptions,
): Promise<AdminReviewersResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/admin/reviewers`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 200) {
    const data = await safeJson(res);
    const list = Array.isArray(data?.reviewers) ? (data.reviewers as ManagedReviewer[]) : [];
    return { ok: true, reviewers: list };
  }
  if (res.status === 401 || res.status === 403) return adminAuthFailure(res);
  return { ok: false, kind: "offline", message: OFFLINE_MSG };
}

/** Admin: create a one-time 72h invite code for an eligible reviewer/admin handle. */
export async function createAdminInvite(
  token: string,
  reviewerHandle: string,
  opts?: RelayClientOptions,
): Promise<CreateInviteResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/admin/invites`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ reviewer_handle: reviewerHandle }),
    });
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 201) {
    const data = await safeJson(res);
    if (
      data &&
      typeof data.id === "string" &&
      typeof data.code === "string" &&
      typeof data.reviewer_handle === "string" &&
      (data.role === "reviewer" || data.role === "admin") &&
      typeof data.expires_at === "number"
    ) {
      return {
        ok: true,
        invite: {
          id: data.id,
          code: data.code,
          reviewer_handle: data.reviewer_handle,
          role: data.role,
          expires_at: data.expires_at,
        },
      };
    }
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 429) {
    return {
      ok: false,
      kind: "invite_cap",
      message:
        "Too many active invites (10 max). Revoke an unused invite before generating another.",
    };
  }
  if (res.status === 403) {
    const data = await safeJson(res);
    if (data?.error === "Ineligible handle") {
      return {
        ok: false,
        kind: "ineligible",
        message: "This handle is no longer an active reviewer in data/experts.json.",
      };
    }
    return adminAuthFailure(res, data);
  }
  if (res.status === 401) return adminAuthFailure(res);
  return { ok: false, kind: "offline", message: OFFLINE_MSG };
}

/** Admin: revoke an enrolled device. Relay returns 409 if it is the sole remaining admin device. */
export async function revokeAdminDevice(
  token: string,
  deviceId: string,
  opts?: RelayClientOptions,
): Promise<RevokeResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(
      `${baseUrl(opts)}/v1/admin/devices/${encodeURIComponent(deviceId)}/revoke`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      },
    );
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 200) return { ok: true };
  if (res.status === 409) {
    return {
      ok: false,
      kind: "sole_admin",
      message: "Sole active admin device — enroll another admin device before revoking.",
    };
  }
  if (res.status === 404) {
    return { ok: false, kind: "not_found", message: "Device was already revoked." };
  }
  if (res.status === 401 || res.status === 403) return adminAuthFailure(res);
  return { ok: false, kind: "offline", message: OFFLINE_MSG };
}

/** Admin: revoke a pending unused invite code. */
export async function revokeAdminInvite(
  token: string,
  inviteId: string,
  opts?: RelayClientOptions,
): Promise<RevokeResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(
      `${baseUrl(opts)}/v1/admin/invites/${encodeURIComponent(inviteId)}/revoke`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      },
    );
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }
  if (res.status === 200) return { ok: true };
  if (res.status === 404) {
    return { ok: false, kind: "not_found", message: "Invite was already used or revoked." };
  }
  if (res.status === 401 || res.status === 403) return adminAuthFailure(res);
  return { ok: false, kind: "offline", message: OFFLINE_MSG };
}

/** Count active admin devices across all active admin reviewers (used for sole-admin lockout guard). */
export function countActiveAdminDevices(reviewers: ManagedReviewer[]): number {
  let count = 0;
  for (const r of reviewers) {
    if (r.role !== "admin") continue;
    for (const d of r.devices) {
      if (d.role === "admin") count++;
    }
  }
  return count;
}

/** Format a WhatsApp-friendly invite message with code, Settings path, and 72h expiry. */
export function formatInviteShareMessage(displayName: string, code: string): string {
  return [
    `Hi ${displayName}, here is your Mool reviewer invite code:`,
    "",
    code,
    "",
    "Open Mool → Settings → About → Reviewer sign-in and enter this code. It expires in 72 hours and works once.",
  ].join("\n");
}

/** Format a device's last_used_at epoch seconds into a short relative string. */
export function formatLastActive(
  lastUsedAt: number | null,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  if (lastUsedAt === null) return "Never active";
  const diff = Math.max(0, nowSec - lastUsedAt);
  if (diff < 60) return "Active just now";
  if (diff < 3600) return `Active ${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `Active ${Math.floor(diff / 3600)}h ago`;
  return `Active ${Math.floor(diff / 86400)}d ago`;
}

/** Format a pending invite's expires_at epoch seconds into a short remaining-time string. */
export function formatExpiresIn(expiresAt: number, nowSec = Math.floor(Date.now() / 1000)): string {
  const diff = Math.max(0, expiresAt - nowSec);
  if (diff < 3600) return "Expires in <1h";
  return `Expires in ${Math.ceil(diff / 3600)}h`;
}
