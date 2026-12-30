import type { MoolAcceptV1 } from "@mool/schema";
import {
  clearReviewerSession,
  DEFAULT_RELAY_URL,
  markAccessEndedNoticePending,
  type RelayClientOptions,
} from "./reviewerAuth";

export type FeedbackReason =
  | "wrong_word"
  | "spelling"
  | "gender"
  | "example"
  | "better_word"
  | "pronunciation"
  | "new_word"
  | "other";

export interface ReviewFeedbackPayload {
  v: 1;
  feedback_id: string;
  entry_id: string | null;
  headword: string;
  sense_id: string | null;
  reason: FeedbackReason;
  fix: string | null;
  name: string | null;
  has_email: boolean;
  app?: string;
  snapshot?: number;
  platform?: "ios" | "android";
}

export interface ReviewQueueItem {
  issue_number: number;
  created_at: string;
  feedback: ReviewFeedbackPayload;
}

export type ReviewQueueResult =
  | { ok: true; items: ReviewQueueItem[] }
  | { ok: false; kind: "revoked" | "rate_limited" | "offline" | "error"; message: string };

export type ReviewAcceptResult =
  | { ok: true; issue_number: number; feedback_id: string; attested_at: string }
  | {
      ok: false;
      kind: "revoked" | "conflict" | "rate_limited" | "bad_request" | "offline" | "error";
      message: string;
    };

export type ReviewRejectResult =
  | { ok: true; issue_number: number; feedback_id: string }
  | {
      ok: false;
      kind: "revoked" | "conflict" | "rate_limited" | "bad_request" | "offline" | "error";
      message: string;
    };

export type FeedbackContactResult =
  | { ok: true; email: string }
  | {
      ok: false;
      kind: "not_found" | "revoked" | "rate_limited" | "offline" | "error";
      message: string;
    };

const OFFLINE_MSG = "Couldn’t reach the server. Check your internet connection and try again.";
const REVOKED_MSG = "Reviewer access has ended. Sign in again to continue reviewing.";
const RATE_LIMIT_MSG = "Too many requests right now. Please wait a moment and try again.";

function baseUrl(opts?: RelayClientOptions): string {
  return (opts?.relayUrl ?? DEFAULT_RELAY_URL).replace(/\/+$/, "");
}

function getFetch(opts?: RelayClientOptions): typeof fetch {
  return opts?.fetchFn ?? fetch;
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

function isFeedbackReason(v: unknown): v is FeedbackReason {
  return (
    v === "wrong_word" ||
    v === "spelling" ||
    v === "gender" ||
    v === "example" ||
    v === "better_word" ||
    v === "pronunciation" ||
    v === "new_word" ||
    v === "other"
  );
}

function parseQueueItem(raw: unknown): ReviewQueueItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.issue_number !== "number" || !Number.isInteger(o.issue_number)) return null;
  if (typeof o.created_at !== "string") return null;
  const fb = o.feedback;
  if (!fb || typeof fb !== "object" || Array.isArray(fb)) return null;
  const f = fb as Record<string, unknown>;
  if (typeof f.feedback_id !== "string" || typeof f.headword !== "string") return null;
  if (!isFeedbackReason(f.reason)) return null;

  const feedback: ReviewFeedbackPayload = {
    v: 1,
    feedback_id: f.feedback_id,
    entry_id: typeof f.entry_id === "string" ? f.entry_id : null,
    headword: f.headword,
    sense_id: typeof f.sense_id === "string" ? f.sense_id : null,
    reason: f.reason,
    fix: typeof f.fix === "string" ? f.fix : null,
    name: typeof f.name === "string" ? f.name : null,
    has_email: Boolean(f.has_email),
    ...(typeof f.app === "string" ? { app: f.app } : {}),
    ...(typeof f.snapshot === "number" ? { snapshot: f.snapshot } : {}),
    ...(f.platform === "ios" || f.platform === "android" ? { platform: f.platform } : {}),
  };
  return { issue_number: o.issue_number, created_at: o.created_at, feedback };
}

/** Fetch open unreviewed feedback items from GET /v1/review/queue. */
export async function fetchReviewQueue(
  deviceToken: string,
  opts?: RelayClientOptions,
): Promise<ReviewQueueResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/review/queue`, {
      method: "GET",
      headers: { Authorization: `Bearer ${deviceToken}` },
    });
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }

  if (res.status === 401 || res.status === 403) {
    await clearReviewerSession();
    markAccessEndedNoticePending();
    return { ok: false, kind: "revoked", message: REVOKED_MSG };
  }
  if (res.status === 429) {
    return { ok: false, kind: "rate_limited", message: RATE_LIMIT_MSG };
  }
  if (!res.ok) {
    return { ok: false, kind: "error", message: "Couldn’t load the review queue. Try again." };
  }

  const data = await safeJson(res);
  const rawItems = Array.isArray(data?.items) ? data.items : [];
  const items: ReviewQueueItem[] = [];
  for (const item of rawItems) {
    const parsed = parseQueueItem(item);
    if (parsed) items.push(parsed);
  }
  return { ok: true, items };
}

/** Submit an accepted patch or new-word addition via POST /v1/review/accept. */
export async function submitReviewAccept(
  deviceToken: string,
  issueNumber: number,
  accept: MoolAcceptV1,
  opts?: RelayClientOptions,
): Promise<ReviewAcceptResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/review/accept`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${deviceToken}`,
      },
      body: JSON.stringify({ issue_number: issueNumber, accept }),
    });
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }

  if (res.status === 401 || res.status === 403) {
    await clearReviewerSession();
    markAccessEndedNoticePending();
    return { ok: false, kind: "revoked", message: REVOKED_MSG };
  }
  if (res.status === 409) {
    return {
      ok: false,
      kind: "conflict",
      message: "This suggestion was already reviewed or is no longer open.",
    };
  }
  if (res.status === 429) {
    return { ok: false, kind: "rate_limited", message: RATE_LIMIT_MSG };
  }
  if (res.status === 400) {
    return {
      ok: false,
      kind: "bad_request",
      message: "The suggested edit did not pass validation.",
    };
  }
  if (!res.ok) {
    return { ok: false, kind: "error", message: "Couldn’t submit acceptance. Try again." };
  }

  const data = await safeJson(res);
  return {
    ok: true,
    issue_number: typeof data?.issue_number === "number" ? data.issue_number : issueNumber,
    feedback_id: typeof data?.feedback_id === "string" ? data.feedback_id : accept.feedback_id,
    attested_at:
      typeof data?.attested_at === "string" ? data.attested_at : new Date().toISOString(),
  };
}

/** Reject and close a feedback issue via POST /v1/review/reject. */
export async function submitReviewReject(
  deviceToken: string,
  issueNumber: number,
  feedbackId: string,
  opts?: RelayClientOptions,
): Promise<ReviewRejectResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(`${baseUrl(opts)}/v1/review/reject`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${deviceToken}`,
      },
      body: JSON.stringify({ issue_number: issueNumber, feedback_id: feedbackId }),
    });
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }

  if (res.status === 401 || res.status === 403) {
    await clearReviewerSession();
    markAccessEndedNoticePending();
    return { ok: false, kind: "revoked", message: REVOKED_MSG };
  }
  if (res.status === 409) {
    return {
      ok: false,
      kind: "conflict",
      message: "This suggestion was already reviewed or closed.",
    };
  }
  if (res.status === 429) {
    return { ok: false, kind: "rate_limited", message: RATE_LIMIT_MSG };
  }
  if (res.status === 400) {
    return { ok: false, kind: "bad_request", message: "Invalid rejection request." };
  }
  if (!res.ok) {
    return { ok: false, kind: "error", message: "Couldn’t reject suggestion. Try again." };
  }

  return { ok: true, issue_number: issueNumber, feedback_id: feedbackId };
}

/** Fetch the sender's optional contact email only on explicit reviewer tap. */
export async function fetchFeedbackContact(
  deviceToken: string,
  feedbackId: string,
  opts?: RelayClientOptions,
): Promise<FeedbackContactResult> {
  let res: Response;
  try {
    res = await getFetch(opts)(
      `${baseUrl(opts)}/v1/feedback/${encodeURIComponent(feedbackId)}/contact`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
    );
  } catch {
    return { ok: false, kind: "offline", message: OFFLINE_MSG };
  }

  if (res.status === 401 || res.status === 403) {
    await clearReviewerSession();
    markAccessEndedNoticePending();
    return { ok: false, kind: "revoked", message: REVOKED_MSG };
  }
  if (res.status === 404) {
    return { ok: false, kind: "not_found", message: "Contact email is no longer available." };
  }
  if (res.status === 429) {
    return { ok: false, kind: "rate_limited", message: RATE_LIMIT_MSG };
  }
  if (!res.ok) {
    return { ok: false, kind: "error", message: "Couldn’t load contact email. Try again." };
  }

  const data = await safeJson(res);
  if (typeof data?.email !== "string" || !data.email) {
    return { ok: false, kind: "not_found", message: "Contact email is no longer available." };
  }
  return { ok: true, email: data.email };
}
