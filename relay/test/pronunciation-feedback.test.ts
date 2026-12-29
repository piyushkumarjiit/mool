import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { handleFeedbackPost } from "../src/feedback.js";
import { MoolBotClient } from "../src/github.js";

const SCHEMA = readFileSync(
  fileURLToPath(new URL("../migrations/0001_init.sql", import.meta.url)),
  "utf8",
);
const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

function makeDb() {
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
  return { prepare: (q: string) => st(q), batch } as unknown as D1Database;
}

describe("relay pronunciation feedback", () => {
  it("accepts reason=pronunciation and labels the created GitHub issue", async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchFn: typeof fetch = async (u, init) => {
      const url = String(u);
      const body = typeof init?.body === "string" ? init.body : "";
      calls.push({ url, body });
      return new Response(
        url.includes("/access_tokens")
          ? '{"token":"t","expires_at":"2099-01-01T00:00:00Z"}'
          : '{"number":7,"id":77}',
        { status: 201 },
      );
    };
    const github = new MoolBotClient({
      appId: "1",
      privateKeyPem: PEM,
      installationId: "2",
      repo: "o/r",
      fetchFn,
      nowSec: () => 1_765_065_600,
    });
    const req = new Request("https://r/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10" },
      body: JSON.stringify({
        v: 1,
        entry_id: "water",
        headword: "water",
        sense_id: "s1",
        reason: "pronunciation",
        fix: "Sounds mechanical",
        name: null,
        email: null,
        app: "0.1.0",
        snapshot: 1,
        platform: "ios",
        client_ref: "00000000-0000-4000-8000-000000000099",
      }),
    });

    const res = await handleFeedbackPost(req, {
      db: makeDb(),
      github,
      ipHashSalt: "test-salt-0123456789",
      closeHookSecret: "k",
    });
    expect(res.status).toBe(202);
    const issueCall = calls.find((c) => c.url.endsWith("/issues"));
    expect(issueCall).toBeDefined();
    const issueBody = JSON.parse(issueCall!.body) as { title: string; labels: string[] };
    expect(issueBody.title).toBe("[pronunciation] water");
    expect(issueBody.labels).toEqual(["feedback", "reason:pronunciation"]);
  });
});
