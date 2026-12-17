import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as A from "../src/auth.js";
import { ExpertsCache, type RelayExpert } from "../src/experts.js";

const SCHEMA = readFileSync(
  fileURLToPath(new URL("../migrations/0001_init.sql", import.meta.url)),
  "utf8",
);
const NOW = 1_765_065_600;
const BOOT = "boot-" + "x".repeat(26);
const mkE = (handle: string, role: RelayExpert["role"]): RelayExpert => ({
  handle,
  display_name: handle,
  github_username: role === "admin" ? handle : null,
  role,
  status: "active",
  contributor_terms_version: "v1",
});
const req = (m: string, p: string, b?: unknown, h: Record<string, string> = {}) =>
  new Request(`https://r${p}`, {
    method: m,
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.1", ...h },
    ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
  });
const st = async (p: Promise<Response>) => (await p).status;

function setup() {
  const s = new DatabaseSync(":memory:");
  s.exec(SCHEMA);
  const prep = (q: string, a: unknown[] = []) => ({
    bind: (...x: unknown[]) => prep(q, x),
    first: async <T>() => (s.prepare(q).get(...(a as never[])) ?? null) as T | null,
    all: async <T>() => ({ results: s.prepare(q).all(...(a as never[])) as T[] }),
    run: async () => ({
      success: true,
      meta: { changes: Number(s.prepare(q).run(...(a as never[])).changes) },
    }),
  });
  let [fetches, now, seq] = [0, NOW, 0];
  const ctl = {
    fail: false,
    list: [mkE("piyush", "admin"), mkE("sunita", "reviewer"), mkE("ed", "expert_editor")],
  };
  const experts = new ExpertsCache("https://example.test/e.json", {
    fetchFn: async () => {
      fetches++;
      if (ctl.fail) return new Response("upstream", { status: 502 });
      return new Response(JSON.stringify({ schema_version: 1, experts: ctl.list }), {
        status: 200,
      });
    },
    nowSec: () => now,
  });
  const deps: A.AuthDeps = {
    db: { prepare: (q: string) => prep(q) } as unknown as D1Database,
    experts,
    tokenPepper: "pepper-" + "p".repeat(21),
    ipHashSalt: "salt-" + "s".repeat(15),
    adminBootstrapSecret: BOOT,
    nowSec: () => now,
    generateId: () => `id-${++seq}`,
  };
  const enroll = async () => {
    const b = { handle: "piyush", bootstrap_secret: BOOT, platform: "ios" };
    return (await (await A.handleAdminBootstrap(req("POST", "/a", b), deps)).json()) as {
      device_token: string;
      device_id: string;
    };
  };
  const setStatus = (handle: string, status: RelayExpert["status"]) => {
    ctl.list = ctl.list.map((e) => (e.handle === handle ? { ...e, status } : e));
  };
  return {
    deps,
    s,
    enroll,
    ctl,
    setStatus,
    adv: (sec: number) => (now += sec),
    getFetches: () => fetches,
  };
}

describe("relay invite-code auth & admin", () => {
  it("normalizes Crockford codes and formats 60-bit invites", () => {
    expect(A.generateInviteCode()).toMatch(/^MOOL(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(A.normalizeInviteCode("mool-oili 2345-6789")).toBe("011123456789");
    expect(A.normalizeInviteCode("short")).toBeNull();
  });
  it("enforces admin bootstrap guards", async () => {
    const { deps, enroll } = setup();
    const b = { handle: "piyush", bootstrap_secret: BOOT, platform: "ios" };
    expect(
      await st(
        A.handleAdminBootstrap(req("POST", "/a", b), { ...deps, adminBootstrapSecret: undefined }),
      ),
    ).toBe(403);
    expect(
      await st(A.handleAdminBootstrap(req("POST", "/a", { ...b, bootstrap_secret: "bad" }), deps)),
    ).toBe(401);
    expect(
      await st(A.handleAdminBootstrap(req("POST", "/a", { ...b, handle: "sunita" }), deps)),
    ).toBe(403);
    expect((await enroll()).device_token).toMatch(/^mool_rev_/);
  });
  it("redeems atomically once and rejects double-redeem, revoked, and expired codes", async () => {
    const { deps, s, enroll, adv } = setup();
    const h = { Authorization: `Bearer ${(await enroll()).device_token}` };
    const mk = async () =>
      (await (
        await A.handleAdminCreateInvite(req("POST", "/i", { reviewer_handle: "sunita" }, h), deps)
      ).json()) as { id: string; code: string };
    const [inv, expInv, revInv] = [await mk(), await mk(), await mk()];
    const row = s.prepare("SELECT code_hash FROM invite_codes WHERE id=?").get(inv.id) as {
      code_hash: string;
    };
    expect(row.code_hash).not.toBe(inv.code);
    const rd = (code: string, ip: string) =>
      A.handleRedeem(
        req("POST", "/r", { code, platform: "android" }, { "CF-Connecting-IP": ip }),
        deps,
      );
    const [r1, r2] = await Promise.all([
      rd(inv.code.toLowerCase(), "10.0.0.1"),
      rd(inv.code, "10.0.0.2"),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 401]);
    expect(
      await st(
        A.handleAdminRevokeInvite(req("POST", `/i/${revInv.id}/r`, undefined, h), revInv.id, deps),
      ),
    ).toBe(200);
    expect(await st(rd(revInv.code, "10.0.0.3"))).toBe(401);
    adv(72 * 3600 + 1);
    expect(await st(rd(expInv.code, "10.0.0.4"))).toBe(401);
  });
  it("rejects expert_editor, caps 10 invites, throttles last_used_at, and protects sole admin", async () => {
    const { deps, s, enroll, adv, getFetches } = setup();
    const adm = await enroll();
    const h = { Authorization: `Bearer ${adm.device_token}` };
    const ci = (rh: string) =>
      st(A.handleAdminCreateInvite(req("POST", "/i", { reviewer_handle: rh }, h), deps));
    expect(await ci("ed")).toBe(403);
    for (let i = 0; i < 10; i++) expect(await ci("sunita")).toBe(201);
    expect(await ci("sunita")).toBe(429);
    const f0 = getFetches();
    expect(await st(A.handleAdminReviewers(req("GET", "/rv", undefined, h), deps))).toBe(200);
    expect(getFetches()).toBe(f0 + 1);
    expect(
      await st(A.handleAdminRevokeDevice(req("POST", "/d", undefined, h), adm.device_id, deps)),
    ).toBe(409);
    const lu = () =>
      (
        s.prepare("SELECT last_used_at FROM reviewer_devices WHERE id=?").get(adm.device_id) as {
          last_used_at: number;
        }
      ).last_used_at;
    adv(100);
    expect(await st(A.handleAuthMe(req("GET", "/me", undefined, h), deps))).toBe(200);
    expect(lu()).toBe(NOW);
    adv(201);
    expect(await st(A.handleAuthMe(req("GET", "/me", undefined, h), deps))).toBe(200);
    expect(lu()).toBe(NOW + 301);
    expect(await st(A.handleLogout(req("POST", "/lo", undefined, h), deps))).toBe(200);
    expect(await st(A.handleAuthMe(req("GET", "/me", undefined, h), deps))).toBe(401);
  });
  it("keeps an invite usable when the experts registry fetch fails during redeem", async () => {
    const { deps, s, enroll, ctl } = setup();
    const h = { Authorization: `Bearer ${(await enroll()).device_token}` };
    const inv = (await (
      await A.handleAdminCreateInvite(req("POST", "/i", { reviewer_handle: "sunita" }, h), deps)
    ).json()) as { id: string; code: string };
    const rd = () => A.handleRedeem(req("POST", "/r", { code: inv.code, platform: "ios" }), deps);
    ctl.fail = true;
    expect(await st(rd())).toBe(503);
    const row = s.prepare("SELECT redeemed_at FROM invite_codes WHERE id=?").get(inv.id) as {
      redeemed_at: number | null;
    };
    expect(row.redeemed_at).toBeNull();
    ctl.fail = false;
    const ok = await rd();
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { handle: string }).handle).toBe("sunita");
  });
  it("rejects suspended and anonymized handles at redeem, /me, and bootstrap", async () => {
    const { deps, enroll, setStatus, adv } = setup();
    const h = { Authorization: `Bearer ${(await enroll()).device_token}` };
    const mk = async () =>
      (await (
        await A.handleAdminCreateInvite(req("POST", "/i", { reviewer_handle: "sunita" }, h), deps)
      ).json()) as { code: string };
    const rd = (code: string, ip: string) =>
      A.handleRedeem(
        req("POST", "/r", { code, platform: "android" }, { "CF-Connecting-IP": ip }),
        deps,
      );
    const [first, second] = [await mk(), await mk()];
    const dev = (await (await rd(first.code, "10.1.0.1")).json()) as { device_token: string };
    const rh = { Authorization: `Bearer ${dev.device_token}` };
    expect(await st(A.handleAuthMe(req("GET", "/me", undefined, rh), deps))).toBe(200);
    for (const status of ["suspended", "anonymized"] as const) {
      setStatus("sunita", status);
      adv(301);
      const me = await A.handleAuthMe(req("GET", "/me", undefined, rh), deps);
      expect(me.status).toBe(403);
      expect(await me.json()).toEqual({ error: "Reviewer access has ended." });
    }
    expect(await st(rd(second.code, "10.1.0.2"))).toBe(403);
    expect(await st(rd(second.code, "10.1.0.3"))).toBe(401);
    setStatus("piyush", "suspended");
    const b = { handle: "piyush", bootstrap_secret: BOOT, platform: "ios" };
    expect(await st(A.handleAdminBootstrap(req("POST", "/a", b), deps))).toBe(403);
  });
  it("revokes a reviewer device immediately when an admin revokes it", async () => {
    const { deps, enroll } = setup();
    const h = { Authorization: `Bearer ${(await enroll()).device_token}` };
    const inv = (await (
      await A.handleAdminCreateInvite(req("POST", "/i", { reviewer_handle: "sunita" }, h), deps)
    ).json()) as { code: string };
    const dev = (await (
      await A.handleRedeem(req("POST", "/r", { code: inv.code, platform: "ios" }), deps)
    ).json()) as { device_token: string; device_id: string };
    const rh = { Authorization: `Bearer ${dev.device_token}` };
    expect(await st(A.handleAuthMe(req("GET", "/me", undefined, rh), deps))).toBe(200);
    expect(
      await st(A.handleAdminRevokeDevice(req("POST", "/d", undefined, h), dev.device_id, deps)),
    ).toBe(200);
    expect(await st(A.handleAuthMe(req("GET", "/me", undefined, rh), deps))).toBe(401);
  });
  it("re-checks the caller against a fresh registry on every admin action", async () => {
    const { deps, enroll, ctl } = setup();
    const adm = await enroll();
    const h = { Authorization: `Bearer ${adm.device_token}` };
    const inv = (await (
      await A.handleAdminCreateInvite(req("POST", "/i", { reviewer_handle: "sunita" }, h), deps)
    ).json()) as { id: string };
    expect(await st(A.handleAuthMe(req("GET", "/me", undefined, h), deps))).toBe(200);
    ctl.list = ctl.list.map((e) => (e.handle === "piyush" ? { ...e, role: "reviewer" } : e));
    expect(
      await st(
        A.handleAdminCreateInvite(req("POST", "/i", { reviewer_handle: "sunita" }, h), deps),
      ),
    ).toBe(403);
    expect(
      await st(A.handleAdminRevokeInvite(req("POST", "/ri", undefined, h), inv.id, deps)),
    ).toBe(403);
    expect(
      await st(A.handleAdminRevokeDevice(req("POST", "/d", undefined, h), adm.device_id, deps)),
    ).toBe(403);
    expect(await st(A.handleAdminReviewers(req("GET", "/rv", undefined, h), deps))).toBe(403);
  });
  it("never revokes the last device of an eligible admin, even concurrently", async () => {
    const { deps, ctl, s } = setup();
    ctl.list = [...ctl.list, mkE("asha", "admin")];
    const boot = async (handle: string) =>
      (await (
        await A.handleAdminBootstrap(
          req("POST", "/a", { handle, bootstrap_secret: BOOT, platform: "ios" }),
          deps,
        )
      ).json()) as { device_token: string; device_id: string };
    const [p, q] = [await boot("piyush"), await boot("asha")];
    const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
    const rv = (t: string, id: string) =>
      st(A.handleAdminRevokeDevice(req("POST", "/d", undefined, auth(t)), id, deps));
    const res = await Promise.all([
      rv(p.device_token, q.device_id),
      rv(q.device_token, p.device_id),
    ]);
    expect(res.filter((x) => x === 200)).toHaveLength(1);
    const live = s
      .prepare(
        "SELECT COUNT(*) AS n FROM reviewer_devices WHERE role='admin' AND revoked_at IS NULL",
      )
      .get() as { n: number };
    expect(live.n).toBe(1);
    const { deps: d2, ctl: c2 } = setup();
    c2.list = [...c2.list, mkE("asha", "admin")];
    const boot2 = async (handle: string) =>
      (await (
        await A.handleAdminBootstrap(
          req("POST", "/a", { handle, bootstrap_secret: BOOT, platform: "ios" }),
          d2,
        )
      ).json()) as { device_token: string; device_id: string };
    const p2 = await boot2("piyush");
    await boot2("asha");
    c2.list = c2.list.map((e) => (e.handle === "asha" ? { ...e, role: "reviewer" } : e));
    expect(
      await st(
        A.handleAdminRevokeDevice(
          req("POST", "/d", undefined, auth(p2.device_token)),
          p2.device_id,
          d2,
        ),
      ),
    ).toBe(409);
    expect(
      await st(
        A.handleAdminRevokeDevice(
          req("POST", "/d", undefined, auth(p2.device_token)),
          "missing",
          d2,
        ),
      ),
    ).toBe(404);
  });
  it("enforces D1 brute-force rate limits", async () => {
    const { deps } = setup();
    const rd = () =>
      A.handleRedeem(
        req(
          "POST",
          "/r",
          { code: "MOOL-0000-0000-0000", platform: "ios" },
          { "CF-Connecting-IP": "203.0.113.1" },
        ),
        deps,
      );
    for (let i = 0; i < 5; i++) expect(await st(rd())).toBe(401);
    const rl = await rd();
    expect([rl.status, Number(rl.headers.get("Retry-After")) > 0]).toEqual([429, true]);
    const bt = () =>
      st(
        A.handleAdminBootstrap(
          req(
            "POST",
            "/b",
            { handle: "piyush", bootstrap_secret: "bad", platform: "ios" },
            { "CF-Connecting-IP": "203.0.113.2" },
          ),
          deps,
        ),
      );
    for (let i = 0; i < 5; i++) expect(await bt()).toBe(401);
    expect(await bt()).toBe(429);
    const me = () =>
      st(
        A.handleAuthMe(
          req("GET", "/m", undefined, {
            Authorization: "Bearer bad",
            "CF-Connecting-IP": "203.0.113.3",
          }),
          deps,
        ),
      );
    for (let i = 0; i < 30; i++) expect(await me()).toBe(401);
    expect(await me()).toBe(429);
  });
  it("ExpertsCache.load(true) sends Cache-Control: no-cache header", async () => {
    const seenHeaders: Array<Record<string, string> | undefined> = [];
    const cache = new ExpertsCache("https://example.test/e.json", {
      fetchFn: async (_url, init) => {
        seenHeaders.push(init?.headers as Record<string, string> | undefined);
        return new Response(JSON.stringify({ schema_version: 1, experts: [] }), { status: 200 });
      },
    });
    await cache.load(false);
    await cache.load(true);
    expect(seenHeaders[0]?.["Cache-Control"]).toBeUndefined();
    expect(seenHeaders[1]?.["Cache-Control"]).toBe("no-cache");
  });
});
