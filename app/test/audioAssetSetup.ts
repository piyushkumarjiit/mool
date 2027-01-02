import { createRequire } from "node:module";

const req = createRequire(import.meta.url);
const exts = (
  req as unknown as { extensions: Record<string, (m: { exports: unknown }, f: string) => void> }
).extensions;

for (const ext of [".m4a", ".aac", ".mp3"]) {
  if (!exts[ext]) {
    exts[ext] = (mod, filename) => {
      mod.exports = filename;
    };
  }
}
