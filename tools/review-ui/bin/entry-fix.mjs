#!/usr/bin/env node
import { registerHooks } from "node:module";
import process from "node:process";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        specifier.endsWith(".js") &&
        err &&
        typeof err === "object" &&
        "code" in err &&
        err.code === "ERR_MODULE_NOT_FOUND"
      ) {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      }
      throw err;
    }
  },
});

const { runEntryFixCli } = await import("../src/entryFix.ts");
process.exitCode = runEntryFixCli();
