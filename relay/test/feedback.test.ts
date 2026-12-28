import { createVerify, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { purgeExpiredRows } from "../src/db.js";
import { handleFeedbackContactDelete, handleFeedbackPost } from "../src/feedback.js";
import { MoolBotClient } from "../src/github.js";
import worker, { type Env } from "../src/index.js";

const SCHEMA = readFileSync(
  fileURLToPath(new URL("../migrations/0001_init.sql", import.meta.url)),
  "utf8",
);
const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const SALT = "test-salt-0123456789";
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

function gh(fail = false, pem = PEM) {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  const fetchFn: typeof fetch = async (u, init) => {
    const url = String(u);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, method, body });
    const tok = '{"token":"t","expires_at":"2099-01-01T00:00:00Z"}';
    if (fail && url.endsWith("/issues")) return new Response("{}", { status: 502 });
    return new Response(
      url.includes("/access_tokens") ? tok : method === "GET" ? "[]" : '{"number":1,"id":9}',
      { status: 201 },
    );
  };
  const cfg = { appId: "1", privateKeyPem: pem, installationId: "2", repo: "o/r", fetchFn };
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
    const deps = { db: d1().db, github: gh().client, ipHashSalt: SALT, closeHookSecret: "k" };
    const st = async (b: unknown) => (await handleFeedbackPost(post(b), deps)).status;
    expect(await st("x".repeat(4097))).toBe(413);
    expect(await st("{bad")).toBe(400);
    const bads = [
      { note: 1 },
      { reason: "x" },
      { reason: "new_word" },
      { name: "https://a.com" },
      { name: "www.b.org" },
      { name: "ftp://evil.ru" },
      { name: "x://y" },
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
      ipHashSalt: SALT,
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
      const deps = { db, github: client, ipHashSalt: SALT, closeHookSecret: "k" };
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
    const deps = { db, github: client, ipHashSalt: SALT, closeHookSecret: "top" };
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

  it("signs App JWTs with a GitHub-style PKCS#1 private key", async () => {
    const pk = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pkcs1 = pk.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    expect(pkcs1).toContain("BEGIN RSA PRIVATE KEY");
    const auths: string[] = [];
    const fetchFn: typeof fetch = async (_u, init) => {
      auths.push((init?.headers as Record<string, string>).Authorization!.slice(7));
      return new Response('{"token":"t","expires_at":"2099-01-01T00:00:00Z"}', { status: 201 });
    };
    const cfg = { appId: "7", privateKeyPem: pkcs1, installationId: "2", repo: "o/r", fetchFn };
    await new MoolBotClient({ ...cfg, nowSec: () => NOW }).createComment(1, "x");
    const [h, p, sig] = auths[0]!.split(".");
    const verifier = createVerify("RSA-SHA256").update(`${h}.${p}`);
    expect(verifier.verify(pk.publicKey, Buffer.from(sig!, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(p!, "base64url").toString())).toMatchObject({ iss: "7" });
  });

  it("refuses with 503 and writes nothing when IP_HASH_SALT is missing or short", async () => {
    const { db, s } = d1();
    const { client, calls } = gh();
    for (const salt of [undefined, "", "short"]) {
      const deps = { db, github: client, ipHashSalt: salt as string, closeHookSecret: "k" };
      const res = await handleFeedbackPost(post(base()), deps);
      expect(res.status).toBe(503);
      expect(res.headers.get("Content-Type")).toBe("application/json");
    }
    expect(s.prepare("SELECT COUNT(*) AS n FROM rate_limits").get()).toEqual({ n: 0 });
    expect(s.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get()).toEqual({ n: 0 });
    expect(calls).toHaveLength(0);
  });

  it("rejects an oversized chunked body without Content-Length", async () => {
    const chunk = new TextEncoder().encode("x".repeat(1024));
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent++ < 1000) c.enqueue(chunk);
        else c.close();
      },
    });
    const req = new Request("https://r/v1/feedback", {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);
    expect(req.headers.get("Content-Length")).toBeNull();
    const deps = { db: d1().db, github: gh().client, ipHashSalt: SALT, closeHookSecret: "k" };
    expect((await handleFeedbackPost(req, deps)).status).toBe(413);
    expect(sent).toBeLessThan(10);
  });

  it("returns JSON 503 on GitHub failure, frees the client_ref, and never duplicates issues", async () => {
    const { db, s } = d1();
    const bad = gh(true);
    let n = 0;
    const deps = (github: MoolBotClient) => ({
      db,
      github,
      ipHashSalt: SALT,
      closeHookSecret: "k",
      nowSec: () => NOW,
      generateId: () => `g-${++n}`,
    });
    const r1 = await handleFeedbackPost(post(base()), deps(bad.client));
    expect(r1.status).toBe(503);
    expect(await r1.json()).toEqual({ error: "Unavailable" });
    expect(s.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get()).toEqual({ n: 0 });
    expect(s.prepare("SELECT COUNT(*) AS n FROM contact_emails").get()).toEqual({ n: 0 });
    const counts = () => s.prepare("SELECT SUM(count) AS c FROM rate_limits").get();
    expect(counts()).toEqual({ c: 0 });
    const good = gh();
    const [a, b] = await Promise.all([
      handleFeedbackPost(post(base()), deps(good.client)),
      handleFeedbackPost(post(base()), deps(good.client)),
    ]);
    const [ok, busy] = a.status === 202 ? [a, b] : [b, a];
    expect([ok.status, busy.status]).toEqual([202, 409]);
    expect(busy.headers.get("Retry-After")).not.toBeNull();
    const id = await ok.json();
    expect(good.calls.filter((c) => c.url.endsWith("/issues"))).toHaveLength(1);
    const again = await handleFeedbackPost(post(base()), deps(good.client));
    expect(again.status).toBe(202);
    expect(await again.json()).toEqual(id);
    expect(counts()).toEqual({ c: 3 });
    const glob = s
      .prepare("SELECT count FROM rate_limits WHERE bucket_key LIKE 'fb:global:%'")
      .get();
    expect(glob).toEqual({ count: 1 });
  });

  it("reclaims a stale in-flight client_ref instead of acknowledging a missing issue", async () => {
    const { db, s } = d1();
    const { client, calls } = gh();
    s.prepare("INSERT INTO idempotency_keys VALUES (?,?,?,?)").run(
      ref(1),
      "pending:feedback:dead",
      NOW,
      NOW + 120,
    );
    const deps = { db, github: client, ipHashSalt: SALT, closeHookSecret: "k" };
    const at = (t: number) =>
      handleFeedbackPost(post(base()), { ...deps, nowSec: () => t, generateId: () => "live" });
    expect((await at(NOW + 10)).status).toBe(409);
    expect(calls.filter((c) => c.url.endsWith("/issues"))).toHaveLength(0);
    const res = await at(NOW + 121);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: "feedback:live" });
    expect(calls.filter((c) => c.url.endsWith("/issues"))).toHaveLength(1);
  });

  it("reuses the Mool Bot installation token across Worker fetch calls", async () => {
    const { db } = d1();
    const { calls } = gh();
    const fetchMock = vi.fn<typeof fetch>(async (u, init) => {
      calls.push({ url: String(u), method: init?.method ?? "GET", body: String(init?.body ?? "") });
      const tok = '{"token":"t","expires_at":"2099-01-01T00:00:00Z"}';
      return new Response(String(u).includes("/access_tokens") ? tok : '{"number":1}', {
        status: 201,
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const env = {
      DB: db,
      MOOL_BOT_APP_ID: "1",
      MOOL_BOT_PRIVATE_KEY: PEM,
      MOOL_BOT_INSTALLATION_ID: "2",
      MOOL_FEEDBACK_REPO: "o/r",
      CLOSE_HOOK_SECRET: "k",
      IP_HASH_SALT: SALT,
    } as Env;
    for (const i of [1, 2, 3]) {
      const res = await worker.fetch(post(base({ client_ref: ref(i) })), env);
      expect(res.status).toBe(202);
    }
    vi.unstubAllGlobals();
    expect(calls.filter((c) => c.url.includes("/access_tokens"))).toHaveLength(1);
    expect(calls.filter((c) => c.url.endsWith("/issues"))).toHaveLength(3);
  });

  it("writes a Markdown-inert issue body that JSON.parse restores exactly", async () => {
    const { db } = d1();
    const { client, calls } = gh();
    const fix =
      "@octocat ![x](https://e.x/i.png) #12 <b>hi</b> `c` *a* _b_ |t| ~s~ & [l](u) see www.evil.example/x";
    const name = "J.Kumar @org/team";
    const deps = { db, github: client, ipHashSalt: SALT, closeHookSecret: "k" };
    const res = await handleFeedbackPost(post(base({ fix, name })), deps);
    expect(res.status).toBe(202);
    const { body } = JSON.parse(calls.find((c) => c.url.endsWith("/issues"))!.body) as {
      body: string;
    };
    for (const raw of ["@", "#", "<", ">", "`", "[", "]", "*", "_", "|", "~", "&", "!", ".", "://"])
      expect(body).not.toContain(raw);
    expect(
      body
        .split("/")
        .slice(0, -1)
        .every((part) => part.endsWith("\\")),
    ).toBe(true);
    expect(JSON.parse(body)).toMatchObject({ fix, name, entry_id: "01J1", sense_id: "s1" });
  });

  it("refuses POST with JSON 503 and writes nothing when CLOSE_HOOK_SECRET is unset", async () => {
    const { db, s } = d1();
    const { client, calls } = gh();
    const deps = { db, github: client, ipHashSalt: SALT, closeHookSecret: "" };
    const res = await handleFeedbackPost(post(base()), deps);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Unavailable" });
    expect(calls).toHaveLength(0);
    for (const t of ["idempotency_keys", "contact_emails", "rate_limits"])
      expect(s.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).toEqual({ n: 0 });
  });

  it("returns JSON 400 for a malformed contact id escape", async () => {
    const deps = { db: d1().db, closeHookSecret: "top" };
    const res = await handleFeedbackContactDelete(delReq("top"), "%E0", deps);
    expect(res.status).toBe(400);
    expect(res.headers.get("Content-Type")).toBe("application/json");
  });

  it("refuses POST with JSON 503 when a Mool Bot secret is unset", async () => {
    const { db, s } = d1();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const env = {
      DB: db,
      MOOL_BOT_APP_ID: "1",
      MOOL_BOT_INSTALLATION_ID: "2",
      MOOL_FEEDBACK_REPO: "o/r",
      CLOSE_HOOK_SECRET: "k",
      IP_HASH_SALT: SALT,
    } as Env;
    const res = await worker.fetch(post(base()), env);
    vi.unstubAllGlobals();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(s.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get()).toEqual({ n: 0 });
  });

  it("accepts app_problem reports with app-problem label only and rejects invalid ones", async () => {
    const { db, s } = d1();
    const { client, calls } = gh();
    const deps = {
      db,
      github: client,
      ipHashSalt: SALT,
      closeHookSecret: "k",
      nowSec: () => NOW,
      generateId: () => "prob-1",
    };
    const problem = (ov: Record<string, unknown> = {}) => ({
      v: 1,
      headword: "Mool app",
      reason: "app_problem",
      fix: "a".repeat(500),
      app: "1.0",
      snapshot: 12,
      platform: "ios",
      client_ref: ref(50),
      ...ov,
    });

    const ok = await handleFeedbackPost(post(problem()), deps);
    expect(ok.status).toBe(202);
    expect(await ok.json()).toEqual({ id: "feedback:prob-1" });
    const issue = JSON.parse(calls.find((c) => c.url.endsWith("/issues"))!.body) as {
      title: string;
      labels: string[];
      body: string;
    };
    expect(issue.title).toBe("[app_problem] ios 1.0");
    expect(issue.labels).toEqual(["app-problem"]);
    expect(JSON.parse(issue.body)).toMatchObject({
      reason: "app_problem",
      headword: "Mool app",
      entry_id: null,
      sense_id: null,
      name: null,
      has_email: false,
    });
    expect(s.prepare("SELECT COUNT(*) AS n FROM contact_emails").get()).toEqual({ n: 0 });

    const bads: Array<Record<string, unknown>> = [
      { entry_id: "01J1" },
      { sense_id: "s1" },
      { name: "Ravi" },
      { email: "r@e.com" },
      { headword: "hospital" },
      { headword: "Mool app " },
      { fix: "" },
      { fix: "   " },
      { fix: null },
      { fix: "a".repeat(501) },
      { os: "ios 18" },
    ];
    for (const bad of bads) {
      const res = await handleFeedbackPost(post(problem({ client_ref: ref(51), ...bad })), deps);
      expect(res.status).toBe(400);
    }

    const wordTooLong = await handleFeedbackPost(
      post(base({ client_ref: ref(52), fix: "a".repeat(301) })),
      deps,
    );
    expect(wordTooLong.status).toBe(400);
  });

  it("refuses unknown os key on word feedback", async () => {
    const deps = { db: d1().db, github: gh().client, ipHashSalt: SALT, closeHookSecret: "k" };
    const res = await handleFeedbackPost(post(base({ os: "ios" })), deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "os" });
  });
});
