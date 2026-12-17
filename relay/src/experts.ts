export type ExpertRole = "expert_editor" | "reviewer" | "admin";
export type ExpertStatus = "active" | "suspended" | "anonymized";
export interface RelayExpert {
  handle: string;
  display_name: string;
  github_username: string | null;
  role: ExpertRole;
  status: ExpertStatus;
  contributor_terms_version: string;
}
export const DEFAULT_EXPERTS_URL =
  "https://raw.githubusercontent.com/piyushkumarjiit/mool/main/data/experts.json";
export const isEligibleReviewer = (e: RelayExpert | undefined): e is RelayExpert =>
  e !== undefined &&
  e.status === "active" &&
  (e.role === "reviewer" || e.role === "admin") &&
  e.contributor_terms_version === "v1";

export class ExpertsCache {
  private cache: { fetchedAt: number; experts: RelayExpert[] } | null = null;
  private readonly f: typeof fetch;
  private readonly now: () => number;
  constructor(
    private readonly url = DEFAULT_EXPERTS_URL,
    opts?: { fetchFn?: typeof fetch; nowSec?: () => number },
  ) {
    this.f = opts?.fetchFn ?? ((i, init) => fetch(i, init));
    this.now = opts?.nowSec ?? (() => Math.floor(Date.now() / 1000));
  }
  async load(force = false): Promise<RelayExpert[]> {
    const t = this.now();
    if (!force && this.cache && t - this.cache.fetchedAt < 300) return this.cache.experts;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (force) headers["Cache-Control"] = "no-cache";
    const res = await this.f(this.url, { headers });
    if (!res.ok) throw new Error(`experts fetch failed: HTTP ${res.status}`);
    const data = (await res.json()) as { schema_version?: unknown; experts?: unknown };
    if (data?.schema_version !== 1 || !Array.isArray(data.experts))
      throw new Error("Invalid experts registry");
    this.cache = { fetchedAt: t, experts: data.experts as RelayExpert[] };
    return this.cache.experts;
  }
  async find(handle: string, force = false): Promise<RelayExpert | undefined> {
    return (await this.load(force)).find((e) => e.handle === handle);
  }
}
