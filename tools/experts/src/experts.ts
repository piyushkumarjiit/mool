import {
  validateExpertsRegistry,
  type Expert,
  type ExpertRole,
  type ExpertStatus,
  type ExpertsRegistry,
} from "@mool/schema";

export interface AddExpertInput {
  handle: string;
  display_name: string;
  role?: ExpertRole;
  github_username?: string | null;
  bio?: string;
  is_hindi_expert?: boolean;
  now?: string;
}

export interface SetStatusInput {
  handle: string;
  status: ExpertStatus;
  anonymize_attribution?: boolean;
}

function assertValidRegistry(candidate: ExpertsRegistry): ExpertsRegistry {
  const res = validateExpertsRegistry(candidate);
  if (!res.ok) {
    throw new Error(res.errors.join("; "));
  }
  return res.value;
}

/** Add a new expert to the registry, sort by handle, and validate against the schema. */
export function addExpert(registry: ExpertsRegistry, input: AddExpertInput): ExpertsRegistry {
  const now = input.now ?? new Date().toISOString();
  const githubUsername =
    input.github_username && input.github_username.trim().length > 0
      ? input.github_username.trim()
      : null;

  const expert: Expert = {
    handle: input.handle,
    display_name: input.display_name,
    github_username: githubUsername,
    role: input.role ?? "reviewer",
    is_hindi_expert: input.is_hindi_expert ?? false,
    bio: input.bio ?? "",
    status: "active",
    anonymize_attribution: false,
    contributor_terms_version: "v1",
    contributor_terms_accepted_at: now,
    created_at: now,
  };

  const experts = [...registry.experts, expert].sort((a, b) =>
    a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0,
  );
  return assertValidRegistry({
    schema_version: 1,
    experts,
  });
}

/** Update an existing expert's status (and optional anonymize_attribution) and validate. */
export function setExpertStatus(registry: ExpertsRegistry, input: SetStatusInput): ExpertsRegistry {
  const index = registry.experts.findIndex((e) => e.handle === input.handle);
  if (index === -1) {
    throw new Error(`Unknown expert handle: ${input.handle}`);
  }

  const current = registry.experts[index]!;
  const updated: Expert = {
    ...current,
    status: input.status,
    anonymize_attribution:
      input.anonymize_attribution !== undefined
        ? input.anonymize_attribution
        : current.anonymize_attribution,
  };

  const experts = registry.experts.map((e, i) => (i === index ? updated : e));
  return assertValidRegistry({
    schema_version: 1,
    experts,
  });
}

/** Format the experts registry as a compact table for CLI inspection. */
export function formatExpertsTable(registry: ExpertsRegistry): string {
  if (registry.experts.length === 0) {
    return "No experts registered.";
  }

  const rows: [string, string, string, string, string][] = [
    ["handle", "role", "status", "github_username", "display_name"],
    ...registry.experts.map((e): [string, string, string, string, string] => [
      e.handle,
      e.role,
      e.status,
      e.github_username ?? "-",
      e.display_name,
    ]),
  ];

  const widths = [0, 1, 2, 3, 4].map((col) => Math.max(...rows.map((r) => r[col]!.length)));
  return rows
    .map((r) =>
      r
        .map((cell, col) => cell.padEnd(widths[col]!))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
