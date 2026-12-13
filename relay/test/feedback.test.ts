import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { purgeExpiredRows } from "../src/db.js";
import { handleFeedbackContactDelete, handleFeedbackPost } from "../src/feedback.js";
import { MoolBotClient } from "../src/github.js";

const SCHEMA = readFileSync(
  fileURLToPath(new URL("../migrations/0001_init.sql", import.meta.url)),
  "utf8",
);
const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const NOW = 1_765_065_600;
const DAY = 86_400;
const ref = (i: number) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`;

function d1() {
  const s = new DatabaseSync(":memory:");
  s.exec(SCHEMA);
  const st = (q: string, a: unknown[] = []) => ({
    bind: (...x: unknown[]) => st(q, x),
    first: async <T>() => (s.prepare(q).get(...(a as never[])) ?? null) as T | null,
    run: async () => {
      const ch = Number(s.prepare(q).run(...(a as never[])).changes);
      return { success: true, meta: { changes: ch } };
    },
  });
  const batch = (xs: Array<{ run: () => Promise<unknown> }>) => Promise.all(xs.map((x) => x.run()));
  return { s, db: { prepare: (q: string) => st(q), batch } as unknown as D1Database };
}

function gh() {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  const fetchFn: typeof fetch = async (u, init) => {
    const url = String(u);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, method, body });
    const tok = '{"token":"t","expires_at":"2099-01-01T00:00:00Z"}';
    return new Response(
      url.includes("/access_tokens") ? tok : method === "GET" ? "[]" : '{"number":1,"id":9}',
      { status: 201 },
    );
  };
  const cfg = { appId: "1", privateKeyPem: PEM, installationId: "2", repo: "o/r", fetchFn };
  return { client: new MoolBotClient({ ...cfg, nowSec: () => NOW }), calls };
}

const BASE = {
  v: 1,
  entry_id: "01J1",
  headword: "hospital",
  sense_id: "s1",
  reason: "spelling",
  fix: "रुग्णालय",
  name: "Ravi",
  email: "r@e.com",
  app: "1.0",
  snapshot: 12,
  platform: "ios",
};
const base = (ov: Record<string, unknown> = {}) => ({ ...BASE, client_ref: ref(1), ...ov });
const post = (b: unknown, ip = "203.0.113.10") => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
  const body = typeof b === "string" ? b : JSON.stringify(b);
  return new Request("https://r/v1/feedback", { method: "POST", headers, body });
};
const delReq = (sec: string) =>
  new Request("https://r/v1/feedback/d1/contact", {
    method: "DELETE",
    headers: { "X-Mool-Close-Secret": sec },
  });
afterEach(() => vi.restoreAllMocks());

describe("relay feedback core", () => {
  it("validates payload strictly", async () => {
    const deps = { db: d1().db, github: gh().client, ipHashSalt: "s", closeHookSecret: "k" };
    const st = async (b: unknown) => (await handleFeedbackPost(post(b), deps)).status;
    expect(await st("x".repeat(4097))).toBe(413);
    expect(await st("{bad")).toBe(400);
    const bads = [
      { note: 1 },
      { reason: "x" },
      { reason: "new_word" },
      { name: "https://a.com" },
      { name: "www.b.org" },
      { email: "bad" },
      { fix: "a".repeat(301) },
    ];
    for (const bad of bads) expect(await st(base(bad))).toBe(400);
  });

  it("round-trips backticks, isolates email, logs zero secrets", async () => {
    const { db, s } = d1();
    const { client, calls } = gh();
    const evil = '```json\n{"injected":true}\n```';
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "error")];
    const d = {
      db,
      github: client,
      ipHashSalt: "s",
      closeHookSecret: "sec-val",
      nowSec: () => NOW,
      generateId: () => "op-1",
    };
    expect((await handleFeedbackPost(post(base({ fix: evil }), "198.51.100.77"), d)).status).toBe(
      202,
    );
    const issue = JSON.parse(calls.find((c) => c.url.endsWith("/issues"))!.body) as {
      body: string;
    };
    expect(issue.body).not.toContain("r@e.com");
    const parsed = JSON.parse(issue.body) as Record<string, unknown>;
    expect(parsed).toMatchObject({ fix: evil, has_email: true });
    expect("email" in parsed).toBe(false);
    expect(s.prepare("SELECT email FROM contact_emails").get()).toEqual({ email: "r@e.com" });
    const out = JSON.stringify(spies.map((x) => x.mock.calls));
    for (const leak of ["198.51.100.77", "r@e.com", "sec-val"]) expect(out).not.toContain(leak);
  });

  it("enforces 5/hr, 20/day, 300/day limits and 7-day idempotency", async () => {
    const { db, s } = d1();
    const { client, calls } = gh();
    let now = NOW;
    let n = 0;
    const ip = "203.0.113.42";
    const send = (i: number, addr = ip) => {
      const deps = { db, github: client, ipHashSalt: "s", closeHookSecret: "k" };
      return handleFeedbackPost(post(base({ client_ref: ref(i) }), addr), {
        ...deps,
        nowSec: () => now,
        generateId: () => `i-${++n}`,
      });
    };
    for (let h = 0; h < 4; h++) {
      now = NOW + h * 3600;
      for (let i = 0; i < 5; i++) expect((await send(n + 1)).status).toBe(202);
      if (h === 0) expect((await send(99)).status).toBe(429);
    }
    now = NOW + 4 * 3600;
    expect((await send(98)).status).toBe(429);
    expect(await (await send(1)).json()).toEqual({ id: "feedback:i-1" });
    expect(calls.filter((c) => c.url.endsWith("/issues"))).toHaveLength(20);
    const keys = s.prepare("SELECT bucket_key FROM rate_limits").all() as Array<{
      bucket_key: string;
    }>;
    expect(keys.some((k) => k.bucket_key.includes(ip))).toBe(false);
    const day = new Date(now * 1000).toISOString().slice(0, 10);
    const ins = s.prepare("INSERT OR REPLACE INTO rate_limits VALUES (?,?,?)");
    ins.run(`fb:global:${day}`, 300, now + DAY);
    expect((await send(97, "198.51.100.2")).status).toBe(429);
  });

  it("authenticates DELETE contact, purges expired rows, caches token", async () => {
    const { db, s } = d1();
    const { client, calls } = gh();
    const deps = { db, github: client, ipHashSalt: "s", closeHookSecret: "top" };
    await handleFeedbackPost(post(base()), { ...deps, nowSec: () => NOW, generateId: () => "d1" });
    const del = (sec: string) => handleFeedbackContactDelete(delReq(sec), "d1", deps);
    expect((await del("bad")).status).toBe(401);
    expect((await del("top")).status).toBe(200);
    expect((await del("top")).status).toBe(404);
    const ce = s.prepare("INSERT INTO contact_emails VALUES (?,?,?,?)");
    ce.run("feedback:o", "o@e.c", NOW - 9e5, NOW - 1);
    ce.run("feedback:n", "n@e.c", NOW, NOW + DAY);
    const ic = s.prepare("INSERT INTO invite_codes VALUES (?,?,?,?,?,?,?,NULL,NULL,NULL)");
    ic.run("i1", "h1", "su", "reviewer", "pi", NOW - 6e6, NOW - 31 * DAY);
    ic.run("i2", "h2", "su", "reviewer", "pi", NOW - 9e5, NOW - 7 * DAY);
    expect(await purgeExpiredRows(db, NOW)).toMatchObject({ contactEmails: 1, inviteCodes: 1 });
    await client.listIssues(["feedback"]);
    await client.createComment(1, "{}");
    await client.addLabels(1, ["accepted"]);
    await client.closeIssue(1);
    expect(calls.filter((c) => c.url.includes("/access_tokens"))).toHaveLength(1);
  });
});
