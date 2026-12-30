import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
    writeFileSync(join(clipsDir, "hospital.mp3"), "fake-mp3-data");
    writeFileSync(join(clipsDir, "ignored.opus"), "fake-opus-data");
    writeFileSync(idsFile, "water\nhospital\nignored\nmissing_word\n");

    const res = buildClipBundle({ clipsDir, idsFile, outAssetsDir, outRegistryFile });
    expect(res.bundledIds).toEqual(["water", "hospital"]);
    expect(res.missingIds).toEqual(["ignored", "missing_word"]);
    expect(res.totalBytes).toBe("fake-m4a-data".length + "fake-mp3-data".length);
    expect(existsSync(join(outAssetsDir, "water.m4a"))).toBe(true);
    expect(existsSync(join(outAssetsDir, "hospital.mp3"))).toBe(true);
    expect(existsSync(join(outAssetsDir, "ignored.opus"))).toBe(false);

    const reg = readFileSync(outRegistryFile, "utf8");
    expect(reg).toContain('"water": require("../../assets/audio/water.m4a")');
    expect(reg).toContain('"hospital": require("../../assets/audio/hospital.mp3")');
  });

  it("sanitizes colon-containing ids to portable asset filenames without collisions", () => {
    const root = makeTempDir();
    const clipsDir = join(root, "clips");
    const idsFile = join(root, "ids.txt");
    const outAssetsDir = join(root, "app/assets/audio");
    const outRegistryFile = join(root, "app/src/audio/clipRegistry.ts");
    mkdirSync(clipsDir, { recursive: true });
    writeFileSync(join(clipsDir, "water:s1.m4a"), "colon-clip");
    writeFileSync(join(clipsDir, "water:s1:alt:0.m4a"), "alt-clip");
    writeFileSync(join(clipsDir, "water_s1.m4a"), "underscore-clip");
    writeFileSync(idsFile, "water:s1\nwater:s1:alt:0\nwater_s1\n");

    const res = buildClipBundle({ clipsDir, idsFile, outAssetsDir, outRegistryFile });
    expect(res.bundledIds).toEqual(["water:s1", "water:s1:alt:0", "water_s1"]);
    const assetFiles = readdirSync(outAssetsDir).sort();
    expect(assetFiles).toHaveLength(3);
    expect(assetFiles.every((name) => !name.includes(":"))).toBe(true);
    expect(assetFiles).toContain("water_s1.m4a");

    const reg = readFileSync(outRegistryFile, "utf8");
    expect(reg).toContain('"water:s1": require("../../assets/audio/water_s1-');
    expect(reg).toContain('"water:s1:alt:0": require("../../assets/audio/water_s1_alt_0-');
    expect(reg).toContain('"water_s1": require("../../assets/audio/water_s1.m4a")');
  });

  it("uses ./ relative require path when assets are under the registry directory", () => {
    const root = makeTempDir();
    const clipsDir = join(root, "clips");
    const idsFile = join(root, "ids.txt");
    const outAssetsDir = join(root, "app/src/audio/clips");
    const outRegistryFile = join(root, "app/src/audio/clipRegistry.ts");
    mkdirSync(clipsDir, { recursive: true });
    writeFileSync(join(clipsDir, "water.m4a"), "fake-m4a-data");
    writeFileSync(idsFile, "water\n");

    buildClipBundle({ clipsDir, idsFile, outAssetsDir, outRegistryFile });
    const reg = readFileSync(outRegistryFile, "utf8");
    expect(reg).toContain('"water": require("./clips/water.m4a")');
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
