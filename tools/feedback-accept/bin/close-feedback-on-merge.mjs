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

const { handlePrClose } = await import("../src/close-on-merge.ts");

const token = process.env.GH_TOKEN;
const feedbackRepo = process.env.MOOL_FEEDBACK_REPO;
if (!token) throw new Error("Missing GH_TOKEN");
if (!feedbackRepo || !feedbackRepo.includes("/")) {
  throw new Error(`Invalid MOOL_FEEDBACK_REPO: ${feedbackRepo ?? ""}`);
}

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "Content-Type": "application/json",
};

async function ghFetch(path, method, body) {
  const res = await globalThis.fetch(`https://api.github.com/repos/${feedbackRepo}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (method === "DELETE" && res.status === 404) return;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GitHub API ${method} ${path} failed (${res.status}): ${text}`);
  }
}

const api = {
  async closeIssue(issueNumber, comment) {
    await ghFetch(`/issues/${issueNumber}/comments`, "POST", { body: comment });
    await ghFetch(`/issues/${issueNumber}`, "PATCH", {
      state: "closed",
      state_reason: "completed",
    });
  },
  async removeLabel(issueNumber, label) {
    await ghFetch(`/issues/${issueNumber}/labels/${encodeURIComponent(label)}`, "DELETE");
  },
  async createComment(issueNumber, body) {
    await ghFetch(`/issues/${issueNumber}/comments`, "POST", { body });
  },
};

const pr = {
  number: Number(process.env.PR_NUMBER),
  htmlUrl: process.env.PR_HTML_URL ?? "",
  authorLogin: process.env.PR_AUTHOR_LOGIN ?? "",
  merged: process.env.PR_MERGED === "true",
  body: process.env.PR_BODY ?? "",
};

const result = await handlePrClose({
  pr,
  ...(process.env.MOOL_BOT_LOGIN ? { botLogin: process.env.MOOL_BOT_LOGIN } : {}),
  api,
});
process.stdout.write(`${JSON.stringify(result)}\n`);
