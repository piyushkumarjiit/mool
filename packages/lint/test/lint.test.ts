import { describe, expect, it } from "vitest";
import { lintDraft, lintEntry, lintPayload, type LintRuleId } from "../src/index.js";
import { makeDraft, makeEntry, makePayload, RULE_FIXTURES } from "./fixtures.js";

describe("@mool/lint F12 rules", () => {
  const hardRules: LintRuleId[] = [
    "schema-nfc",
    "allowed-chars",
    "noun-gender",
    "also-heard",
    "example-loanword-ban",
    "provenance-hygiene",
  ];

  for (const rule of hardRules) {
    it(`${rule}: passes valid fixture and hard-fails invalid fixture`, () => {
      const pair = RULE_FIXTURES[rule];
      const passRes = lintPayload(pair.pass);
      expect(passRes.ok).toBe(true);
      expect(passRes.errors).toEqual([]);
      expect(passRes.warnings).toEqual([]);

      const failRes = lintPayload(pair.fail);
      expect(failRes.ok).toBe(false);
      expect(failRes.errors.some((e) => e.rule === rule)).toBe(true);
    });
  }

  it("stem-check: passes when stem present and soft-warns without failing when missing", () => {
    const pair = RULE_FIXTURES["stem-check"];
    const passRes = lintPayload(pair.pass);
    expect(passRes.ok).toBe(true);
    expect(passRes.errors).toEqual([]);
    expect(passRes.warnings).toEqual([]);

    const warnRes = lintPayload(pair.fail);
    expect(warnRes.ok).toBe(true);
    expect(warnRes.errors).toEqual([]);
    expect(warnRes.warnings.some((w) => w.rule === "stem-check")).toBe(true);
  });

  it("lintEntry and lintDraft enforce schema, provenance licence_spdx, and payload rules", () => {
    const validPayload = makePayload();
    expect(lintEntry(makeEntry(validPayload)).ok).toBe(true);
    expect(lintDraft(makeDraft(validPayload)).ok).toBe(true);

    const badEntry = lintEntry(makeEntry(validPayload, "MIT"));
    expect(badEntry.ok).toBe(false);
    expect(badEntry.errors.some((e) => e.rule === "provenance-hygiene")).toBe(true);

    const badDraft = lintDraft(makeDraft(validPayload, "MIT"));
    expect(badDraft.ok).toBe(false);
    expect(badDraft.errors.some((e) => e.rule === "provenance-hygiene")).toBe(true);

    expect(lintPayload({ schema_version: 2 }).errors[0]?.rule).toBe("schema-nfc");
  });

  it("example-loanword-ban: catches single-word loanwords adjacent to punctuation without spaces", () => {
    const baseSense = {
      formal_hindi: { devanagari: "प्याला", transliteration_simple: "pyala", gender: "m" as const },
      also_heard: [{ devanagari: "कप", roman: "cup", kind: "english_loan" as const, note: "" }],
    };

    for (const hindi of [
      "प्याला(कप) मेज पर है।",
      "प्याला,कप मेज पर हैं।",
      "प्याला -कप- मेज पर है।",
      "चाय-कप मेज पर है।",
    ]) {
      const res = lintPayload(
        makePayload(undefined, {
          ...baseSense,
          example: {
            hindi_devanagari: hindi,
            hindi_transliteration_simple: "pyala cup mej par hai.",
            english: "The cup is on the table.",
          },
        }),
      );
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.rule === "example-loanword-ban")).toBe(true);
    }

    const okRes = lintPayload(
      makePayload(undefined, {
        ...baseSense,
        example: {
          hindi_devanagari: "प्याला और कपड़ा मेज पर हैं।",
          hindi_transliteration_simple: "pyala aur kapda mej par hain.",
          english: "The cup and cloth are on the table.",
        },
      }),
    );
    expect(okRes.errors.some((e) => e.rule === "example-loanword-ban")).toBe(false);

    const hyphenLoanRes = lintPayload(
      makePayload(undefined, {
        formal_hindi: { devanagari: "कुल्फी", transliteration_simple: "kulfi", gender: "f" as const },
        also_heard: [
          { devanagari: "आइस-क्रीम", roman: "ice-cream", kind: "english_loan" as const, note: "" },
        ],
        example: {
          hindi_devanagari: "कुल्फी और आइस-क्रीम ठंडी हैं।",
          hindi_transliteration_simple: "kulfi aur ice-cream thandi hain.",
          english: "Kulfi and ice-cream are cold.",
        },
      }),
    );
    expect(hyphenLoanRes.ok).toBe(false);
    expect(hyphenLoanRes.errors.some((e) => e.rule === "example-loanword-ban")).toBe(true);
  });

  it("provenance-hygiene: rejects HTML tags and URLs in revision metadata and payload headword", () => {
    const validPayload = makePayload();
    const entryWithHtmlSummary = makeEntry(validPayload);
    entryWithHtmlSummary.published_revision.change_summary = "Updated <script>alert(1)</script>";
    const htmlSummaryRes = lintEntry(entryWithHtmlSummary);
    expect(htmlSummaryRes.ok).toBe(false);
    expect(
      htmlSummaryRes.errors.some(
        (e) => e.rule === "provenance-hygiene" && e.path === "published_revision.change_summary",
      ),
    ).toBe(true);

    const draftWithUrlNotes = makeDraft(validPayload);
    draftWithUrlNotes.draft_revision.review_notes = "Check https://evil.example/ref";
    const urlNotesRes = lintDraft(draftWithUrlNotes);
    expect(urlNotesRes.ok).toBe(false);
    expect(
      urlNotesRes.errors.some(
        (e) => e.rule === "provenance-hygiene" && e.path === "draft_revision.review_notes",
      ),
    ).toBe(true);

    const htmlHeadwordRes = lintPayload(makePayload({ headword: "<b>water</b>" }));
    expect(htmlHeadwordRes.ok).toBe(false);
    expect(
      htmlHeadwordRes.errors.some(
        (e) => e.rule === "provenance-hygiene" && e.path === "payload.headword",
      ),
    ).toBe(true);
  });

  it("noun-gender & also-heard: enforces alt_formal_hindi null gender on non-nouns and catches NFD/padded duplicates", () => {
    const badAltGender = lintPayload(
      makePayload(
        { headword: "walk" },
        {
          pos: "verb",
          english_gloss: "to walk",
          formal_hindi: { devanagari: "चलना", transliteration_simple: "chalna", gender: null },
          alt_formal_hindi: [
            { devanagari: "टहलना", transliteration_simple: "tahalna", gender: "m" },
          ],
          example: {
            hindi_devanagari: "सुबह चलना अच्छा है।",
            hindi_transliteration_simple: "subah chalna achha hai.",
            english: "Walking in the morning is good.",
          },
        },
      ),
    );
    expect(badAltGender.ok).toBe(false);
    expect(
      badAltGender.errors.some(
        (e) =>
          e.rule === "noun-gender" && e.path === "payload.senses[0].alt_formal_hindi[0].gender",
      ),
    ).toBe(true);

    const nfdDuplicate = lintPayload(
      makePayload(
        { headword: "new" },
        {
          pos: "adjective",
          english_gloss: "new",
          formal_hindi: { devanagari: "\u0929या", transliteration_simple: "naya", gender: null },
          also_heard: [
            { devanagari: " \u0928\u093cया ", roman: "naya", kind: "everyday", note: "" },
          ],
          example: {
            hindi_devanagari: "यह \u0929या घर है।",
            hindi_transliteration_simple: "yah naya ghar hai.",
            english: "This is a new house.",
          },
        },
      ),
    );
    expect(nfdDuplicate.ok).toBe(false);
    expect(nfdDuplicate.errors.some((e) => e.rule === "schema-nfc")).toBe(true);
    expect(nfdDuplicate.errors.some((e) => e.rule === "also-heard")).toBe(true);
  });
});
