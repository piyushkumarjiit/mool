import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { decodeSnapshotFixture, loadBundledSnapshot } from "../src/snapshot/loader.js";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  },
}));

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("PR 21 bundled snapshot & release configuration", () => {
  it("decodes both jsonl_gz_base64 and plain jsonl fixtures and rejects empty fixtures", () => {
    const sample = '{"headword":"water"}\n';
    const gzBase64 = Buffer.from(gzipSync(Buffer.from(sample, "utf8"))).toString("base64");
    expect(
      decodeSnapshotFixture({ schema_version: 1, version: 1, jsonl_gz_base64: gzBase64 }),
    ).toBe(sample);
    expect(decodeSnapshotFixture({ schema_version: 1, version: 1, jsonl: sample })).toBe(sample);
    expect(() => decodeSnapshotFixture({ schema_version: 1, version: 1 })).toThrow(
      /must provide jsonl_gz_base64 or jsonl/,
    );
  });

  it("ships all ~3,000 offline words in fixture.json with <50 ms p95 search latency", () => {
    const rawFixture = JSON.parse(
      readFileSync(resolve(APP_ROOT, "assets/snapshot/fixture.json"), "utf8"),
    ) as { schema_version: number; version: number; jsonl_gz_base64?: string };
    expect(typeof rawFixture.jsonl_gz_base64).toBe("string");
    expect(rawFixture.jsonl_gz_base64!.length).toBeGreaterThan(100_000);

    const { entries, index } = loadBundledSnapshot();
    expect(entries.length).toBeGreaterThanOrEqual(2900);
    expect(index.size).toBe(entries.length);

    const hosp = entries.find((e) => e.headword === "hospital");
    expect(hosp?.published_revision.payload.senses[0]?.formal_hindi.devanagari).toBe("चिकित्सालय");
    expect(
      hosp?.published_revision.payload.senses[0]?.also_heard.some(
        (a) => a.devanagari === "अस्पताल" && a.kind === "everyday",
      ),
    ).toBe(true);

    const queries = [
      "hospital",
      "water",
      "family",
      "school",
      "government",
      "चिकित्सालय",
      "अस्पताल",
      "जल",
      "aspatal",
      "paani",
    ];
    const timings: number[] = [];
    for (let round = 0; round < 5; round++) {
      for (const q of queries) {
        const t0 = performance.now();
        const hits = index.search(q);
        timings.push(performance.now() - t0);
        expect(hits.length).toBeGreaterThan(0);
      }
    }
    timings.sort((a, b) => a - b);
    const p95 = timings[Math.floor(timings.length * 0.95)]!;
    expect(p95).toBeLessThan(50);
  });

  it("configures app.json and eas.json for Android preview APK and iOS TestFlight beta builds", () => {
    const appJson = JSON.parse(readFileSync(resolve(APP_ROOT, "app.json"), "utf8")) as {
      expo: {
        version: string;
        ios: {
          supportsTablet: boolean;
          bundleIdentifier: string;
          buildNumber: string;
          infoPlist: { ITSAppUsesNonExemptEncryption: boolean };
          privacyManifests: {
            NSPrivacyTracking: boolean;
            NSPrivacyTrackingDomains: string[];
            NSPrivacyAccessedAPITypes: {
              NSPrivacyAccessedAPIType: string;
              NSPrivacyAccessedAPITypeReasons: string[];
            }[];
          };
        };
        android: { package: string; versionCode: number };
      };
    };
    expect(appJson.expo.ios.supportsTablet).toBe(false);
    expect(appJson.expo.ios.bundleIdentifier).toBe("com.caldvik.mool");
    expect(Number(appJson.expo.ios.buildNumber)).toBeGreaterThanOrEqual(1);
    expect(appJson.expo.ios.infoPlist.ITSAppUsesNonExemptEncryption).toBe(false);
    expect(appJson.expo.ios.privacyManifests.NSPrivacyTracking).toBe(false);
    expect(appJson.expo.ios.privacyManifests.NSPrivacyTrackingDomains).toEqual([]);
    const apiTypes = new Map(
      appJson.expo.ios.privacyManifests.NSPrivacyAccessedAPITypes.map((entry) => [
        entry.NSPrivacyAccessedAPIType,
        entry.NSPrivacyAccessedAPITypeReasons,
      ]),
    );
    expect(apiTypes.get("NSPrivacyAccessedAPICategoryUserDefaults")).toContain("CA92.1");
    expect(apiTypes.get("NSPrivacyAccessedAPICategoryFileTimestamp")).toEqual(
      expect.arrayContaining(["C617.1", "0A2A.1", "3B52.1"]),
    );
    expect(apiTypes.get("NSPrivacyAccessedAPICategoryDiskSpace")).toEqual(
      expect.arrayContaining(["E174.1", "85F4.1"]),
    );
    expect(apiTypes.get("NSPrivacyAccessedAPICategorySystemBootTime")).toContain("35F9.1");
    expect(appJson.expo.android.package).toBe("com.caldvik.mool");
    expect(appJson.expo.android.versionCode).toBeGreaterThanOrEqual(1);

    const easJson = JSON.parse(readFileSync(resolve(APP_ROOT, "eas.json"), "utf8")) as {
      cli: { appVersionSource: string };
      build: {
        preview: {
          distribution: string;
          android: { buildType: string };
          env: { EXPO_PUBLIC_RELAY_URL: string };
        };
        production: {
          android: { buildType: string };
          env: { EXPO_PUBLIC_RELAY_URL: string };
        };
      };
    };
    expect(easJson.cli.appVersionSource).toBe("local");
    expect(easJson.build.preview.distribution).toBe("internal");
    expect(easJson.build.preview.android.buildType).toBe("apk");
    expect(easJson.build.preview.env.EXPO_PUBLIC_RELAY_URL).toMatch(/^https:\/\//);
    expect(easJson.build.production.android.buildType).toBe("app-bundle");
    expect(easJson.build.production.env.EXPO_PUBLIC_RELAY_URL).toMatch(/^https:\/\//);
  });
});
