import {
  handleAdminBootstrap,
  handleAdminCreateInvite,
  handleAdminReviewers,
  handleAdminRevokeDevice,
  handleAdminRevokeInvite,
  handleAuthMe,
  handleLogout,
  handleRedeem,
  type AuthDeps,
} from "./auth.js";
import { purgeExpiredRows } from "./db.js";
import { DEFAULT_EXPERTS_URL, ExpertsCache } from "./experts.js";
import { handleFeedbackContactDelete, handleFeedbackPost } from "./feedback.js";
import { MoolBotClient } from "./github.js";

export interface Env {
  DB: D1Database;
  MOOL_BOT_APP_ID: string;
  MOOL_BOT_PRIVATE_KEY: string;
  MOOL_BOT_INSTALLATION_ID: string;
  MOOL_FEEDBACK_REPO: string;
  CLOSE_HOOK_SECRET: string;
  IP_HASH_SALT: string;
  TOKEN_PEPPER: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
  EXPERTS_URL?: string;
}

let bot: { key: string; client: MoolBotClient } | null = null;
let expCache: { url: string; cache: ExpertsCache } | null = null;

function botClient(env: Env): MoolBotClient {
  const cfg = {
    appId: env.MOOL_BOT_APP_ID,
    privateKeyPem: env.MOOL_BOT_PRIVATE_KEY,
    installationId: env.MOOL_BOT_INSTALLATION_ID,
    repo: env.MOOL_FEEDBACK_REPO,
  };
  const key = JSON.stringify(cfg);
  if (bot?.key !== key) bot = { key, client: new MoolBotClient(cfg) };
  return bot.client;
}

function authDeps(env: Env): AuthDeps {
  const url = env.EXPERTS_URL || DEFAULT_EXPERTS_URL;
  if (expCache?.url !== url) expCache = { url, cache: new ExpertsCache(url) };
  return {
    db: env.DB,
    experts: expCache.cache,
    tokenPepper: env.TOKEN_PEPPER,
    ipHashSalt: env.IP_HASH_SALT,
    adminBootstrapSecret: env.ADMIN_BOOTSTRAP_SECRET,
  };
}

const CONTACT_RE = /^\/v1\/feedback\/([^/]+)\/contact$/;
const INVITE_REVOKE_RE = /^\/v1\/admin\/invites\/([^/]+)\/revoke$/;
const DEVICE_REVOKE_RE = /^\/v1\/admin\/devices\/([^/]+)\/revoke$/;
const unavail = () =>
  new Response('{"error":"Unavailable"}', {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (req.method === "POST" && pathname === "/v1/feedback") {
      if (
        !env.MOOL_BOT_APP_ID ||
        !env.MOOL_BOT_PRIVATE_KEY ||
        !env.MOOL_BOT_INSTALLATION_ID ||
        !env.MOOL_FEEDBACK_REPO
      )
        return unavail();
      const github = botClient(env);
      const { DB: db, IP_HASH_SALT: ipHashSalt, CLOSE_HOOK_SECRET: closeHookSecret } = env;
      return handleFeedbackPost(req, { db, github, ipHashSalt, closeHookSecret });
    }
    const m = CONTACT_RE.exec(pathname);
    if (req.method === "DELETE" && m?.[1])
      return handleFeedbackContactDelete(req, m[1], {
        db: env.DB,
        closeHookSecret: env.CLOSE_HOOK_SECRET,
      });
    if (pathname.startsWith("/v1/auth/") || pathname.startsWith("/v1/admin/")) {
      if (!env.TOKEN_PEPPER || !env.IP_HASH_SALT || env.IP_HASH_SALT.length < 16) return unavail();
      const deps = authDeps(env);
      if (req.method === "POST" && pathname === "/v1/auth/admin-bootstrap")
        return handleAdminBootstrap(req, deps);
      if (req.method === "POST" && pathname === "/v1/auth/redeem") return handleRedeem(req, deps);
      if (req.method === "GET" && pathname === "/v1/auth/me") return handleAuthMe(req, deps);
      if (req.method === "POST" && pathname === "/v1/auth/logout") return handleLogout(req, deps);
      if (req.method === "GET" && pathname === "/v1/admin/reviewers")
        return handleAdminReviewers(req, deps);
      if (req.method === "POST" && pathname === "/v1/admin/invites")
        return handleAdminCreateInvite(req, deps);
      const inv = INVITE_REVOKE_RE.exec(pathname);
      if (req.method === "POST" && inv?.[1]) return handleAdminRevokeInvite(req, inv[1], deps);
      const dev = DEVICE_REVOKE_RE.exec(pathname);
      if (req.method === "POST" && dev?.[1]) return handleAdminRevokeDevice(req, dev[1], deps);
    }
    return new Response('{"error":"Not found"}', {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  },
  async scheduled(_e: ScheduledEvent, env: Env): Promise<void> {
    await purgeExpiredRows(env.DB, Math.floor(Date.now() / 1000));
  },
};
