import { Platform } from "react-native";
import appPkg from "../../package.json";
import { DEFAULT_RELAY_URL, type RelayClientOptions } from "../review/reviewerAuth";
import {
  isValidProfileEmail,
  isValidProfileName,
  localStore,
  type FeedbackPayload,
  type FeedbackReason,
  type LocalStore,
} from "../store/localStore";

export type { FeedbackPayload, FeedbackReason };

export interface FeedbackDraft {
  entry_id?: string | null;
  headword: string;
  sense_id?: string | null;
  reason: FeedbackReason;
  fix?: string | null;
  name?: string | null;
  email?: string | null;
  snapshot: number;
  client_ref?: string;
  app?: string;
  platform?: "ios" | "android";
}

export interface FeedbackClientOptions extends RelayClientOptions {
  store?: LocalStore;
  enqueueOnOffline?: boolean;
  nowMs?: () => number;
}

export type SubmitFeedbackResult =
  | { ok: true; status: "sent"; id: string; clientRef: string }
  | { ok: false; kind: "offline"; queued: boolean; clientRef: string; message: string }
  | {
      ok: false;
      kind: "rate_limited";
      retryAfterSec?: number;
      clientRef: string;
      message: string;
    }
  | {
      ok: false;
      kind: "in_progress";
      retryAfterSec?: number;
      clientRef: string;
      message: string;
    }
  | { ok: false; kind: "bad_request"; error: string; clientRef: string; message: string }
  | { ok: false; kind: "server_error"; clientRef: string; message: string };

export interface FlushFeedbackResult {
  sent: number;
  dropped: number;
  remaining: number;
}

const OFFLINE_MSG = "You’re offline. We saved your feedback and will send it automatically.";
const SERVER_ERROR_MSG = "The feedback server is temporarily unavailable. Please try again.";
const RATE_LIMIT_MSG = "Too many feedback submissions right now. Please try again later.";
const IN_PROGRESS_MSG = "This feedback is already being processed. Please wait a moment.";

const activeFlushes = new WeakMap<LocalStore, Promise<FlushFeedbackResult>>();

function normalizeOpt(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.normalize("NFC").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseRetryAfter(res: Response): number | undefined {
  const raw = res.headers.get("Retry-After");
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : undefined;
}

async function readErrorField(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body?.error === "string" && body.error.length > 0
      ? body.error
      : `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/** Generate an RFC 4122 v4 UUID for `client_ref` idempotency, with a Hermes-safe fallback. */
export function generateClientRef(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10, 16).join(""),
  ].join("-");
}

export const APP_PROBLEM_MAX_FIX = 500;

/** Validate a feedback draft before building or sending a payload. */
export function validateFeedbackDraft(draft: FeedbackDraft): string[] {
  const errors: string[] = [];
  const isAppProblem = draft.reason === "app_problem";
  const headword = isAppProblem ? "Mool app" : draft.headword.normalize("NFC").trim();
  if (headword.length === 0 || headword.length > 100) {
    errors.push("Word must be between 1 and 100 characters.");
  }
  if (draft.reason !== "new_word" && !isAppProblem) {
    if (!normalizeOpt(draft.entry_id) || !normalizeOpt(draft.sense_id)) {
      errors.push("Missing word sense reference.");
    }
  }
  const maxFix = isAppProblem ? APP_PROBLEM_MAX_FIX : 300;
  const fix = normalizeOpt(draft.fix);
  if (fix && fix.length > maxFix) {
    errors.push(`Details must be ${maxFix} characters or fewer.`);
  }
  if (draft.reason === "other" && !fix) {
    errors.push("Please describe what needs fixing.");
  }
  if (isAppProblem && !fix) {
    errors.push("Please describe what went wrong.");
  }
  if (!isAppProblem) {
    const name = normalizeOpt(draft.name);
    if (name && !isValidProfileName(name)) {
      errors.push("Name must be 50 characters or fewer and cannot contain links.");
    }
    const email = normalizeOpt(draft.email);
    if (email && !isValidProfileEmail(email)) {
      errors.push("Enter a valid email address (254 characters or fewer).");
    }
  }
  return errors;
}

/** Build a normalized `POST /v1/feedback` payload from a user draft. */
export function buildFeedbackPayload(draft: FeedbackDraft): FeedbackPayload {
  const isAppProblem = draft.reason === "app_problem";
  const noIds = draft.reason === "new_word" || isAppProblem;
  return {
    v: 1,
    entry_id: noIds ? null : normalizeOpt(draft.entry_id),
    headword: isAppProblem ? "Mool app" : draft.headword.normalize("NFC").trim(),
    sense_id: noIds ? null : normalizeOpt(draft.sense_id),
    reason: draft.reason,
    fix: normalizeOpt(draft.fix),
    name: isAppProblem ? null : normalizeOpt(draft.name),
    email: isAppProblem ? null : normalizeOpt(draft.email),
    app: draft.app ?? appPkg.version,
    snapshot: draft.snapshot,
    platform: draft.platform ?? (Platform.OS === "ios" ? "ios" : "android"),
    client_ref: draft.client_ref ?? generateClientRef(),
  };
}

/** Send a prepared feedback payload to `POST /v1/feedback`. */
export async function postFeedback(
  payload: FeedbackPayload,
  opts?: RelayClientOptions,
): Promise<SubmitFeedbackResult> {
  const url = `${(opts?.relayUrl ?? DEFAULT_RELAY_URL).replace(/\/+$/, "")}/v1/feedback`;
  const fetchFn = opts?.fetchFn ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return {
      ok: false,
      kind: "offline",
      queued: false,
      clientRef: payload.client_ref,
      message: OFFLINE_MSG,
    };
  }

  if (res.status === 202) {
    let id = "";
    try {
      const data = (await res.json()) as { id?: unknown };
      if (typeof data?.id === "string") id = data.id;
    } catch {
      id = "";
    }
    return { ok: true, status: "sent", id, clientRef: payload.client_ref };
  }

  if (res.status === 400 || res.status === 413) {
    const error = await readErrorField(res);
    return {
      ok: false,
      kind: "bad_request",
      error,
      clientRef: payload.client_ref,
      message: "Please check your feedback details and try again.",
    };
  }

  if (res.status === 409) {
    const retryAfterSec = parseRetryAfter(res);
    return {
      ok: false,
      kind: "in_progress",
      ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
      clientRef: payload.client_ref,
      message: IN_PROGRESS_MSG,
    };
  }

  if (res.status === 429) {
    const retryAfterSec = parseRetryAfter(res);
    return {
      ok: false,
      kind: "rate_limited",
      ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
      clientRef: payload.client_ref,
      message: RATE_LIMIT_MSG,
    };
  }

  return {
    ok: false,
    kind: "server_error",
    clientRef: payload.client_ref,
    message: SERVER_ERROR_MSG,
  };
}

/** Submit a feedback draft, queueing it offline in local storage if the network is unreachable. */
export async function submitFeedback(
  draft: FeedbackDraft,
  opts?: FeedbackClientOptions,
): Promise<SubmitFeedbackResult> {
  const payload = buildFeedbackPayload(draft);
  const res = await postFeedback(payload, opts);
  if (!res.ok && res.kind === "offline" && opts?.enqueueOnOffline !== false) {
    const store = opts?.store ?? localStore;
    await store.enqueueFeedback({ payload, queuedAt: (opts?.nowMs ?? Date.now)() });
    return { ...res, queued: true };
  }
  return res;
}

/** Save a feedback draft or payload into the offline queue for later delivery. */
export async function saveFeedbackForLater(
  draftOrPayload: FeedbackDraft | FeedbackPayload,
  opts?: Pick<FeedbackClientOptions, "store" | "nowMs">,
): Promise<FeedbackPayload> {
  const payload = "v" in draftOrPayload ? draftOrPayload : buildFeedbackPayload(draftOrPayload);
  const store = opts?.store ?? localStore;
  await store.enqueueFeedback({ payload, queuedAt: (opts?.nowMs ?? Date.now)() });
  return payload;
}

/** Flush queued offline feedback items in FIFO order, stopping on transient errors. */
export async function flushFeedbackQueue(
  opts?: FeedbackClientOptions,
): Promise<FlushFeedbackResult> {
  const store = opts?.store ?? localStore;
  const existing = activeFlushes.get(store);
  if (existing) return existing;

  const run = (async (): Promise<FlushFeedbackResult> => {
    const queue = await store.getFeedbackQueue();
    let sent = 0;
    let dropped = 0;
    let remaining = queue.length;

    for (const item of queue) {
      const res = await postFeedback(item.payload, opts);
      if (res.ok) {
        await store.removeFeedbackFromQueue(item.payload.client_ref);
        sent += 1;
        remaining -= 1;
      } else if (res.kind === "bad_request") {
        await store.removeFeedbackFromQueue(item.payload.client_ref);
        dropped += 1;
        remaining -= 1;
      } else {
        break;
      }
    }
    return { sent, dropped, remaining };
  })();

  activeFlushes.set(store, run);
  try {
    return await run;
  } finally {
    activeFlushes.delete(store);
  }
}
