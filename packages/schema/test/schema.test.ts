import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  normalizeNfcString,
  validateCreditsRegistry,
  validateExpertsRegistry,
} from "../src/index.js";

const repoRoot = resolve(import.meta.dirname, "../../..");

describe("@mool/schema smoke", () => {
  it("normalizes NFC, canonicalizes JSON, and validates repo registries", () => {
    expect(normalizeNfcString("\u0928\u093c")).toBe("\u0929");
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(
      validateExpertsRegistry(
        JSON.parse(readFileSync(resolve(repoRoot, "data/experts.json"), "utf8")),
      ).ok,
    ).toBe(true);
    expect(
      validateCreditsRegistry(
        JSON.parse(readFileSync(resolve(repoRoot, "data/credits.json"), "utf8")),
      ).ok,
    ).toBe(true);
  });
});
