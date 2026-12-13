export interface MoolBotConfig {
  appId: string;
  privateKeyPem: string;
  installationId: string;
  repo: string;
  fetchFn?: typeof fetch;
  nowSec?: () => number;
}
export interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  labels: Array<{ name: string }>;
  created_at: string;
}

const API = "https://api.github.com";
const enc = new TextEncoder();

function b64url(v: Uint8Array | string): string {
  const bytes = typeof v === "string" ? enc.encode(v) : v;
  const bin = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createAppJwt(appId: string, pem: string, now: number): Promise<string> {
  const hdr = b64url('{"alg":"RS256","typ":"JWT"}');
  const pay = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const msg = `${hdr}.${pay}`;
  const der = Uint8Array.from(atob(pem.replace(/-----[A-Z0-9 ]+-----|\s+/g, "")), (c) =>
    c.charCodeAt(0),
  );
  const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
  const key = await crypto.subtle.importKey("pkcs8", der.buffer, alg, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(msg));
  return `${msg}.${b64url(new Uint8Array(sig))}`;
}

export class MoolBotClient {
  private cached: { token: string; exp: number } | null = null;
  private readonly f: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly cfg: MoolBotConfig) {
    this.f = cfg.fetchFn ?? fetch;
    this.now = cfg.nowSec ?? (() => Math.floor(Date.now() / 1000));
  }

  private hdr(auth: string, json = false): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "mool-relay/0.1",
      Authorization: `Bearer ${auth}`,
      ...(json ? { "Content-Type": "application/json" } : {}),
    };
  }

  private async token(): Promise<string> {
    const t = this.now();
    if (this.cached && this.cached.exp - 60 > t) return this.cached.token;
    const jwt = await createAppJwt(this.cfg.appId, this.cfg.privateKeyPem, t);
    const url = `${API}/app/installations/${this.cfg.installationId}/access_tokens`;
    const res = await this.f(url, { method: "POST", headers: this.hdr(jwt) });
    if (!res.ok) throw new Error(`GitHub token failed: HTTP ${res.status}`);
    const d = (await res.json()) as { token: string; expires_at: string };
    this.cached = { token: d.token, exp: Math.floor(Date.parse(d.expires_at) / 1000) };
    return d.token;
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.f(`${API}${path}`, {
      method,
      headers: this.hdr(await this.token(), body !== undefined),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`GitHub ${method} ${path} failed: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  createIssue(p: { title: string; body: string; labels: string[] }) {
    return this.req<{ number: number }>("POST", `/repos/${this.cfg.repo}/issues`, p);
  }
  listIssues(labels: string[] = [], state = "open") {
    const q = new URLSearchParams({ state, sort: "created", direction: "asc", per_page: "50" });
    if (labels.length) q.set("labels", labels.join(","));
    return this.req<GitHubIssue[]>("GET", `/repos/${this.cfg.repo}/issues?${q}`);
  }
  createComment(issue: number, body: string) {
    return this.req<{ id: number }>("POST", `/repos/${this.cfg.repo}/issues/${issue}/comments`, {
      body,
    });
  }
  addLabels(issue: number, labels: string[]) {
    return this.req<void>("POST", `/repos/${this.cfg.repo}/issues/${issue}/labels`, { labels });
  }
  closeIssue(issue: number) {
    return this.req<void>("PATCH", `/repos/${this.cfg.repo}/issues/${issue}`, { state: "closed" });
  }
}
