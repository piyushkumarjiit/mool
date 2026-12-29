import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildClipBundle, parseIdList } from "../src/build.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mool-audio-pack-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("tools/audio-pack", () => {
  it("parses plain text and JSON id lists and rejects unsafe ids", () => {
    expect(parseIdList("# comment\nwater\n\nhospital # inline\nwater\n")).toEqual([
      "water",
      "hospital",
    ]);
    expect(parseIdList('["water", "water:s1"]')).toEqual(["water", "water:s1"]);
    expect(parseIdList('{"ids":["a","b"]}')).toEqual(["a", "b"]);
    expect(() => parseIdList("../escape")).toThrow(/Unsafe or invalid clip id/);
  });

  it("bundles matching clips and generates a static clip registry", () => {
    const root = makeTempDir();
    const clipsDir = join(root, "clips");
    const idsFile = join(root, "ids.txt");
    const outAssetsDir = join(root, "app/assets/audio");
    const outRegistryFile = join(root, "app/src/audio/clipRegistry.ts");
    mkdirSync(clipsDir, { recursive: true });
    writeFileSync(join(clipsDir, "water.m4a"), "fake-m4a-data");
    writeFileSync(join(clipsDir, "hospital.opus"), "fake-opus-data");
    writeFileSync(idsFile, "water\nhospital\nmissing_word\n");

    const res = buildClipBundle({ clipsDir, idsFile, outAssetsDir, outRegistryFile });
    expect(res.bundledIds).toEqual(["water", "hospital"]);
    expect(res.missingIds).toEqual(["missing_word"]);
    expect(res.totalBytes).toBe("fake-m4a-data".length + "fake-opus-data".length);
    expect(existsSync(join(outAssetsDir, "water.m4a"))).toBe(true);
    expect(existsSync(join(outAssetsDir, "hospital.opus"))).toBe(true);

    const reg = readFileSync(outRegistryFile, "utf8");
    expect(reg).toContain('"water": require("../../assets/audio/water.m4a")');
    expect(reg).toContain('"hospital": require("../../assets/audio/hospital.opus")');
  });

  it("generates an empty registry when zero clips are present", () => {
    const root = makeTempDir();
    const clipsDir = join(root, "clips");
    const idsFile = join(root, "ids.txt");
    const outAssetsDir = join(root, "app/assets/audio");
    const outRegistryFile = join(root, "app/src/audio/clipRegistry.ts");
    mkdirSync(clipsDir, { recursive: true });
    writeFileSync(idsFile, "water\n");

    const res = buildClipBundle({ clipsDir, idsFile, outAssetsDir, outRegistryFile });
    expect(res.bundledIds).toEqual([]);
    expect(res.missingIds).toEqual(["water"]);
    const reg = readFileSync(outRegistryFile, "utf8");
    expect(reg).toContain("BUNDLED_CLIPS: Readonly<Record<string, ClipAsset>> = {};");
  });
});
