import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  EXPERT_ROLES,
  EXPERT_STATUSES,
  validateExpertsRegistry,
  type ExpertRole,
  type ExpertStatus,
  type ExpertsRegistry,
} from "@mool/schema";
import { addExpert, formatExpertsTable, setExpertStatus } from "./experts.js";

const DEFAULT_FILE = "data/experts.json";

const USAGE = `Usage:
  experts add --handle <slug> --name <display_name> [--role reviewer|admin|expert_editor] [--github <username>] [--bio <text>] [--hindi-expert] [--file <path>] [--now <iso>]
  experts set-status --handle <slug> --status active|suspended|anonymized [--anonymize-attribution] [--file <path>]
  experts list [--file <path>]`;

interface SubcommandFlags {
  value: ReadonlySet<string>;
  boolean: ReadonlySet<string>;
}

const SUBCOMMAND_FLAGS: Record<string, SubcommandFlags> = {
  list: {
    value: new Set(["file"]),
    boolean: new Set(["help"]),
  },
  add: {
    value: new Set(["handle", "name", "role", "github", "bio", "file", "now"]),
    boolean: new Set(["hindi-expert", "help"]),
  },
  "set-status": {
    value: new Set(["handle", "status", "file"]),
    boolean: new Set(["anonymize-attribution", "help"]),
  },
};

interface ParsedArgs {
  flags: Record<string, string>;
  booleans: Set<string>;
}

function parseFlags(args: string[], subcommand: string, allowed: SubcommandFlags): ParsedArgs {
  const flags: Record<string, string> = {};
  const booleans = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
    const key = arg.slice(2);
    if (allowed.boolean.has(key)) {
      booleans.add(key);
      continue;
    }
    if (!allowed.value.has(key)) {
      throw new Error(`Unknown flag --${key} for '${subcommand}'`);
    }
    const val = args[i + 1];
    if (val === undefined || val.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    flags[key] = val;
    i++;
  }
  return { flags, booleans };
}

function requireFlag(flags: Record<string, string>, name: string): string {
  const val = flags[name];
  if (val === undefined || val.trim().length === 0) {
    throw new Error(`Missing required flag --${name}`);
  }
  return val;
}

function readRegistry(filePath: string): ExpertsRegistry {
  const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  const res = validateExpertsRegistry(raw);
  if (!res.ok) {
    throw new Error(`Invalid registry in ${filePath}: ${res.errors.join("; ")}`);
  }
  return res.value;
}

function writeRegistry(filePath: string, registry: ExpertsRegistry): void {
  writeFileSync(filePath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
}

/** Run the experts CLI with the given argv slice (excluding node and script path). */
export function runCli(argv: string[]): number {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  try {
    const allowed = SUBCOMMAND_FLAGS[subcommand];
    if (!allowed) {
      throw new Error(`Unknown subcommand: ${subcommand}`);
    }
    const { flags, booleans } = parseFlags(rest, subcommand, allowed);
    if (booleans.has("help")) {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }

    const filePath = resolve(flags["file"] ?? DEFAULT_FILE);
    const registry = readRegistry(filePath);

    if (subcommand === "list") {
      process.stdout.write(`${formatExpertsTable(registry)}\n`);
      return 0;
    }

    if (subcommand === "add") {
      const role = (flags["role"] ?? "reviewer") as ExpertRole;
      if (!(EXPERT_ROLES as readonly string[]).includes(role)) {
        throw new Error(`Invalid --role '${role}'. Expected one of: ${EXPERT_ROLES.join(", ")}`);
      }
      const next = addExpert(registry, {
        handle: requireFlag(flags, "handle"),
        display_name: requireFlag(flags, "name"),
        role,
        github_username: flags["github"] ?? null,
        bio: flags["bio"] ?? "",
        is_hindi_expert: booleans.has("hindi-expert"),
        ...(flags["now"] !== undefined ? { now: flags["now"] } : {}),
      });
      writeRegistry(filePath, next);
      process.stdout.write(`Added ${requireFlag(flags, "handle")} to ${filePath}\n`);
      return 0;
    }

    const status = requireFlag(flags, "status") as ExpertStatus;
    if (!(EXPERT_STATUSES as readonly string[]).includes(status)) {
      throw new Error(
        `Invalid --status '${status}'. Expected one of: ${EXPERT_STATUSES.join(", ")}`,
      );
    }
    const handle = requireFlag(flags, "handle");
    const next = setExpertStatus(registry, {
      handle,
      status,
      ...(booleans.has("anonymize-attribution") ? { anonymize_attribution: true } : {}),
    });
    writeRegistry(filePath, next);
    process.stdout.write(`Updated ${handle} status to ${status} in ${filePath}\n`);
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${msg}\n`);
    return 1;
  }
}

if (!process.env["VITEST"]) {
  process.exitCode = runCli(process.argv.slice(2));
}
