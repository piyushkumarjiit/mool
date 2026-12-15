import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildSnapshot } from "./builder.js";

function main(): void {
  const { values } = parseArgs({
    options: {
      version: { type: "string", default: "1" },
      out: { type: "string", default: "dist/snapshot" },
      root: { type: "string", default: process.cwd() },
      "built-at": { type: "string" },
      "release-base-url": { type: "string" },
      "app-bundle": { type: "string" },
    },
  });

  const version = /^\d+$/.test(values.version) ? Number(values.version) : Number.NaN;
  const res = buildSnapshot({
    rootDir: resolve(values.root),
    outDir: resolve(values.out),
    version,
    ...(values["built-at"] ? { builtAt: values["built-at"] } : {}),
    ...(values["release-base-url"] ? { releaseBaseUrl: values["release-base-url"] } : {}),
    ...(values["app-bundle"] ? { appBundlePath: resolve(values["app-bundle"]) } : {}),
  });

  console.log(
    `snapshot v${res.manifest.latest_version}: ${res.manifest.entry_count} entries -> ${res.outDir}`,
  );
}

main();
