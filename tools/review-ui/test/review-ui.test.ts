import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computePayloadSha256, type Draft } from "@mool/schema";
import { verifyReviewGate } from "../../verify-review-gate/src/index.js";
import { draftFixture, expertsFixture } from "../../verify-review-gate/test/fixtures.js";
import { createReviewServer, loadQueue, REVIEW_CSS, REVIEW_JS } from "../src/index.js";

const temps: string[] = [];
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));

function setupRepo(drafts: Draft[]) {
  const dir = mkdtempSync(join(tmpdir(), "mool-rv-"));
  temps.push(dir);
  mkdirSync(join(dir, "data", "drafts"), { recursive: true });
  mkdirSync(join(dir, "data", "entries"), { recursive: true });
  writeFileSync(join(dir, "data", "experts.json"), JSON.stringify(expertsFixture));
  for (const d of drafts)
    writeFileSync(join(dir, "data", "drafts", `${d.headword_norm}.json`), JSON.stringify(d));
  return dir;
}

function makeDraft(word: string, tier: 1 | 2, rank: number | null, gloss?: string): Draft {
  const d = structuredClone(draftFixture);
  Object.assign(d, {
    entry_id: `ENTRY_${word.toUpperCase()}`,
    headword: word,
    headword_norm: word.toLowerCase(),
    tier,
    freq_rank: rank,
  });
  d.draft_revision.revision_id = `REV_${word.toUpperCase()}`;
  d.draft_revision.payload.headword = word;
  if (gloss) d.draft_revision.payload.senses[0]!.english_gloss = gloss;
  d.draft_revision.content_sha256 = computePayloadSha256(d.draft_revision.payload);
  return d;
}

async function withServer(
  rootDir: string,
  fn: (post: (b: unknown) => Promise<number>, url: string) => Promise<void>,
) {
  const srv = createReviewServer(rootDir, () => "2026-12-09T01:00:00.000Z");
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const addr = srv.address();
  const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  const post = (b: unknown) =>
    fetch(`${url}/api/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(b),
    }).then((r) => r.status);
  try {
    await fn(post, url);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
}

describe("tools/review-ui", () => {
  it("orders queue Tier 1 -> Tier 2 by freq_rank then headword", () => {
    const dir = setupRepo([
      makeDraft("zebra", 2, 10),
      makeDraft("hospital", 1, 50),
      makeDraft("water", 1, 12),
    ]);
    expect(loadQueue(dir).items.map((i) => i.draft.headword)).toEqual([
      "water",
      "hospital",
      "zebra",
    ]);
  });

  it("enforces non-copying box, approves/edits (PR 7 gate), and supports 2nd-opinion/reject", async () => {
    const d1 = makeDraft("hospital", 1, 50),
      d2 = makeDraft("water", 1, 12),
      d3 = makeDraft("apple", 2, 5),
      d4 = makeDraft("book", 2, 8);
    const dir = setupRepo([d1, d2, d3, d4]);
    await withServer(dir, async (post) => {
      expect(
        await post({
          filename: "hospital.json",
          action: "approve",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: false,
        }),
      ).toBe(400);
      expect(
        await post({
          filename: "hospital.json",
          action: "approve",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: true,
        }),
      ).toBe(200);
      const editedPayload = structuredClone(d2.draft_revision.payload);
      editedPayload.senses[0]!.english_gloss = "clear drinking liquid";
      expect(
        await post({
          filename: "water.json",
          action: "edit",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: true,
          editedPayload,
          changeSummary: "Clarified gloss",
        }),
      ).toBe(200);
      expect(
        await post({
          filename: "apple.json",
          action: "second_opinion",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: false,
          notes: "Check gender",
        }),
      ).toBe(200);
      expect(
        await post({
          filename: "book.json",
          action: "reject",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: false,
          notes: "Off-topic",
        }),
      ).toBe(200);
    });
    expect(existsSync(join(dir, "data", "drafts", "hospital.json"))).toBe(false);
    expect(
      (readJson(join(dir, "data", "drafts", "apple.json")) as Draft).draft_meta
        .needs_second_opinion,
    ).toBe(true);
    expect(existsSync(join(dir, "data", "rejected", "book.json"))).toBe(true);
    const gate = verifyReviewGate({
      baseEntries: {},
      headEntries: {
        "data/entries/hospital.json": readJson(join(dir, "data", "entries", "hospital.json")),
        "data/entries/water.json": readJson(join(dir, "data", "entries", "water.json")),
      },
      baseDrafts: { "data/drafts/hospital.json": d1, "data/drafts/water.json": d2 },
      headDrafts: {},
      experts: expertsFixture,
      changedFiles: ["data/entries/hospital.json", "data/entries/water.json"],
    });
    expect(gate.ok).toBe(true);
  });

  it("renders <script> and HTML markup inert (XSS protection) and isolates CSS", async () => {
    expect(REVIEW_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(REVIEW_CSS).not.toMatch(/^\s*(\*|button|input|select|h1|p)\s*\{/m);
    const xss = `<script>alert(1)</script><img src=x onerror=alert(2)>`;
    const d = makeDraft("hospital", 1, 50, xss);
    d.draft_revision.change_summary = xss;
    d.draft_meta.reviewer_flag = xss;
    const dir = setupRepo([d]);
    await withServer(dir, async (_post, url) => {
      const htmlRes = await fetch(`${url}/`);
      expect(htmlRes.headers.get("content-security-policy")).toBe("default-src 'self'");
      expect(await htmlRes.text()).not.toContain("<script>alert(1)</script>");
      const qJson = (await (await fetch(`${url}/api/queue`)).json()) as {
        items: Array<{ draft: Draft }>;
      };
      expect(qJson.items[0]?.draft.draft_revision.payload.senses[0]?.english_gloss).toBe(xss);
    });
  });
});
