import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lintDraft, lintEntry } from "@mool/lint";
import { POS_VALUES, validateDraft, validateEntry } from "@mool/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/cli.js";
import {
  createProviderFromEnv,
  FakeDraftProvider,
  formatOfficialCandidatesBlock,
  HttpChatDraftProvider,
  loadOfficialHints,
  normalizeChatCompletionsUrl,
  parseSeedContent,
  runDraftPipeline,
  stripJsonFences,
  type OfficialHintRecord,
} from "../src/index.js";

const WORDS_25 =
  "water,book,house,school,friend,family,market,doctor,teacher,train,road,garden,river,mountain,village,city,food,milk,bread,chair,table,window,door,letter,music".split(
    ",",
  );

const tempDirs: string[] = [];
const makeTempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "mool-draft-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("@mool/draft", () => {
  it("runs 25 words with fake provider, passes lint, and is idempotent", async () => {
    const outDir = makeTempDir();
    const seeds = WORDS_25.map((headword, i) => ({ headword, tier: 1 as const, freq_rank: i + 1 }));
    const provider = new FakeDraftProvider();
    const now = () => "2026-12-08T00:00:00Z";

    expect(await runDraftPipeline(seeds, provider, { outDir, now })).toMatchObject({
      total: 25,
      created: 25,
      skipped: 0,
      failed: 0,
    });

    const files = readdirSync(outDir).sort();
    expect(files).toHaveLength(25);
    const before = new Map<string, string>();
    for (const file of files) {
      const raw = readFileSync(join(outDir, file), "utf8");
      before.set(file, raw);
      const parsed: unknown = JSON.parse(raw);
      expect(validateDraft(parsed).ok).toBe(true);
      expect(lintDraft(parsed)).toMatchObject({ ok: true, errors: [] });
    }

    expect(await runDraftPipeline(seeds, provider, { outDir, now })).toMatchObject({
      total: 25,
      created: 0,
      skipped: 25,
      failed: 0,
    });
    for (const file of files) {
      expect(readFileSync(join(outDir, file), "utf8")).toBe(before.get(file));
    }
  });

  it("supports --dry-run without writing files", async () => {
    const outDir = join(makeTempDir(), "nested-drafts");
    const seeds = WORDS_25.slice(0, 5).map((headword) => ({ headword, tier: 1 as const }));
    const res = await runDraftPipeline(seeds, new FakeDraftProvider(), { outDir, dryRun: true });
    expect(res).toMatchObject({ dryRun: 5, created: 0, failed: 0 });
    expect(() => readdirSync(outDir)).toThrow();
  });

  it("retries on lint failure up to maxRetries and succeeds when fixed", async () => {
    const seenErrors: string[][] = [];
    const flaky = new FakeDraftProvider((req, base) => {
      seenErrors.push(req.lintErrors);
      if (req.attempt !== 1) return base;
      const s0 = base.payload.senses[0]!;
      return {
        ...base,
        payload: {
          ...base.payload,
          senses: [
            {
              ...s0,
              formal_hindi: { devanagari: "ग्रंथ", transliteration_simple: "granth", gender: "m" },
              also_heard: [
                { devanagari: "शब्द", roman: "shabd", kind: "english_loan", note: "loan" },
              ],
            },
          ],
        },
      };
    });

    const res = await runDraftPipeline([{ headword: "apple", tier: 1 }], flaky, {
      outDir: makeTempDir(),
      maxRetries: 2,
    });
    expect(res).toMatchObject({ created: 1, failed: 0 });
    expect(res.results[0]?.attempts).toBe(2);
    expect(seenErrors[0]).toEqual([]);
    expect(seenErrors[1]?.some((e) => e.includes("example-loanword-ban"))).toBe(true);
  });

  it("fails cleanly without writing when lint errors persist past maxRetries", async () => {
    const outDir = makeTempDir();
    const bad = new FakeDraftProvider((_req, base) => ({
      ...base,
      payload: {
        ...base.payload,
        senses: [{ ...base.payload.senses[0]!, usage_note: "Contains <script>alert(1)</script>" }],
      },
    }));
    const res = await runDraftPipeline([{ headword: "broken", tier: 1 }], bad, {
      outDir,
      maxRetries: 2,
    });
    expect(res).toMatchObject({ created: 0, failed: 1 });
    expect(res.results[0]?.attempts).toBe(3);
    expect(readdirSync(outDir)).toHaveLength(0);
  });

  it("configures provider-agnostic HTTP client from env and uses injected fetch", async () => {
    expect(() => createProviderFromEnv({ MOOL_DRAFT_PROVIDER: "http" })).toThrow(/required/);
    expect(createProviderFromEnv({})).toBeInstanceOf(FakeDraftProvider);

    const sample = await new FakeDraftProvider().generate({
      headword: "river",
      attempt: 1,
      lintErrors: [],
    });
    let calledUrl = "";
    let userPrompt = "";
    const http = new HttpChatDraftProvider({
      apiUrl: "https://example.invalid/v1/chat/completions",
      model: "test-model",
      apiKey: "test-placeholder-token",
      fetchFn: async (input, init) => {
        calledUrl = String(input);
        const reqBody = JSON.parse(String(init?.body)) as {
          messages: Array<{ role: string; content: string }>;
        };
        userPrompt = reqBody.messages.find((m) => m.role === "user")?.content ?? "";
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    payload: sample.payload,
                    draftConfidence: sample.draftConfidence,
                    reviewerFlag: sample.reviewerFlag,
                  }),
                },
              },
            ],
          }),
          {
            status: 200,
          },
        );
      },
    });
    const res = await runDraftPipeline([{ headword: "river", tier: 1 }], http, {
      outDir: makeTempDir(),
    });
    expect(calledUrl).toBe("https://example.invalid/v1/chat/completions");
    expect(userPrompt).toContain('"payload"');
    expect(userPrompt).toContain('"draftConfidence"');
    expect(userPrompt).toContain('"reviewerFlag"');
    expect(res).toMatchObject({ created: 1, failed: 0 });
  });

  it("retries transient provider errors and isolates persistent word failures", async () => {
    const outDir = makeTempDir();
    let callsForFlaky = 0;
    const provider = new FakeDraftProvider((req, base) => {
      if (req.headword === "broken") throw new Error("Provider HTTP 500");
      if (req.headword === "flaky") {
        callsForFlaky++;
        if (callsForFlaky === 1) throw new Error("Unexpected end of JSON input");
      }
      return base;
    });

    const res = await runDraftPipeline(
      [{ headword: "broken" }, { headword: "flaky" }, { headword: "water" }],
      provider,
      { outDir, maxRetries: 1 },
    );
    expect(res).toMatchObject({ total: 3, created: 2, failed: 1 });
    expect(res.results[0]).toMatchObject({
      headword: "broken",
      status: "failed",
      attempts: 2,
      errors: ["Provider HTTP 500"],
    });
    expect(res.results[1]).toMatchObject({ headword: "flaky", status: "created", attempts: 2 });
    expect(res.results[2]).toMatchObject({ headword: "water", status: "created", attempts: 1 });
  });

  it("parses JSONL and plain-text seed inputs and rejects invalid records", () => {
    expect(parseSeedContent('# c\n\nwater\n{"headword":"book","tier":2,"freq_rank":42}')).toEqual([
      { headword: "water", tier: 1, freq_rank: null },
      { headword: "book", tier: 2, freq_rank: 42 },
    ]);
    expect(() => parseSeedContent('{"headword":123}')).toThrow(/headword/i);
    expect(() => parseSeedContent('{"headword":"book","tier":3}')).toThrow(/tier/i);
    expect(() => parseSeedContent('{"headword":"book","freq_rank":0}')).toThrow(/freq_rank/i);
  });

  it("validates CLI flags and --max-retries", async () => {
    await expect(runCli(["--dryrun", "--words", "water"])).rejects.toThrow(/Unknown argument/);
    await expect(runCli(["--words", "water", "--input"])).rejects.toThrow(/Missing value/);
    await expect(runCli(["--words", "water", "--max-retries", "abc"])).rejects.toThrow(
      /Invalid --max-retries/,
    );
    await expect(runCli(["--words", "water", "--max-retries", "-1"])).rejects.toThrow(
      /Invalid --max-retries/,
    );
  });

  it("writes canonical ai_draft entries in entry mode and skips existing files", async () => {
    const outDir = makeTempDir();
    const provider = new FakeDraftProvider();
    const hints = new Map([
      [
        "hospital",
        {
          headword: "hospital",
          source_ref: "https://en.wiktionary.org/wiki/hospital",
          dump_date: "2026-10-30",
        },
      ],
    ]);
    const res = await runDraftPipeline(
      [{ headword: "hospital", tier: 1, freq_rank: 10 }],
      provider,
      { outDir, mode: "entry", hints, now: () => "2026-12-13T00:00:00Z" },
    );
    expect(res).toMatchObject({ total: 1, created: 1, skipped: 0, failed: 0 });
    const entry = JSON.parse(readFileSync(join(outDir, "hospital.json"), "utf8")) as Record<
      string,
      unknown
    >;
    expect(entry["draft_meta"]).toBeUndefined();
    expect(entry["draft_revision"]).toBeUndefined();
    expect(validateEntry(entry).ok).toBe(true);
    expect(lintEntry(entry).ok).toBe(true);
    const pub = entry["published_revision"] as {
      review_status: string;
      provenance: Array<{ source_type: string }>;
    };
    expect(pub.review_status).toBe("ai_draft");
    expect(pub.provenance.map((p) => p.source_type)).toEqual(["ai_seed", "wiktionary_kaikki"]);
    const res2 = await runDraftPipeline([{ headword: "hospital", tier: 1 }], provider, {
      outDir,
      mode: "entry",
    });
    expect(res2).toMatchObject({ total: 1, created: 0, skipped: 1, failed: 0 });
  });

  it("supports LiteLLM env fallback, loopback key, URL norm, fences, 400 fallback, and 429 backoff", async () => {
    expect(normalizeChatCompletionsUrl("http://127.0.0.1:4000")).toBe(
      "http://127.0.0.1:4000/v1/chat/completions",
    );
    expect(normalizeChatCompletionsUrl("http://127.0.0.1:4000/v1/")).toBe(
      "http://127.0.0.1:4000/v1/chat/completions",
    );
    expect(
      createProviderFromEnv({
        MOOL_DRAFT_PROVIDER: "http",
        LITELLM_BASE_URL: "http://127.0.0.1:4000",
        MOOL_DRAFT_MODEL: "gemini-4-hydrogen",
      }),
    ).toBeInstanceOf(HttpChatDraftProvider);
    expect(() =>
      createProviderFromEnv({
        MOOL_DRAFT_PROVIDER: "http",
        LITELLM_BASE_URL: "https://remote.example.com",
        MOOL_DRAFT_MODEL: "gemini-4-hydrogen",
      }),
    ).toThrow(/required/);
    expect(stripJsonFences('```json\n{"a":1}\n```')).toBe('{"a":1}');

    const sample = await new FakeDraftProvider().generate({
      headword: "hospital",
      attempt: 1,
      lintErrors: [],
    });
    const officialHint: OfficialHintRecord = {
      headword: "hospital",
      headword_norm: "hospital",
      candidates: [
        { devanagari: "चिकित्सालय", sources: ["cstt", "iitb_hindi_wordnet"] },
        { devanagari: "रुग्णालय", sources: ["cstt"] },
        { devanagari: "अस्पताल", sources: ["iitb_hindi_wordnet"] },
      ],
    };
    const block = formatOfficialCandidatesBlock(officialHint);
    expect(block).toContain("Both CSTT & IITB Hindi WordNet: चिकित्सालय");
    expect(block).toContain("CSTT only: रुग्णालय");
    expect(block).toContain("IITB Hindi WordNet only: अस्पताल");
    let call = 0;
    const sleeps: number[] = [];
    const sawFormat: boolean[] = [];
    let sentPrompt = "";
    const http = new HttpChatDraftProvider({
      apiUrl: "http://127.0.0.1:4000/v1/chat/completions",
      model: "gemini-4-hydrogen",
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      fetchFn: async (_url, init) => {
        call++;
        const reqBody = JSON.parse(String(init?.body)) as {
          response_format?: unknown;
          messages: Array<{ role: string; content: string }>;
        };
        sawFormat.push(Boolean(reqBody.response_format));
        sentPrompt = reqBody.messages.find((m) => m.role === "user")?.content ?? "";
        if (call === 1)
          return new Response("rate limited", { status: 429, headers: { "retry-after": "0" } });
        if (call === 2) return new Response("response_format unsupported", { status: 400 });
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: `\`\`\`json\n${JSON.stringify({ payload: sample.payload, draftConfidence: "high", reviewerFlag: null })}\n\`\`\``,
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
    });
    const out = await http.generate({
      headword: "hospital",
      attempt: 1,
      lintErrors: [],
      officialHint,
    });
    expect(call).toBe(3);
    expect(sleeps).toEqual([0]);
    expect(sawFormat).toEqual([true, true, false]);
    expect(sentPrompt).toContain("OFFICIAL REFERENCE CANDIDATES:");
    expect(out.authorModel).toBe("gemini-4-hydrogen@draft-v3");
  });

  it("attests official candidates with nukta matching, guided retry, and unattested triage", async () => {
    const outDir = makeTempDir();
    const hintsPath = join(outDir, "official.jsonl");
    const row = (headword: string, devanagari: string, sources: string[]) =>
      JSON.stringify({ headword, headword_norm: headword, candidates: [{ devanagari, sources }] });
    writeFileSync(
      hintsPath,
      [
        row("office", "दफ़्तर", ["cstt", "iitb_hindi_wordnet"]),
        row("hospital", "चिकित्सालय", ["cstt"]),
        row("stubborn", "हठी", ["iitb_hindi_wordnet"]),
      ].join("\n"),
    );
    const officialHints = loadOfficialHints(hintsPath);
    const notesSeen = new Map<string, string>();
    const words: Record<string, string> = { office: "दफ्तर", stubborn: "अड़ियल", wifi: "बेतार" };
    const provider = new FakeDraftProvider((req, base) => {
      if (req.attestationNote) notesSeen.set(req.headword, req.attestationNote);
      const s0 = base.payload.senses[0]!;
      const word =
        req.headword === "hospital"
          ? req.attestationNote
            ? "चिकित्सालय"
            : "हॉस्पिटल"
          : (words[req.headword] ?? "शब्द");
      return {
        ...base,
        payload: {
          ...base.payload,
          senses: [{ ...s0, formal_hindi: { ...s0.formal_hindi, devanagari: word } }],
        },
      };
    });
    const res = await runDraftPipeline(
      [
        { headword: "office", tier: 1 },
        { headword: "hospital", tier: 1 },
        { headword: "stubborn", tier: 2 },
        { headword: "wifi", tier: 1 },
      ],
      provider,
      {
        outDir: join(outDir, "entries"),
        mode: "entry",
        officialHints,
        now: () => "2026-12-13T00:00:00Z",
      },
    );
    expect(res.attestation).toEqual({
      both: 1,
      csttOnly: 1,
      hwnOnly: 0,
      unattestedWithCandidates: 1,
      unattestedNoCandidates: 1,
    });
    expect(notesSeen.get("hospital")).toContain("Attestation check: sense s1");
    expect(notesSeen.get("office")).toBeUndefined();
    const officeProv = res.results[0]!.entry!.published_revision.provenance;
    expect(officeProv.map((p) => p.source_type)).toEqual(["ai_seed", "cstt", "iitb_hindi_wordnet"]);
    expect(officeProv[1]).toMatchObject({
      source_ref: "cstt:shabd:office#s1",
      licence_spdx: "LicenseRef-CSTT-Permission",
    });
    expect(res.results[1]!.entry!.published_revision.provenance.map((p) => p.source_type)).toEqual([
      "ai_seed",
      "cstt",
    ]);
    expect(res.results[2]!.entry!.published_revision.provenance.map((p) => p.source_type)).toEqual([
      "ai_seed",
    ]);
    expect(res.unattested).toMatchObject([
      { headword: "stubborn", reason: "not_in_candidates", available_hwn: ["हठी"] },
      {
        headword: "wifi",
        reason: "no_candidates_in_sources",
        available_cstt: [],
        available_hwn: [],
      },
    ]);
    const draftRes = await runDraftPipeline([{ headword: "stubborn", tier: 1 }], provider, {
      outDir: join(outDir, "drafts"),
      mode: "draft",
      officialHints,
      attestationRetry: false,
    });
    expect(draftRes.results[0]!.attempts).toBe(1);
    expect(draftRes.results[0]!.draft!.draft_meta.reviewer_flag).toBe("unattested_formal_hindi");
    expect(draftRes.results[0]!.draft!.draft_meta.lint_warnings.join(" ")).toContain("unattested");
  });

  it("treats alt-only matches as unattested and labels partially attested entries", async () => {
    const outDir = makeTempDir();
    const hintsPath = join(outDir, "official.jsonl");
    const row = (headword: string, devanagari: string) =>
      JSON.stringify({
        headword,
        headword_norm: headword,
        candidates: [{ devanagari, sources: ["cstt"] }],
      });
    writeFileSync(hintsPath, [row("computer", "संगणक"), row("office", "कार्यालय")].join("\n"));
    const provider = new FakeDraftProvider((req, base) => {
      const s0 = base.payload.senses[0]!;
      const senses =
        req.headword === "computer"
          ? [
              {
                ...s0,
                formal_hindi: { ...s0.formal_hindi, devanagari: "कंप्यूटर" },
                alt_formal_hindi: [{ ...s0.formal_hindi, devanagari: "संगणक" }],
              },
            ]
          : [
              { ...s0, formal_hindi: { ...s0.formal_hindi, devanagari: "कार्यालय" } },
              {
                ...s0,
                sense_id: "s2",
                formal_hindi: { ...s0.formal_hindi, devanagari: "दफ़्तर" },
              },
            ];
      return { ...base, payload: { ...base.payload, senses } };
    });
    const res = await runDraftPipeline(
      [
        { headword: "computer", tier: 1 },
        { headword: "office", tier: 1 },
      ],
      provider,
      {
        outDir: join(outDir, "entries"),
        mode: "entry",
        officialHints: loadOfficialHints(hintsPath),
        attestationRetry: false,
      },
    );
    expect(res.attestation).toEqual({
      both: 0,
      csttOnly: 0,
      hwnOnly: 0,
      unattestedWithCandidates: 2,
      unattestedNoCandidates: 0,
    });
    const computer = res.results[0]!.entry!.published_revision;
    expect(computer.provenance.map((p) => p.source_type)).toEqual(["ai_seed"]);
    expect(computer.change_summary).toContain("formal term unattested");
    const office = res.results[1]!.entry!.published_revision;
    expect(office.provenance[1]).toEqual({
      source_type: "cstt",
      source_ref: "cstt:shabd:office#s1",
      licence_spdx: "LicenseRef-CSTT-Permission",
    });
    expect(office.change_summary).toContain("partially attested");
    expect(office.change_summary).not.toContain("attested via CSTT");
    expect(res.unattested!.map((u) => [u.headword, u.sense_id])).toEqual([
      ["computer", "s1"],
      ["office", "s2"],
    ]);
  });

  it("keeps the model's reviewer flag when draft mode adds the unattested flag", async () => {
    const outDir = makeTempDir();
    const hintsPath = join(outDir, "official.jsonl");
    writeFileSync(
      hintsPath,
      JSON.stringify({
        headword: "stubborn",
        headword_norm: "stubborn",
        candidates: [{ devanagari: "हठी", sources: ["iitb_hindi_wordnet"] }],
      }),
    );
    const provider = new FakeDraftProvider((_req, base) => {
      const s0 = base.payload.senses[0]!;
      return {
        ...base,
        reviewerFlag: "possible_offensive_sense",
        payload: {
          ...base.payload,
          senses: [{ ...s0, formal_hindi: { ...s0.formal_hindi, devanagari: "अड़ियल" } }],
        },
      };
    });
    const res = await runDraftPipeline([{ headword: "stubborn", tier: 1 }], provider, {
      outDir: join(outDir, "drafts"),
      mode: "draft",
      officialHints: loadOfficialHints(hintsPath),
      attestationRetry: false,
    });
    expect(res.results[0]!.draft!.draft_meta.reviewer_flag).toBe(
      "possible_offensive_sense; unattested_formal_hindi",
    );
  });

  it("supports CLI --offset, --limit, --failed-out, --unattested-out, and --concurrency", async () => {
    const dir = makeTempDir();
    const seedPath = join(dir, "seeds.jsonl");
    writeFileSync(seedPath, "water\nbook\nhouse\n");
    const hintsPath = join(dir, "official.jsonl");
    writeFileSync(hintsPath, "");
    const failedPath = join(dir, "failed.jsonl");
    const unattestedPath = join(dir, "unattested.jsonl");
    const s = await runCli([
      "--input",
      seedPath,
      "--offset",
      "1",
      "--limit",
      "2",
      "--concurrency",
      "2",
      "--mode",
      "entry",
      "--official-hints",
      hintsPath,
      "--failed-out",
      failedPath,
      "--unattested-out",
      unattestedPath,
      "--out-dir",
      join(dir, "out"),
    ]);
    expect(s).toMatchObject({ total: 2, created: 2, failed: 0 });
    expect(readdirSync(join(dir, "out")).sort()).toEqual(["book.json", "house.json"]);
    expect(readFileSync(failedPath, "utf8")).toBe("");
    expect(readFileSync(unattestedPath, "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("skips seed rows listed in the editorial stoplist after --offset/--limit slicing", async () => {
    const dir = makeTempDir();
    const seedPath = join(dir, "seeds.jsonl");
    writeFileSync(
      seedPath,
      [
        '{"headword":"water","tier":1,"freq_rank":1}',
        '{"headword":"Bitch","tier":2,"freq_rank":1738}',
        '{"headword":"book","tier":2,"freq_rank":1739}',
        '{"headword":"lmao","tier":2,"freq_rank":4382}',
        '{"headword":"house","tier":2,"freq_rank":4383}',
      ].join("\n"),
    );
    const errLines: string[] = [];
    const errSpy = vi
      .spyOn(console, "error")
      .mockImplementation((line: string) => errLines.push(line));
    const s = await runCli([
      "--input",
      seedPath,
      "--offset",
      "1",
      "--mode",
      "entry",
      "--out-dir",
      join(dir, "out"),
    ]);
    errSpy.mockRestore();
    expect(s).toMatchObject({ total: 2, created: 2, failed: 0 });
    expect(errLines).toEqual(["skipped (editorial stoplist): Bitch, lmao"]);
    expect(readdirSync(join(dir, "out")).sort()).toEqual(["book.json", "house.json"]);

    const customStop = join(dir, "stop.txt");
    writeFileSync(customStop, "# custom\nhouse\n");
    const s2 = await runCli([
      "--input",
      seedPath,
      "--stoplist",
      customStop,
      "--dry-run",
      "--out-dir",
      join(dir, "out2"),
    ]);
    expect(s2.results.map((r) => r.headword)).toEqual(["water", "Bitch", "book", "lmao"]);
  });

  it("writes exactly the failed seeds to --failed-out", async () => {
    const dir = makeTempDir();
    const seedPath = join(dir, "seeds.jsonl");
    writeFileSync(seedPath, 'water\n{"headword":"broken","tier":2,"freq_rank":7}\nhouse\n');
    const failedPath = join(dir, "failed.jsonl");
    const ok = new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] }));
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      const prompt = String(init?.body);
      if (prompt.includes('headword \\"broken\\"')) return ok.clone();
      const sample = await new FakeDraftProvider().generate({
        headword: /headword \\"(\w+)\\"/.exec(prompt)![1]!,
        attempt: 1,
        lintErrors: [],
      });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(sample) } }] }),
      );
    });
    vi.stubEnv("MOOL_DRAFT_PROVIDER", "http");
    vi.stubEnv("MOOL_DRAFT_API_URL", "http://127.0.0.1:9/v1/chat/completions");
    vi.stubEnv("MOOL_DRAFT_MODEL", "m");
    try {
      const s = await runCli([
        "--input",
        seedPath,
        "--max-retries",
        "0",
        "--failed-out",
        failedPath,
        "--out-dir",
        join(dir, "out"),
      ]);
      expect(s).toMatchObject({ total: 3, created: 2, failed: 1 });
    } finally {
      vi.unstubAllEnvs();
      process.exitCode = 0;
    }
    expect(readFileSync(failedPath, "utf8")).toBe('{"headword":"broken","tier":2,"freq_rank":7}\n');
    expect(readdirSync(join(dir, "out")).sort()).toEqual(["house.json", "water.json"]);
  });

  it("defaults --mode entry to data/entries and reports flagged words on stderr", async () => {
    const dir = makeTempDir();
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const errLines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => errLines.push(line));
    mkdirSync(join(dir, "data", "drafts"), { recursive: true });
    writeFileSync(join(dir, "data", "drafts", "book.json"), "{}");
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      const headword = /headword \\"(\w+)\\"/.exec(String(init?.body))![1]!;
      const sample = await new FakeDraftProvider().generate({
        headword,
        attempt: 1,
        lintErrors: [],
      });
      const flagged = headword === "book";
      const content = JSON.stringify({
        payload: sample.payload,
        draftConfidence: flagged ? "low" : "high",
        reviewerFlag: flagged ? "ambiguous sense" : null,
      });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    vi.stubEnv("MOOL_DRAFT_PROVIDER", "http");
    vi.stubEnv("MOOL_DRAFT_API_URL", "http://127.0.0.1:9/v1/chat/completions");
    vi.stubEnv("MOOL_DRAFT_MODEL", "m");
    try {
      const s = await runCli(["--mode", "entry", "--words", "water,book"]);
      expect(s).toMatchObject({ total: 2, created: 2, skipped: 0, flagged: 1 });
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
    expect(readdirSync(join(dir, "data", "entries")).sort()).toEqual(["book.json", "water.json"]);
    expect(readdirSync(join(dir, "data", "drafts"))).toEqual(["book.json"]);
    expect(errLines).toEqual([
      `flagged ${JSON.stringify({ headword: "book", flag: "ambiguous sense", confidence: "low", warnings: [] })}`,
    ]);
  });

  it("drafts each headword_norm once under concurrency", async () => {
    const outDir = makeTempDir();
    const calls: string[] = [];
    const fake = new FakeDraftProvider();
    const provider = {
      name: "slow",
      generate: async (req: Parameters<FakeDraftProvider["generate"]>[0]) => {
        calls.push(req.headword);
        await new Promise((r) => setTimeout(r, 5));
        return fake.generate(req);
      },
    };
    const res = await runDraftPipeline(
      [{ headword: "water" }, { headword: "Water" }, { headword: "water" }],
      provider,
      { outDir, concurrency: 5 },
    );
    expect(res).toMatchObject({ total: 3, created: 1, skipped: 2, failed: 0 });
    expect(calls).toEqual(["water"]);
    expect(readdirSync(outDir)).toEqual(["water.json"]);
  });

  it("pairs the API key with the URL source and keeps explicit URLs verbatim", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const sample = await new FakeDraftProvider().generate({
      headword: "river",
      attempt: 1,
      lintErrors: [],
    });
    vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
      seen.push({
        url: String(url),
        auth: new Headers(init?.headers).get("authorization"),
      });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(sample) } }] }),
      );
    });
    const gateway = { LITELLM_BASE_URL: "https://gw.example", LITELLM_API_KEY: "gw-key" };
    const azure =
      "https://x.openai.azure.com/openai/deployments/d/chat/completions?api-version=2024-10-21";

    expect(() =>
      createProviderFromEnv({
        ...gateway,
        MOOL_DRAFT_PROVIDER: "http",
        MOOL_DRAFT_API_URL: "https://other.example/v1/chat/completions",
        MOOL_DRAFT_MODEL: "m",
      }),
    ).toThrow(/MOOL_DRAFT_API_KEY is required/);
    expect(() =>
      createProviderFromEnv({
        LITELLM_BASE_URL: "https://gw.example",
        MOOL_DRAFT_API_KEY: "own-key",
        MOOL_DRAFT_PROVIDER: "http",
        MOOL_DRAFT_MODEL: "m",
      }),
    ).toThrow(/LITELLM_API_KEY is required/);

    const req = { headword: "river", attempt: 1, lintErrors: [] };
    await createProviderFromEnv({
      ...gateway,
      MOOL_DRAFT_PROVIDER: "http",
      MOOL_DRAFT_API_URL: azure,
      MOOL_DRAFT_API_KEY: "own-key",
      MOOL_DRAFT_MODEL: "m",
    }).generate(req);
    await createProviderFromEnv({
      ...gateway,
      MOOL_DRAFT_PROVIDER: "http",
      MOOL_DRAFT_MODEL: "m",
    }).generate(req);
    expect(seen).toEqual([
      { url: azure, auth: "Bearer own-key" },
      { url: "https://gw.example/v1/chat/completions", auth: "Bearer gw-key" },
    ]);
  });

  it("caps HWN-only candidates at 12 in formatOfficialCandidatesBlock", () => {
    const hwnCands = Array.from({ length: 15 }, (_, i) => ({
      devanagari: `शब्द${i + 1}`,
      sources: ["iitb_hindi_wordnet" as const],
    }));
    const block = formatOfficialCandidatesBlock({
      headword: "word",
      headword_norm: "word",
      candidates: [
        { devanagari: "दोनों", sources: ["cstt", "iitb_hindi_wordnet"] },
        { devanagari: "केवल", sources: ["cstt"] },
        ...hwnCands,
      ],
    });
    expect(block).toContain("शब्द12");
    expect(block).not.toContain("शब्द13");
    expect(block).toContain("दोनों");
    expect(block).toContain("केवल");
  });

  it("forwards MOOL_DRAFT_REASONING_EFFORT and validates allowed values", async () => {
    expect(() =>
      createProviderFromEnv({
        MOOL_DRAFT_PROVIDER: "http",
        MOOL_DRAFT_API_URL: "http://127.0.0.1:9/v1/chat/completions",
        MOOL_DRAFT_MODEL: "m",
        MOOL_DRAFT_REASONING_EFFORT: "extreme",
      }),
    ).toThrow(/Invalid MOOL_DRAFT_REASONING_EFFORT/);

    let capturedBody: Record<string, unknown> | undefined;
    const sample = await new FakeDraftProvider().generate({
      headword: "water",
      attempt: 1,
      lintErrors: [],
    });
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(sample) } }] }),
      );
    });
    const provider = createProviderFromEnv({
      MOOL_DRAFT_PROVIDER: "http",
      MOOL_DRAFT_API_URL: "http://127.0.0.1:9/v1/chat/completions",
      MOOL_DRAFT_MODEL: "m",
      MOOL_DRAFT_REASONING_EFFORT: "none",
    });
    await provider.generate({ headword: "water", attempt: 1, lintErrors: [] });
    expect(capturedBody?.["reasoning_effort"]).toBe("none");
  });

  it("aborts immediately on quota HTTP 429 without burning backoff retries", async () => {
    let calls = 0;
    let slept = 0;
    const http = new HttpChatDraftProvider({
      apiUrl: "http://127.0.0.1:9/v1/chat/completions",
      model: "m",
      maxHttpRetries: 4,
      fetchFn: async () => {
        calls++;
        return new Response(JSON.stringify({ error: "quota exceeded for this billing period" }), {
          status: 429,
        });
      },
      sleepFn: async () => {
        slept++;
      },
    });
    await expect(http.generate({ headword: "water", attempt: 1, lintErrors: [] })).rejects.toThrow(
      /quota/i,
    );
    expect(calls).toBe(1);
    expect(slept).toBe(0);
  });

  it("retries a transient 'Rate limit exceeded' 429 instead of treating it as quota", async () => {
    let calls = 0;
    const sample = await new FakeDraftProvider().generate({
      headword: "water",
      attempt: 1,
      lintErrors: [],
    });
    const content = JSON.stringify({ payload: sample.payload, draftConfidence: "high" });
    const http = new HttpChatDraftProvider({
      apiUrl: "http://127.0.0.1:9/v1/chat/completions",
      model: "m",
      maxHttpRetries: 4,
      fetchFn: async () => {
        calls++;
        if (calls === 1) {
          return new Response(
            JSON.stringify({ error: { message: "Rate limit exceeded, retry after 2s" } }),
            { status: 429, headers: { "retry-after": "0" } },
          );
        }
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
      },
      sleepFn: async () => {},
    });
    const res = await http.generate({ headword: "water", attempt: 1, lintErrors: [] });
    expect(res.payload.headword).toBe("water");
    expect(calls).toBe(2);
  });

  it("writes --usage-out JSONL and logs retry reasons when --verbose is set", async () => {
    const dir = makeTempDir();
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const errLines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => errLines.push(line));
    let call = 0;
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      call++;
      const headword = /headword \\"(\w+)\\"/.exec(String(init?.body))![1]!;
      const sample = await new FakeDraftProvider().generate({
        headword,
        attempt: call,
        lintErrors: [],
      });
      if (call === 1) {
        sample.payload.senses[0]!.formal_hindi.transliteration_simple = "śabd";
      }
      const content = JSON.stringify({
        payload: sample.payload,
        draftConfidence: "high",
        reviewerFlag: null,
      });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }),
      );
    });
    vi.stubEnv("MOOL_DRAFT_PROVIDER", "http");
    vi.stubEnv("MOOL_DRAFT_API_URL", "http://127.0.0.1:9/v1/chat/completions");
    vi.stubEnv("MOOL_DRAFT_MODEL", "m");
    const usagePath = join(dir, "usage.jsonl");
    try {
      const s = await runCli(["--words", "water", "--verbose", "--usage-out", usagePath]);
      expect(s).toMatchObject({ total: 1, created: 1, failed: 0 });
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
    const usageLines = readFileSync(usagePath, "utf8")
      .trim()
      .split("\n")
      .map(
        (l) => JSON.parse(l) as { headword: string; attempt: number; ms: number; usage: unknown },
      );
    expect(usageLines).toHaveLength(2);
    expect(usageLines[0]).toMatchObject({
      headword: "water",
      attempt: 1,
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    });
    expect(typeof usageLines[0]?.ms).toBe("number");
    expect(errLines.some((l) => l.includes("retry water") && l.includes("allowed-chars"))).toBe(
      true,
    );
  });

  it("stops claiming seeds on quota exhaustion and still writes --failed-out and --usage-out", async () => {
    const dir = makeTempDir();
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.spyOn(console, "error").mockImplementation(() => {});
    let call = 0;
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      call++;
      if (call > 2) {
        return new Response(JSON.stringify({ error: "quota exceeded" }), { status: 429 });
      }
      const headword = /headword \\"(\w+)\\"/.exec(String(init?.body))![1]!;
      const sample = await new FakeDraftProvider().generate({
        headword,
        attempt: 1,
        lintErrors: [],
      });
      const content = JSON.stringify({
        payload: sample.payload,
        draftConfidence: "high",
        reviewerFlag: null,
      });
      return new Response(
        JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 10 } }),
      );
    });
    vi.stubEnv("MOOL_DRAFT_PROVIDER", "http");
    vi.stubEnv("MOOL_DRAFT_API_URL", "http://127.0.0.1:9/v1/chat/completions");
    vi.stubEnv("MOOL_DRAFT_MODEL", "m");
    const failedPath = join(dir, "failed.jsonl");
    const usagePath = join(dir, "usage.jsonl");
    const prevExit = process.exitCode;
    try {
      const s = await runCli([
        "--words",
        "water,book,house,school,friend",
        "--concurrency",
        "1",
        "--failed-out",
        failedPath,
        "--usage-out",
        usagePath,
      ]);
      expect(s).toMatchObject({ total: 5, created: 2, failed: 3 });
      expect(s.aborted).toMatch(/quota/i);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = prevExit;
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
    expect(call).toBe(3);
    const failed = readFileSync(failedPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => (JSON.parse(l) as { headword: string }).headword);
    expect(failed).toEqual(["house", "school", "friend"]);
    expect(readFileSync(usagePath, "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("records usage for provider responses that fail to parse", async () => {
    let call = 0;
    const http = new HttpChatDraftProvider({
      apiUrl: "http://127.0.0.1:9/v1/chat/completions",
      model: "m",
      fetchFn: async () => {
        call++;
        if (call === 1) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "{not json" } }],
              usage: { total_tokens: 7 },
            }),
          );
        }
        const sample = await new FakeDraftProvider().generate({
          headword: "water",
          attempt: 2,
          lintErrors: [],
        });
        const content = JSON.stringify({ payload: sample.payload, draftConfidence: "high" });
        return new Response(
          JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 9 } }),
        );
      },
    });
    const s = await runDraftPipeline([{ headword: "water", tier: 1, freq_rank: null }], http, {
      outDir: makeTempDir(),
      dryRun: true,
    });
    expect(s.dryRun).toBe(1);
    expect(s.usage?.map((u) => [u.attempt, u.usage])).toEqual([
      [1, { total_tokens: 7 }],
      [2, { total_tokens: 9 }],
    ]);
  });

  it("includes all POS_VALUES and numeral/determiner/modal guidance in the system prompt", async () => {
    let systemPrompt = "";
    const http = new HttpChatDraftProvider({
      apiUrl: "http://127.0.0.1:9/v1/chat/completions",
      model: "m",
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          messages: Array<{ role: string; content: string }>;
        };
        systemPrompt = body.messages.find((m) => m.role === "system")?.content ?? "";
        const sample = await new FakeDraftProvider().generate({
          headword: "water",
          attempt: 1,
          lintErrors: [],
        });
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    payload: sample.payload,
                    draftConfidence: "high",
                    reviewerFlag: null,
                  }),
                },
              },
            ],
          }),
        );
      },
    });
    await http.generate({ headword: "water", attempt: 1, lintErrors: [] });
    for (const pos of POS_VALUES) {
      expect(systemPrompt).toContain(pos);
    }
    expect(systemPrompt.toLowerCase()).toContain("numeral");
    expect(systemPrompt.toLowerCase()).toContain("determiner");
    expect(systemPrompt.toLowerCase()).toContain("modal");
  });
});
