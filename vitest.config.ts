import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // The native expo-file-system module cannot load under Node; tests use the in-memory fake.
      "expo-file-system": fileURLToPath(new URL("./app/test/fakeFileSystem.ts", import.meta.url)),
      // The native expo-secure-store module cannot load under Node; tests use the in-memory fake.
      "expo-secure-store": fileURLToPath(new URL("./app/test/fakeSecureStore.ts", import.meta.url)),
    },
  },
  test: {
    setupFiles: ["./app/test/audioAssetSetup.ts"],
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules", "dist", "build", "coverage"],
    // Snapshot decode/index tests take ~3s alone and exceed the 5s default under full parallel load.
    testTimeout: 20_000,
  },
});
