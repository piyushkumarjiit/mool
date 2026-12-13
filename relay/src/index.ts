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
import { ExpertsCache } from "./experts.js";
import { handleFeedbackContactDelete, handleFeedbackPost } from "./feedback.js";
import { MoolBotClient } from "./github.js";
import {
  handleFeedbackContactGet,
  handleReviewAccept,
  handleReviewQueue,
  handleReviewReject,
  type ReviewDeps,
} from "./review.js";

export interface Env {
  DB: D1Database;
  MOOL_BOT_APP_ID: string;
  MOOL_BOT_PRIVATE_KEY: string;
  MOOL_BOT_INSTALLATION_ID: string;
  MOOL_FEEDBACK_REPO: string;
  CLOSE_HOOK_SECRET: string;
  IP_HASH_SALT: string;
  TOKEN_PEPPER: string;
  RELAY_ATTEST_SECRET: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
}

let bot: { key: string; client: MoolBotClient } | null = null;
const expCache = new ExpertsCache();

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
  return {
    db: env.DB,
    experts: expCache,
    tokenPepper: env.TOKEN_PEPPER,
    ipHashSalt: env.IP_HASH_SALT,
    adminBootstrapSecret: env.ADMIN_BOOTSTRAP_SECRET,
  };
}

function hasBotConfig(env: Env): boolean {
  return Boolean(
    env.MOOL_BOT_APP_ID &&
    env.MOOL_BOT_PRIVATE_KEY &&
    env.MOOL_BOT_INSTALLATION_ID &&
    env.MOOL_FEEDBACK_REPO,
  );
}

function reviewDeps(env: Env): ReviewDeps {
  return {
    ...authDeps(env),
    github: botClient(env),
    relayAttestSecret: env.RELAY_ATTEST_SECRET,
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
      if (!hasBotConfig(env)) return unavail();
      const github = botClient(env);
      const { DB: db, IP_HASH_SALT: ipHashSalt, CLOSE_HOOK_SECRET: closeHookSecret } = env;
      return handleFeedbackPost(req, { db, github, ipHashSalt, closeHookSecret });
    }
    const m = CONTACT_RE.exec(pathname);
    if (m?.[1]) {
      if (req.method === "DELETE")
        return handleFeedbackContactDelete(req, m[1], {
          db: env.DB,
          closeHookSecret: env.CLOSE_HOOK_SECRET,
        });
      if (req.method === "GET") {
        if (!env.TOKEN_PEPPER || !env.IP_HASH_SALT || env.IP_HASH_SALT.length < 16)
          return unavail();
        return handleFeedbackContactGet(req, m[1], authDeps(env));
      }
    }
    if (pathname.startsWith("/v1/review/")) {
      if (
        !env.TOKEN_PEPPER ||
        !env.IP_HASH_SALT ||
        env.IP_HASH_SALT.length < 16 ||
        !hasBotConfig(env)
      )
        return unavail();
      const deps = reviewDeps(env);
      if (req.method === "GET" && pathname === "/v1/review/queue")
        return handleReviewQueue(req, deps);
      if (req.method === "POST" && pathname === "/v1/review/accept")
        return handleReviewAccept(req, deps);
      if (req.method === "POST" && pathname === "/v1/review/reject")
        return handleReviewReject(req, deps);
    }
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
