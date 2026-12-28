import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

import {
  buildFeedbackPayload,
  flushFeedbackQueue,
  generateClientRef,
  saveFeedbackForLater,
  submitFeedback,
  validateFeedbackDraft,
} from "../src/feedback/feedbackApi.js";
import {
  createLocalStore,
  isValidProfileEmail,
  isValidProfileName,
  MemoryStorage,
} from "../src/store/localStore.js";

describe("localStore profile validation & feedback queue", () => {
  it("aligns URL_RE in isValidProfileName with relay/src/feedback.ts", () => {
    for (const bad of [
      "asha.in",
      "me.com",
      "www.example.org",
      "https://foo.bar",
      "http://x",
      "my.dev",
      "cool.app",
      "site.xyz",
      "link.me",
      "test.io",
      "org.net",
      "co.co",
    ]) {
      expect(isValidProfileName(bad)).toBe(false);
    }
    for (const good of ["", "Asha", "Piyush K.", "Dr. Sharma"]) {
      expect(isValidProfileName(good)).toBe(true);
    }
  });

  it("enforces <= 254 character cap on isValidProfileEmail", () => {
    const ok254 = `${"a".repeat(242)}@example.com`;
    expect(ok254.length).toBe(254);
    expect(isValidProfileEmail(ok254)).toBe(true);

    const tooLong255 = `${"a".repeat(243)}@example.com`;
    expect(tooLong255.length).toBe(255);
    expect(isValidProfileEmail(tooLong255)).toBe(false);
    expect(isValidProfileEmail("")).toBe(true);
  });

  it("manages mool:feedbackQueue:v1 FIFO order, deduplication, cap=20, and removal", async () => {
    const storage = new MemoryStorage();
    const store = createLocalStore(storage);

    await storage.setItem("mool:feedbackQueue:v1", "{bad-json");
    expect(await store.getFeedbackQueue()).toEqual([]);

    for (let i = 1; i <= 22; i += 1) {
      await store.enqueueFeedback({
        payload: buildFeedbackPayload({
          entry_id: "water",
          headword: `word-${i}`,
          sense_id: "s1",
          reason: "spelling",
          snapshot: 1,
          client_ref: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        }),
        queuedAt: i * 1000,
      });
    }

    const q = await store.getFeedbackQueue();
    expect(q).toHaveLength(20);
    expect(q[0]?.payload.headword).toBe("word-3");
    expect(q[19]?.payload.headword).toBe("word-22");

    // Re-enqueueing same client_ref deduplicates rather than duplicating.
    await store.enqueueFeedback({
      payload: buildFeedbackPayload({
        entry_id: "water",
        headword: "word-3-updated",
        sense_id: "s1",
        reason: "spelling",
        snapshot: 1,
        client_ref: "00000000-0000-4000-8000-000000000003",
      }),
      queuedAt: 99999,
    });
    const afterDedup = await store.getFeedbackQueue();
    expect(afterDedup).toHaveLength(20);
    expect(afterDedup[19]?.payload.headword).toBe("word-3-updated");

    await store.removeFeedbackFromQueue("00000000-0000-4000-8000-000000000003");
    expect(await store.getFeedbackQueue()).toHaveLength(19);

    await store.clearFeedbackQueue();
    expect(await store.getFeedbackQueue()).toEqual([]);
  });
});

describe("feedbackApi", () => {
  it("generates valid UUID v4 client_ref even without crypto.randomUUID", () => {
    expect(generateClientRef()).toMatch(/^[0-9a-fA-F-]{8,64}$/);
    const origCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: origCrypto.getRandomValues.bind(origCrypto) });
    try {
      expect(generateClientRef()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("validates drafts and requires details when reason is other", () => {
    expect(
      validateFeedbackDraft({
        entry_id: "water",
        headword: "water",
        sense_id: "s1",
        reason: "other",
        fix: "   ",
        snapshot: 1,
      }),
    ).toContain("Please describe what needs fixing.");

    expect(
      validateFeedbackDraft({
        entry_id: "water",
        headword: "water",
        sense_id: "s1",
        reason: "gender",
        fix: "",
        name: "asha.in",
        email: "bad-email",
        snapshot: 1,
      }).length,
    ).toBe(2);

    expect(
      validateFeedbackDraft({
        headword: "chai",
        reason: "new_word",
        snapshot: 1,
      }),
    ).toEqual([]);
  });

  it("normalizes payload with NFC and clears entry/sense ids for new_word", () => {
    const payload = buildFeedbackPayload({
      entry_id: "water",
      headword: "  cha\u0304i  ",
      sense_id: "s1",
      reason: "new_word",
      fix: "   ",
      name: " Asha ",
      email: "",
      snapshot: 7,
      client_ref: "11111111-1111-4111-8111-111111111111",
    });
    expect(payload).toEqual({
      v: 1,
      entry_id: null,
      headword: "chāi",
      sense_id: null,
      reason: "new_word",
      fix: null,
      name: "Asha",
      email: null,
      app: "0.1.0",
      snapshot: 7,
      platform: "android",
      client_ref: "11111111-1111-4111-8111-111111111111",
    });
  });

  it("handles 202, 400, 409, 429, 503, and offline queueing", async () => {
    const store = createLocalStore(new MemoryStorage());
    const baseDraft = {
      entry_id: "water",
      headword: "water",
      sense_id: "s1",
      reason: "spelling" as const,
      fix: "जल",
      snapshot: 1,
    };

    const res202 = await submitFeedback(baseDraft, {
      store,
      relayUrl: "https://relay.example",
      fetchFn: async () => new Response(JSON.stringify({ id: "feedback:abc" }), { status: 202 }),
    });
    expect(res202).toMatchObject({ ok: true, status: "sent", id: "feedback:abc" });

    const res400 = await submitFeedback(baseDraft, {
      store,
      fetchFn: async () => new Response(JSON.stringify({ error: "url in name" }), { status: 400 }),
    });
    expect(res400).toMatchObject({ ok: false, kind: "bad_request", error: "url in name" });
    expect(await store.getFeedbackQueue()).toHaveLength(0);

    const res409 = await submitFeedback(baseDraft, {
      store,
      fetchFn: async () =>
        new Response(JSON.stringify({ error: "In progress" }), {
          status: 409,
          headers: { "Retry-After": "30" },
        }),
    });
    expect(res409).toMatchObject({ ok: false, kind: "in_progress", retryAfterSec: 30 });

    const res429 = await submitFeedback(baseDraft, {
      store,
      fetchFn: async () =>
        new Response(JSON.stringify({ error: "Rate limited" }), {
          status: 429,
          headers: { "Retry-After": "60" },
        }),
    });
    expect(res429).toMatchObject({ ok: false, kind: "rate_limited", retryAfterSec: 60 });

    const res503 = await submitFeedback(baseDraft, {
      store,
      fetchFn: async () => new Response(JSON.stringify({ error: "Unavailable" }), { status: 503 }),
    });
    expect(res503).toMatchObject({ ok: false, kind: "server_error" });

    const resOffline = await submitFeedback(
      { ...baseDraft, client_ref: "22222222-2222-4222-8222-222222222222" },
      {
        store,
        fetchFn: async () => {
          throw new Error("Network request failed");
        },
      },
    );
    expect(resOffline).toMatchObject({
      ok: false,
      kind: "offline",
      queued: true,
      clientRef: "22222222-2222-4222-8222-222222222222",
    });
    expect(await store.getFeedbackQueue()).toHaveLength(1);
  });

  it("flushes queued items FIFO, drops 400s, stops on transient errors, and deduplicates concurrent flushes", async () => {
    const store = createLocalStore(new MemoryStorage());
    await saveFeedbackForLater(
      {
        entry_id: "water",
        headword: "first",
        sense_id: "s1",
        reason: "spelling",
        snapshot: 1,
        client_ref: "aaaa1111-1111-4111-8111-111111111111",
      },
      { store },
    );
    await saveFeedbackForLater(
      {
        entry_id: "book",
        headword: "second-bad",
        sense_id: "s1",
        reason: "spelling",
        snapshot: 1,
        client_ref: "bbbb2222-2222-4222-8222-222222222222",
      },
      { store },
    );
    await saveFeedbackForLater(
      {
        entry_id: "fire",
        headword: "third-stays",
        sense_id: "s1",
        reason: "spelling",
        snapshot: 1,
        client_ref: "cccc3333-3333-4333-8333-333333333333",
      },
      { store },
    );

    const calls: string[] = [];
    const fetchFn: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { headword: string };
      calls.push(body.headword);
      if (body.headword === "first") {
        return new Response(JSON.stringify({ id: "feedback:1" }), { status: 202 });
      }
      if (body.headword === "second-bad") {
        return new Response(JSON.stringify({ error: "bad" }), { status: 400 });
      }
      return new Response(JSON.stringify({ error: "Rate limited" }), { status: 429 });
    };

    const [r1, r2] = await Promise.all([
      flushFeedbackQueue({ store, fetchFn }),
      flushFeedbackQueue({ store, fetchFn }),
    ]);

    expect(r1).toEqual({ sent: 1, dropped: 1, remaining: 1 });
    expect(r2).toEqual(r1);
    expect(calls).toEqual(["first", "second-bad", "third-stays"]);
    const remaining = await store.getFeedbackQueue();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.payload.headword).toBe("third-stays");
  });

  it("allows up to 500 chars and no ids for app_problem while keeping 300-char limit for word fixes", () => {
    expect(
      validateFeedbackDraft({
        headword: "Mool app",
        reason: "app_problem",
        fix: "x".repeat(500),
        snapshot: 4,
      }),
    ).toEqual([]);

    expect(
      validateFeedbackDraft({
        headword: "Mool app",
        reason: "app_problem",
        fix: "x".repeat(501),
        snapshot: 4,
      }),
    ).toContain("Details must be 500 characters or fewer.");

    expect(
      validateFeedbackDraft({
        headword: "Mool app",
        reason: "app_problem",
        fix: "   ",
        snapshot: 4,
      }),
    ).toContain("Please describe what went wrong.");

    expect(
      validateFeedbackDraft({
        entry_id: "water",
        headword: "water",
        sense_id: "s1",
        reason: "spelling",
        fix: "x".repeat(301),
        snapshot: 4,
      }),
    ).toContain("Details must be 300 characters or fewer.");

    const payload = buildFeedbackPayload({
      entry_id: "water",
      headword: "ignored",
      sense_id: "s1",
      reason: "app_problem",
      fix: "Crash on search",
      name: "Asha",
      email: "asha@example.com",
      snapshot: 4,
    });
    expect(payload.headword).toBe("Mool app");
    expect(payload.entry_id).toBeNull();
    expect(payload.sense_id).toBeNull();
    expect(payload.name).toBeNull();
    expect(payload.email).toBeNull();
  });
});
