import { validateExpertsRegistry } from "@mool/schema";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface ExpertsRegistry {
  schema_version: number;
  experts: unknown[];
}

interface CreditsRegistry {
  schema_version: number;
  credits: Record<string, unknown>;
}

const repoRoot = resolve(import.meta.dirname, "..");

describe("toolchain smoke test", () => {
  it("loads valid data/experts.json", () => {
    const raw = readFileSync(resolve(repoRoot, "data/experts.json"), "utf8");
    const parsed = JSON.parse(raw) as ExpertsRegistry;
    expect(parsed.schema_version).toBe(1);
    expect(validateExpertsRegistry(parsed).ok).toBe(true);
    expect(parsed.experts.length).toBeGreaterThan(0);
  });

  it("loads empty data/credits.json", () => {
    const raw = readFileSync(resolve(repoRoot, "data/credits.json"), "utf8");
    const parsed = JSON.parse(raw) as CreditsRegistry;
    expect(parsed.schema_version).toBe(1);
    expect(parsed.credits).toEqual({});
  });
});
