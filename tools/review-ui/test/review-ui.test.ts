import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { computePayloadSha256, type Draft } from "@mool/schema";
import { verifyReviewGate } from "../../verify-review-gate/src/index.js";
import { draftFixture, expertsFixture } from "../../verify-review-gate/test/fixtures.js";
import { createReviewServer, loadQueue, REVIEW_JS } from "../src/index.js";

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

  it("validates action, types, notes length, and refuses overwriting existing entries (409)", async () => {
    const d1 = makeDraft("hospital", 1, 50);
    const d2 = makeDraft("water", 1, 12);
    const dir = setupRepo([d1, d2]);
    const existingEntry = { existing: true };
    writeFileSync(join(dir, "data", "entries", "water.json"), JSON.stringify(existingEntry));

    await withServer(dir, async (post) => {
      expect(
        await post({
          filename: "hospital.json",
          action: "second-opinion",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: true,
        }),
      ).toBe(400);
      expect(
        await post({
          filename: "hospital.json",
          action: "approve",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: "false",
        }),
      ).toBe(400);
      expect(
        await post({
          filename: "hospital.json",
          action: "second_opinion",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: false,
          notes: "x".repeat(501),
        }),
      ).toBe(400);
      expect(
        await post({
          filename: "hospital.json",
          action: "reject",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: false,
          notes: "x".repeat(501),
        }),
      ).toBe(400);
      expect(
        await post({
          filename: "water.json",
          action: "approve",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: true,
        }),
      ).toBe(409);
    });
    expect(existsSync(join(dir, "data", "drafts", "hospital.json"))).toBe(true);
    expect(readJson(join(dir, "data", "entries", "water.json"))).toEqual(existingEntry);
  });

  it("enforces Content-Type/Origin on POST /api/review and handles malformed experts.json", async () => {
    const dir = setupRepo([makeDraft("hospital", 1, 50)]);
    writeFileSync(join(dir, "data", "experts.json"), "{not valid json");
    await withServer(dir, async (_post, url) => {
      const qRes = await fetch(`${url}/api/queue`);
      expect(qRes.status).toBe(200);
      const qJson = (await qRes.json()) as { reviewers: unknown[] };
      expect(qJson.reviewers).toEqual([]);

      const ctRes = await fetch(`${url}/api/review`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({
          filename: "hospital.json",
          action: "approve",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: true,
        }),
      });
      expect(ctRes.status).toBe(415);

      const originRes = await fetch(`${url}/api/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({
          filename: "hospital.json",
          action: "approve",
          reviewerHandle: "rev_user",
          nonCopyingConfirmed: true,
        }),
      });
      expect(originRes.status).toBe(403);
    });
  });

  type StubEl = {
    tagName: string;
    id: string;
    className: string;
    textContent: string;
    children: StubEl[];
    dataset: Record<string, string>;
    value: string;
    checked: boolean;
    disabled: boolean;
    type: string;
    lang: string;
    placeholder: string;
    onclick: (() => void) | null;
    onchange: (() => void) | null;
    oninput: (() => void) | null;
    click: () => void;
    appendChild: (c: StubEl) => StubEl;
    append: (...cs: StubEl[]) => void;
    replaceChildren: (...cs: StubEl[]) => void;
  };

  async function mountReviewUi(url: string) {
    const createdTags: string[] = [];
    const byId = new Map<string, StubEl>();
    const listeners = new Map<string, (e: unknown) => void>();
    let renderResolve: (() => void) | null = null;
    const nextRender = () =>
      new Promise<void>((r) => {
        renderResolve = r;
      });

    const makeEl = (tag: string, id = ""): StubEl => {
      const el: StubEl = {
        tagName: tag.toUpperCase(),
        id: "",
        className: "",
        textContent: "",
        children: [],
        dataset: {},
        value: "",
        checked: false,
        disabled: false,
        type: "",
        lang: "",
        placeholder: "",
        onclick: null,
        onchange: null,
        oninput: null,
        click() {
          if (!this.disabled && this.onclick) this.onclick();
        },
        appendChild(c) {
          this.children.push(c);
          if (this.id === "rv-reviewer" && !this.value && c.value) this.value = c.value;
          return c;
        },
        append(...cs) {
          this.children.push(...cs);
        },
        replaceChildren(...cs) {
          this.children = cs;
          if (this.id === "rv-reviewer") this.value = "";
          if (this.id === "rv-main" && renderResolve) {
            const r = renderResolve;
            renderResolve = null;
            r();
          }
        },
      };
      Object.defineProperty(el, "id", {
        get: () => id,
        set: (v: string) => {
          id = v;
          if (v) byId.set(v, el);
        },
      });
      for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "setHTML"]) {
        Object.defineProperty(el, sink, {
          get: () => {
            throw new Error(`Forbidden HTML sink accessed: ${sink}`);
          },
          set: () => {
            throw new Error(`Forbidden HTML sink written: ${sink}`);
          },
        });
      }
      if (id) byId.set(id, el);
      return el;
    };

    for (const id of ["rv-root", "rv-counter", "rv-reviewer", "rv-theme", "rv-main", "rv-queue"]) {
      makeEl("div", id);
    }

    const documentStub = {
      getElementById: (id: string) => byId.get(id) ?? null,
      createElement: (tag: string) => {
        createdTags.push(tag.toUpperCase());
        return makeEl(tag);
      },
      createTextNode: (text: string) => {
        const n = makeEl("#text");
        n.textContent = text;
        return n;
      },
      addEventListener: (ev: string, fn: (e: unknown) => void) => listeners.set(ev, fn),
      write: () => {
        throw new Error("Forbidden document.write");
      },
    };

    const rendered = nextRender();
    vm.runInNewContext(REVIEW_JS, {
      document: documentStub,
      structuredClone,
      fetch: (path: string, init?: RequestInit) => fetch(`${url}${path}`, init),
    });
    await rendered;

    const collectText = (n: StubEl): string[] => [
      ...(n.textContent ? [n.textContent] : []),
      ...n.children.flatMap(collectText),
    ];
    const findAll = (n: StubEl, pred: (x: StubEl) => boolean): StubEl[] => [
      ...(pred(n) ? [n] : []),
      ...n.children.flatMap((c) => findAll(c, pred)),
    ];

    return { createdTags, byId, listeners, nextRender, collectText, findAll };
  }

  it("executes REVIEW_JS to render <script> inert in text nodes without HTML sinks", async () => {
    const xss = `<script>alert(1)</script><img src=x onerror=alert(2)>`;
    const d1 = makeDraft("hospital", 1, 5, xss);
    d1.draft_revision.change_summary = xss;
    d1.draft_meta.reviewer_flag = xss;
    const d2 = makeDraft("water", 1, 12, "liquid");
    const dir = setupRepo([d1, d2]);

    await withServer(dir, async (_post, url) => {
      const htmlRes = await fetch(`${url}/`);
      expect(htmlRes.headers.get("content-security-policy")).toBe("default-src 'self'");

      const { createdTags, byId, listeners, nextRender, collectText, findAll } =
        await mountReviewUi(url);

      const texts = collectText(byId.get("rv-main")!);
      expect(texts).toContain(xss);
      expect(createdTags).not.toContain("SCRIPT");
      expect(createdTags).not.toContain("IMG");

      const main = byId.get("rv-main")!;
      const cb = findAll(main, (x) => x.tagName === "INPUT" && x.type === "checkbox")[0]!;
      cb.checked = true;
      cb.onchange?.();
      expect(byId.get("rv-approve")!.disabled).toBe(false);

      const reRendered = nextRender();
      listeners.get("keydown")?.({ key: "j", target: null });
      await reRendered;
      const cbNext = findAll(main, (x) => x.tagName === "INPUT" && x.type === "checkbox")[0]!;
      expect(cbNext.checked).toBe(false);
      expect(byId.get("rv-approve")!.disabled).toBe(true);

      const editRendered = nextRender();
      listeners.get("keydown")?.({ key: "e", target: null });
      await editRendered;
      const inputs = findAll(main, (x) => x.tagName === "INPUT" && x.type !== "checkbox");
      inputs[0]!.value = "clear liquid";
      inputs[0]!.oninput?.();
      const cbEdit = findAll(main, (x) => x.tagName === "INPUT" && x.type === "checkbox")[0]!;
      cbEdit.checked = true;
      cbEdit.onchange?.();
      const submitRendered = nextRender();
      listeners.get("keydown")?.({ key: "a", target: null });
      await submitRendered;

      expect(existsSync(join(dir, "data", "entries", "water.json"))).toBe(true);
      expect(existsSync(join(dir, "data", "drafts", "water.json"))).toBe(false);
      const savedWater = readJson(join(dir, "data", "entries", "water.json")) as {
        published_revision: {
          self_approval_basis: string | null;
          payload: { senses: Array<{ english_gloss: string }> };
        };
      };
      expect(savedWater.published_revision.payload.senses[0]?.english_gloss).toBe("clear liquid");
      expect(savedWater.published_revision.self_approval_basis).toBe("ai_seed_edit");
    });
  });

  it("renders and edits multi-sense drafts with also_heard, alt_formal_hindi, and example transliteration", async () => {
    const d = makeDraft("bank", 1, 10, "financial institution");
    const s0 = d.draft_revision.payload.senses[0]!;
    s0.alt_formal_hindi = [
      { devanagari: "अधिकोष", transliteration_simple: "adhikosh", gender: "m" },
    ];
    s0.also_heard = [{ devanagari: "बैंक", roman: "baink", kind: "english_loan", note: "everyday" }];
    const s1 = structuredClone(s0);
    s1.sense_id = "SENSE_BANK_2";
    s1.sense_order = 2;
    s1.english_gloss = "river edge";
    s1.alt_formal_hindi = [];
    s1.also_heard = [];
    s1.example.hindi_transliteration_simple = "nadi ka kinara";
    d.draft_revision.payload.senses.push(s1);
    d.draft_revision.content_sha256 = computePayloadSha256(d.draft_revision.payload);
    const dir = setupRepo([d]);

    await withServer(dir, async (_post, url) => {
      const { byId, listeners, nextRender, collectText, findAll } = await mountReviewUi(url);
      const main = byId.get("rv-main")!;
      const texts = collectText(main);
      expect(texts).toContain("river edge");
      expect(texts.some((t) => t.includes("adhikosh"))).toBe(true);
      expect(texts.some((t) => t.includes("baink"))).toBe(true);
      expect(texts).toContain("nadi ka kinara");

      const editRendered = nextRender();
      listeners.get("keydown")?.({ key: "e", target: null });
      await editRendered;

      const inputs = findAll(main, (x) => x.tagName === "INPUT" && x.type !== "checkbox");
      const s2GlossInput = inputs.find((i) => i.value === "river edge")!;
      s2GlossInput.value = "riverbank";
      s2GlossInput.oninput?.();
      const s2TrInput = inputs.find((i) => i.value === "nadi ka kinara")!;
      s2TrInput.value = "nadi ka tat";
      s2TrInput.oninput?.();

      const cb = findAll(main, (x) => x.tagName === "INPUT" && x.type === "checkbox")[0]!;
      cb.checked = true;
      cb.onchange?.();
      const submitRendered = nextRender();
      listeners.get("keydown")?.({ key: "a", target: null });
      await submitRendered;

      const saved = readJson(join(dir, "data", "entries", "bank.json")) as {
        published_revision: {
          payload: {
            senses: Array<{
              english_gloss: string;
              example: { hindi_transliteration_simple: string };
            }>;
          };
        };
      };
      expect(saved.published_revision.payload.senses[1]?.english_gloss).toBe("riverbank");
      expect(saved.published_revision.payload.senses[1]?.example.hindi_transliteration_simple).toBe(
        "nadi ka tat",
      );
    });
  });
});
