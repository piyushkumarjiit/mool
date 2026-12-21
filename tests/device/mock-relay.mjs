#!/usr/bin/env node
import { Buffer } from "node:buffer";
import console from "node:console";
import { createServer } from "node:http";
import process from "node:process";
import { pathToFileURL, URL } from "node:url";

const DEFAULT_PORT = Number(process.env.MOCK_RELAY_PORT ?? process.env.PORT ?? 8787);

const SAMPLE_QUEUE_ITEMS = [
  {
    issue_number: 101,
    created_at: "2026-12-18T10:00:00Z",
    feedback: {
      v: 1,
      feedback_id: "feedback:mock-spelling-1",
      entry_id: "480FF632F521F28DC1F356E363",
      headword: "water",
      sense_id: "s1",
      reason: "spelling",
      fix: "जल (jal)",
      name: "Asha",
      has_email: false,
      app: "0.1.0",
      snapshot: 1,
      platform: "android",
    },
  },
  {
    issue_number: 102,
    created_at: "2026-12-18T10:05:00Z",
    feedback: {
      v: 1,
      feedback_id: "feedback:mock-other-2",
      entry_id: "9EE7BD6D97ED18792B55E21687",
      headword: "book",
      sense_id: "s1",
      reason: "other",
      fix: "Clarify example sentence usage",
      name: null,
      has_email: false,
      app: "0.1.0",
      snapshot: 1,
      platform: "android",
    },
  },
];

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

/** Create a deterministic local HTTP mock relay for device UI tests. */
export function createMockRelayServer({ log = () => {} } = {}) {
  let feedbackSeq = 0;

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    log(`${method} ${url.pathname}`);

    if (method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, { ok: true });
    }

    if (method === "POST" && url.pathname === "/v1/auth/redeem") {
      await readJsonBody(req);
      return sendJson(res, 200, {
        device_token: "mock-device-token",
        device_id: "mock-device-1",
        handle: "asha",
        display_name: "Asha",
        role: "reviewer",
      });
    }

    if (method === "POST" && url.pathname === "/v1/auth/admin-bootstrap") {
      await readJsonBody(req);
      return sendJson(res, 200, {
        device_token: "mock-admin-token",
        device_id: "mock-admin-1",
        handle: "piyush",
        display_name: "Piyush",
        role: "admin",
      });
    }

    if (method === "GET" && url.pathname === "/v1/auth/me") {
      return sendJson(res, 200, {
        device_token: "mock-device-token",
        device_id: "mock-device-1",
        handle: "asha",
        display_name: "Asha",
        role: "reviewer",
      });
    }

    if (method === "POST" && url.pathname === "/v1/auth/logout") {
      return sendJson(res, 200, { ok: true });
    }

    if (method === "GET" && url.pathname === "/v1/review/queue") {
      return sendJson(res, 200, { items: SAMPLE_QUEUE_ITEMS });
    }

    if (method === "GET" && url.pathname === "/v1/admin/reviewers") {
      return sendJson(res, 200, {
        reviewers: [
          {
            handle: "piyush",
            display_name: "Piyush",
            role: "admin",
            devices: [
              {
                id: "mock-admin-1",
                reviewer_handle: "piyush",
                role: "admin",
                platform: "android",
                label: "Mock Android",
                created_at: 1766052000,
                last_used_at: 1766052000,
              },
            ],
            pending_invites: [],
          },
          {
            handle: "asha",
            display_name: "Asha",
            role: "reviewer",
            devices: [
              {
                id: "mock-device-1",
                reviewer_handle: "asha",
                role: "reviewer",
                platform: "android",
                label: "Asha Pixel",
                created_at: 1766052000,
                last_used_at: null,
              },
            ],
            pending_invites: [],
          },
        ],
      });
    }

    if (method === "POST" && url.pathname === "/v1/feedback") {
      await readJsonBody(req);
      feedbackSeq += 1;
      return sendJson(res, 202, { id: `feedback:mock-${feedbackSeq}` });
    }

    if (method === "POST" && url.pathname === "/v1/review/accept") {
      const body = await readJsonBody(req);
      return sendJson(res, 200, {
        issue_number: body?.issue_number ?? 101,
        feedback_id: body?.feedback_id ?? "feedback:mock-spelling-1",
        attested_at: "2026-12-18T12:00:00Z",
      });
    }

    return sendJson(res, 404, { error: "Not found" });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createMockRelayServer({
    log: (line) => console.log(`[mock-relay] ${line}`),
  });
  server.listen(DEFAULT_PORT, "0.0.0.0", () => {
    console.log(`[mock-relay] listening on http://0.0.0.0:${DEFAULT_PORT}`);
  });
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      server.close(() => process.exit(0));
    });
  }
}
