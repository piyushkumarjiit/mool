import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalJson as schemaCanonicalJson } from "../../packages/schema/src/canonical.js";
import * as A from "../src/auth.js";
import { storeContactEmail } from "../src/db.js";
import { ExpertsCache, type RelayExpert } from "../src/experts.js";
import type { GitHubIssue, MoolBotClient } from "../src/github.js";
import * as R from "../src/review.js";

const SCHEMA = readFileSync(
  fileURLToPath(new URL("../migrations/0001_init.sql", import.meta.url)),
  "utf8",
);
const NOW = 1_765_065_600;
const ATTEST = "attest-" + "a".repeat(26);
const mkE = (handle: string, role: RelayExpert["role"]): RelayExpert => ({
  handle,
  display_name: handle,
  github_username: role === "admin" ? handle : null,
  role,
  status: "active",
  contributor_terms_version: "v1",
});
const req = (m: string, p: string, tok: string, b?: unknown) =>
  new Request(`https://r${p}`, {
    method: m,
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": "198.51.100.2",
      Authorization: `Bearer ${tok}`,
    },
    ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
  });
const ACCEPT_V1 = {
  v: 1,
  schema: "mool-accept-v1",
  action: "accept",
  feedback_id: "feedback:01JTEST",
  entry_id: "01JENTRY",
  base_revision_id: "rev_1",
  sense_id: "s1",
  patched_payload: { b: 2, a: "पानी" },
  credit_name: "Ravi K.",
};

function setup(opts?: { failComment?: boolean; issue?: Partial<GitHubIssue> }) {
  const s = new DatabaseSync(":memory:");
  s.exec(SCHEMA);
  const prep = (q: string, a: unknown[] = []) => ({
    bind: (...x: unknown[]) => prep(q, x),
    first: async <T>() => (s.prepare(q).get(...(a as never[])) ?? null) as T | null,
    all: async <T>() => ({ results: s.prepare(q).all(...(a as never[])) as T[] }),
    run: async () => ({
      success: true,
      meta: { changes: Number(s.prepare(q).run(...(a as never[])).changes) },
    }),
  });
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const expertsList = [
    mkE("piyush", "admin"),
    mkE("sunita", "reviewer"),
    mkE("ed", "expert_editor"),
  ];
  const base: GitHubIssue = {
    number: 42,
    title: "[spelling] water",
    state: "open",
    labels: [{ name: "feedback" }],
    created_at: "2026-12-13T10:00:00Z",
    body: JSON.stringify({
      v: 1,
      feedback_id: "feedback:01JTEST",
      headword: "water",
      has_email: true,
      email: "leak@example.com",
    }),
    ...opts?.issue,
  };
  const github = {
    listIssues: async () => [
      base,
      { ...base, number: 43, labels: [{ name: "accepted" }] },
      { ...base, number: 44, labels: [{ name: "rejected" }] },
    ],
    getIssue: async (n: number) => (
      calls.push({ op: "getIssue", args: [n] }),
      { ...base, number: n }
    ),
    createComment: async (n: number, b: string) => {
      calls.push({ op: "createComment", args: [n, b] });
      if (opts?.failComment) throw new Error("GitHub 502");
      return { id: 1 };
    },
    addLabels: async (n: number, l: string[]) => void calls.push({ op: "addLabels", args: [n, l] }),
    closeIssue: async (n: number) => void calls.push({ op: "closeIssue", args: [n] }),
  } as unknown as MoolBotClient;
  const experts = new ExpertsCache("https://example.test/e.json", {
    fetchFn: async () =>
      new Response(JSON.stringify({ schema_version: 1, experts: expertsList }), { status: 200 }),
    nowSec: () => NOW,
  });
  const deps: R.ReviewDeps = {
    db: { prepare: (q: string) => prep(q) } as unknown as D1Database,
    experts,
    github,
    relayAttestSecret: ATTEST,
    tokenPepper: "pepper-" + "p".repeat(21),
    ipHashSalt: "salt-" + "s".repeat(15),
    nowSec: () => NOW,
  };
  const enroll = async (handle: string, role: "reviewer" | "admin") => {
    const tok = `mool_rev_${handle}_${role}`;
    const id = `dev_${handle}`;
    const q =
      "INSERT INTO reviewer_devices (id,token_hash,reviewer_handle,role,platform,label,created_at,last_used_at) VALUES (?,?,?,?,?,?,?,?)";
    s.prepare(q).run(
      id,
      await A.hmacSha256Hex(deps.tokenPepper, tok),
      handle,
      role,
      "ios",
      "iPhone",
      NOW,
      NOW,
    );
    return { tok, id };
  };
  return { deps, s, calls, enroll };
}

describe("relay review proxy", () => {
  it("lists open unreviewed feedback items without leaking raw email", async () => {
    const { deps, enroll } = setup();
    const { tok } = await enroll("sunita", "reviewer");
    const res = await R.handleReviewQueue(req("GET", "/v1/review/queue", tok), deps);
    const data = (await res.json()) as {
      items: Array<{ issue_number: number; feedback: Record<string, unknown> }>;
    };
    expect([res.status, data.items.map((x) => x.issue_number)]).toEqual([200, [42]]);
    expect(data.items[0]!.feedback.has_email).toBe(true);
    expect("email" in data.items[0]!.feedback).toBe(false);
  });

  it("signs MoolAcceptAttestedV1 matching Node crypto and posts comment before label", async () => {
    const { deps, calls, enroll } = setup();
    const { tok, id } = await enroll("sunita", "reviewer");
    const res = await R.handleReviewAccept(
      req("POST", "/v1/review/accept", tok, { issue_number: 42, accept: ACCEPT_V1 }),
      deps,
    );
    expect([res.status, calls.map((c) => c.op)]).toEqual([
      200,
      ["getIssue", "createComment", "addLabels"],
    ]);
    const { attestation_hmac, ...unsigned } = JSON.parse(calls[1]!.args[1] as string) as Record<
      string,
      unknown
    >;
    expect([unsigned.reviewer_handle, unsigned.reviewer_device_id, unsigned.issue_number]).toEqual([
      "sunita",
      id,
      42,
    ]);
    expect(R.canonicalJson(unsigned)).toBe(schemaCanonicalJson(unsigned));
    const expected = createHmac("sha256", ATTEST)
      .update(`mool-accept-attested-v1:${schemaCanonicalJson(unsigned)}`)
      .digest("hex");
    expect(attestation_hmac).toBe(expected);
  });

  it("does not add accepted label when comment fails", async () => {
    const { deps, calls, enroll } = setup({ failComment: true });
    const { tok } = await enroll("sunita", "reviewer");
    const res = await R.handleReviewAccept(
      req("POST", "/v1/review/accept", tok, { issue_number: 42, accept: ACCEPT_V1 }),
      deps,
    );
    expect([res.status, calls.map((c) => c.op)]).toEqual([502, ["getIssue", "createComment"]]);
  });

  it("rejects issue with audit comment, closes it, and deletes D1 email", async () => {
    const { deps, s, calls, enroll } = setup();
    await storeContactEmail(deps.db, "feedback:01JTEST", "reader@example.com", NOW);
    const { tok } = await enroll("sunita", "reviewer");
    const res = await R.handleReviewReject(
      req("POST", "/v1/review/reject", tok, { issue_number: 42, feedback_id: "feedback:01JTEST" }),
      deps,
    );
    expect([res.status, calls.map((c) => c.op)]).toEqual([
      200,
      ["getIssue", "createComment", "addLabels", "closeIssue"],
    ]);
    expect(JSON.parse(calls[1]!.args[1] as string).schema).toBe("mool-reject-v1");
    expect(
      s.prepare("SELECT email FROM contact_emails WHERE feedback_id=?").get("feedback:01JTEST"),
    ).toBeUndefined();
  });

  it("returns contact email only to active reviewer and enforces revoked/expert_editor checks", async () => {
    const { deps, s, enroll } = setup();
    await storeContactEmail(deps.db, "feedback:01JTEST", "reader@example.com", NOW);
    const [rev, ed] = [await enroll("sunita", "reviewer"), await enroll("ed", "reviewer")];
    const ok = await R.handleFeedbackContactGet(
      req("GET", "/v1/feedback/feedback%3A01JTEST/contact", rev.tok),
      "feedback%3A01JTEST",
      deps,
    );
    expect([ok.status, await ok.json()]).toEqual([200, { email: "reader@example.com" }]);
    expect(
      (
        await R.handleFeedbackContactGet(
          req("GET", "/v1/feedback/01JTEST/contact", ed.tok),
          "01JTEST",
          deps,
        )
      ).status,
    ).toBe(403);
    s.prepare("UPDATE reviewer_devices SET revoked_at=? WHERE id=?").run(NOW, rev.id);
    expect((await R.handleReviewQueue(req("GET", "/v1/review/queue", rev.tok), deps)).status).toBe(
      401,
    );
  });

  it("enforces per-device 60/min rate limit and rejects closed issues", async () => {
    const { deps, enroll } = setup({ issue: { state: "closed" } });
    const { tok } = await enroll("sunita", "reviewer");
    expect(
      (
        await R.handleReviewAccept(
          req("POST", "/v1/review/accept", tok, { issue_number: 42, accept: ACCEPT_V1 }),
          deps,
        )
      ).status,
    ).toBe(409);
    for (let i = 1; i < 60; i++)
      expect((await R.handleReviewQueue(req("GET", "/v1/review/queue", tok), deps)).status).toBe(
        200,
      );
    const limited = await R.handleReviewQueue(req("GET", "/v1/review/queue", tok), deps);
    expect([limited.status, Boolean(limited.headers.get("Retry-After"))]).toEqual([429, true]);
  });
  it("refuses accept/reject when feedback_id does not belong to the issue, keeping the other email", async () => {
    const { deps, s, calls, enroll } = setup();
    await storeContactEmail(deps.db, "feedback:OTHER", "other@example.com", NOW);
    const { tok } = await enroll("sunita", "reviewer");
    const rej = await R.handleReviewReject(
      req("POST", "/v1/review/reject", tok, { issue_number: 42, feedback_id: "feedback:OTHER" }),
      deps,
    );
    const acc = await R.handleReviewAccept(
      req("POST", "/v1/review/accept", tok, {
        issue_number: 42,
        accept: { ...ACCEPT_V1, feedback_id: "feedback:OTHER" },
      }),
      deps,
    );
    expect([rej.status, acc.status, calls.map((c) => c.op)]).toEqual([
      409,
      409,
      ["getIssue", "getIssue"],
    ]);
    expect(
      s.prepare("SELECT email FROM contact_emails WHERE feedback_id=?").get("feedback:OTHER"),
    ).toEqual({ email: "other@example.com" });
  });

  it("refuses to review open issues without the feedback label", async () => {
    const { deps, calls, enroll } = setup({ issue: { labels: [{ name: "bug" }] } });
    const { tok } = await enroll("sunita", "reviewer");
    const res = await R.handleReviewAccept(
      req("POST", "/v1/review/accept", tok, { issue_number: 42, accept: ACCEPT_V1 }),
      deps,
    );
    expect([res.status, calls.map((c) => c.op)]).toEqual([409, ["getIssue"]]);
  });

  it("finishes a half-done reject on retry: closes issue and deletes the email", async () => {
    const { deps, s, calls, enroll } = setup({
      issue: { labels: [{ name: "feedback" }, { name: "rejected" }] },
    });
    await storeContactEmail(deps.db, "feedback:01JTEST", "reader@example.com", NOW);
    const { tok } = await enroll("sunita", "reviewer");
    const res = await R.handleReviewReject(
      req("POST", "/v1/review/reject", tok, { issue_number: 42, feedback_id: "feedback:01JTEST" }),
      deps,
    );
    expect([res.status, calls.map((c) => c.op)]).toEqual([200, ["getIssue", "closeIssue"]]);
    expect(
      s.prepare("SELECT email FROM contact_emails WHERE feedback_id=?").get("feedback:01JTEST"),
    ).toBeUndefined();
  });

  it("deletes the contact email even when GitHub fails during reject", async () => {
    const { deps, s, enroll } = setup({ failComment: true });
    await storeContactEmail(deps.db, "feedback:01JTEST", "reader@example.com", NOW);
    const { tok } = await enroll("sunita", "reviewer");
    const res = await R.handleReviewReject(
      req("POST", "/v1/review/reject", tok, { issue_number: 42, feedback_id: "feedback:01JTEST" }),
      deps,
    );
    expect(res.status).toBe(502);
    expect(
      s.prepare("SELECT email FROM contact_emails WHERE feedback_id=?").get("feedback:01JTEST"),
    ).toBeUndefined();
  });

  it("keeps decomposed-Unicode payload keys in the signed canonical form", async () => {
    const { deps, calls, enroll } = setup();
    const { tok } = await enroll("sunita", "reviewer");
    const decomposed = "e\u0301";
    const accept = { ...ACCEPT_V1, patched_payload: { [decomposed]: "x" } };
    const res = await R.handleReviewAccept(
      req("POST", "/v1/review/accept", tok, { issue_number: 42, accept }),
      deps,
    );
    expect(res.status).toBe(200);
    const { attestation_hmac, ...unsigned } = JSON.parse(calls[1]!.args[1] as string) as Record<
      string,
      unknown
    >;
    expect(schemaCanonicalJson(unsigned)).toContain(`"\u00e9":"x"`);
    const expected = createHmac("sha256", ATTEST)
      .update(`mool-accept-attested-v1:${schemaCanonicalJson(unsigned)}`)
      .digest("hex");
    expect(attestation_hmac).toBe(expected);
  });

  it("posts markdown-inert comments that parse back to the same JSON", async () => {
    const { deps, calls, enroll } = setup();
    const { tok } = await enroll("sunita", "reviewer");
    const accept = { ...ACCEPT_V1, patched_payload: { note: "@octocat see #12 <b>x</b>" } };
    await R.handleReviewAccept(
      req("POST", "/v1/review/accept", tok, { issue_number: 42, accept }),
      deps,
    );
    const body = calls[1]!.args[1] as string;
    expect(/[@#<>]/.test(body)).toBe(false);
    expect((JSON.parse(body) as { accept: typeof accept }).accept.patched_payload.note).toBe(
      "@octocat see #12 <b>x</b>",
    );
  });
});
