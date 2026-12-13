import { purgeExpiredRows } from "./db.js";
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
}

let bot: { key: string; client: MoolBotClient } | null = null;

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

const CONTACT_RE = /^\/v1\/feedback\/([^/]+)\/contact$/;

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
        return new Response('{"error":"Unavailable"}', {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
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
    return new Response('{"error":"Not found"}', {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  },
  async scheduled(_e: ScheduledEvent, env: Env): Promise<void> {
    await purgeExpiredRows(env.DB, Math.floor(Date.now() / 1000));
  },
};
