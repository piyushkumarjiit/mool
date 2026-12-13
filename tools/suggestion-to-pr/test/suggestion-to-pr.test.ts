import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findActiveExpert, processSuggestionEvent } from "../src/parser.js";

const CLI_PATH = resolve(import.meta.dirname, "../bin/suggestion-to-pr.mjs");
const VALID_BODY = `### Headword\n\nwater\n\n### Part of speech\n\nnoun\n\n### English gloss\n\nclear liquid essential for life\n\n### Formal Hindi (Devanagari)\n\nपानी\n\n### Formal Hindi (transliteration)\n\npaani\n\n### Gender\n\nm\n\n### Also heard (optional)\n\nजल | jal | everyday | formal synonym\n\n### Example sentence (Hindi Devanagari)\n\nकृपया एक गिलास पानी दीजिए।\n\n### Example sentence (transliteration)\n\nkripaya ek gilaas paani dijiye.\n\n### Example sentence (English)\n\nPlease give me a glass of water.\n\n### Usage note (optional)\n\nCommon everyday noun.\n\n### Change summary\n\nAdd initial entry for water (original work)\n\n### Contributor Terms v1\n\n- [x] CC BY-SA 4.0\n- [x] Own work\n- [x] Not copied`;
const mkExpert = (handle: string, github_username: string, status: "active" | "suspended") => ({
  handle,
  display_name: handle,
  github_username,
  role: "expert_editor",
  is_hindi_expert: true,
  bio: "Editor",
  status,
  anonymize_attribution: false,
  contributor_terms_version: "v1",
  contributor_terms_accepted_at: "2026-12-01T00:00:00Z",
  created_at: "2026-12-01T00:00:00Z",
});
const tempDirs: string[] = [];
function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "mool-suggest-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "data/entries"), { recursive: true });
  writeFileSync(
    join(dir, "data/experts.json"),
    JSON.stringify({
      schema_version: 1,
      experts: [
        mkExpert("asha", "asha-hindi", "active"),
        mkExpert("susp", "suspended-gh", "suspended"),
      ],
    }),
  );
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("suggestion-to-pr parser", () => {
  it("parses a valid suggestion from an active invited expert", () => {
    const rootDir = makeTempRoot();
    const res = processSuggestionEvent({
      event: { issue: { number: 42, user: { login: "ASHA-HINDI" }, body: VALID_BODY } },
      rootDir,
      nowIso: "2026-12-09T00:00:00Z",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.entryPath).toBe("data/entries/water.json");
    const rev = res.value.entry["published_revision"] as Record<string, unknown>;
    expect(rev["author_handle"]).toBe("asha");
    expect(rev["review_status"]).toBe("submitted");
  });

  it("rejects malformed forms (missing field, unchecked terms, bad also_heard)", () => {
    const rootDir = makeTempRoot();
    for (const badBody of [
      VALID_BODY.replace("clear liquid essential for life", "_No response_"),
      VALID_BODY.replace("- [x] Not copied", "- [ ] Not copied"),
      VALID_BODY.replace("जल | jal | everyday | formal synonym", "only-one-part"),
    ]) {
      expect(
        processSuggestionEvent({
          event: { issue: { number: 1, user: { login: "asha-hindi" }, body: badBody } },
          rootDir,
        }).ok,
      ).toBe(false);
    }
  });

  it("rejects non-expert and suspended authors", () => {
    const rootDir = makeTempRoot();
    expect(
      processSuggestionEvent({
        event: { issue: { number: 4, user: { login: "random-user" }, body: VALID_BODY } },
        rootDir,
      }).ok,
    ).toBe(false);
    expect(
      processSuggestionEvent({
        event: { issue: { number: 5, user: { login: "suspended-gh" }, body: VALID_BODY } },
        rootDir,
      }).ok,
    ).toBe(false);
  });

  it("treats shell and path injection payloads as inert data and rejects HTML", () => {
    const rootDir = makeTempRoot();
    const marker = join(rootDir, "pwned");
    const shellBody = VALID_BODY.replace("water\n", "../../evil\n").replace(
      "Common everyday noun.",
      `$(touch ${marker}) \`touch ${marker}\`; rm -rf /`,
    );
    const eventPath = join(rootDir, "event.json");
    writeFileSync(
      eventPath,
      JSON.stringify({ issue: { number: 9, user: { login: "asha-hindi" }, body: shellBody } }),
    );
    const out = execFileSync(
      "node",
      [CLI_PATH, "--root", rootDir, "--event", eventPath, "--dry-run"],
      { encoding: "utf8" },
    );
    expect(out).toContain("data/entries/evil.json");
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(rootDir, "data/entries/evil.json"))).toBe(false);
    expect(
      processSuggestionEvent({
        event: {
          issue: {
            number: 10,
            user: { login: "asha-hindi" },
            body: VALID_BODY.replace("Common everyday noun.", "<script>alert(1)</script>"),
          },
        },
        rootDir,
      }).ok,
    ).toBe(false);
  });

  it("rejects mismatched event sender and invalid change_summary (HTML, URL, >500 chars)", () => {
    const rootDir = makeTempRoot();
    expect(
      processSuggestionEvent({
        event: {
          issue: { number: 11, user: { login: "asha-hindi" }, body: VALID_BODY },
          sender: { login: "ASHA-HINDI" },
        },
        rootDir,
      }).ok,
    ).toBe(true);
    expect(
      processSuggestionEvent({
        event: {
          issue: { number: 11, user: { login: "asha-hindi" }, body: VALID_BODY },
          sender: { login: "other-editor" },
        },
        rootDir,
      }).ok,
    ).toBe(false);
    for (const badSummary of [
      "Updated <script>alert(1)</script>",
      "See https://example.com for details",
      "a".repeat(501),
    ]) {
      expect(
        processSuggestionEvent({
          event: {
            issue: {
              number: 12,
              user: { login: "asha-hindi" },
              body: VALID_BODY.replace("Add initial entry for water (original work)", badSummary),
            },
          },
          rootDir,
        }).ok,
      ).toBe(false);
    }
  });
  it("skips reviewers without a GitHub username when matching an author login", () => {
    const reviewer = {
      ...mkExpert("sunita", "x", "active"),
      role: "reviewer",
      github_username: null,
    };
    const reg = {
      schema_version: 1,
      experts: [reviewer, mkExpert("asha", "asha-hindi", "active")],
    };
    const miss = findActiveExpert(reg, "sunita");
    expect(miss).toEqual({ ok: false, error: "Author 'sunita' is not an invited expert" });
    const hit = findActiveExpert(reg, "Asha-Hindi");
    expect(hit.ok && hit.value.handle).toBe("asha");
  });
});
