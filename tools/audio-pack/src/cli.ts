import { parseArgs } from "node:util";
import { buildClipBundle } from "./build.js";

const { values } = parseArgs({
  options: {
    "clips-dir": { type: "string" },
    ids: { type: "string" },
    "out-assets": { type: "string", default: "app/assets/audio" },
    "out-registry": { type: "string", default: "app/src/audio/clipRegistry.ts" },
  },
});

if (!values["clips-dir"] || !values.ids) {
  console.error(
    "Usage: mool-audio-pack --clips-dir <dir> --ids <file> [--out-assets <dir>] [--out-registry <file>]",
  );
  process.exit(1);
}

const res = buildClipBundle({
  clipsDir: values["clips-dir"],
  idsFile: values.ids,
  outAssetsDir: values["out-assets"],
  outRegistryFile: values["out-registry"],
});

console.log(
  `Bundled ${res.bundledIds.length} clip(s) (${res.totalBytes} bytes), ${res.missingIds.length} missing -> ${res.registryFile}`,
);
