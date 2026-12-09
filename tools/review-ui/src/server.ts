import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { applyReviewDecision, loadQueue, type ReviewDecision } from "./queue.js";
import { REVIEW_CSS, REVIEW_HTML, REVIEW_JS } from "./ui.js";

const MAX_BODY_BYTES = 1024 * 1024;
const send = (res: ServerResponse, status: number, type: string, body: string) => {
  res.writeHead(status, {
    "Content-Type": type,
    "Content-Security-Policy": "default-src 'self'",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((res, rej) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        rej(new Error("Request body too large"));
      } else chunks.push(c);
    });
    req.on("end", () => res(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rej);
  });
}

/** Create the local HTTP review server for a mool repository root. */
export function createReviewServer(rootDir: string, now?: () => string): Server {
  return createServer(async (req, res) => {
    const url = (req.url ?? "/").split("?")[0] ?? "/";
    if (req.method === "GET" && url === "/")
      return send(res, 200, "text/html; charset=utf-8", REVIEW_HTML);
    if (req.method === "GET" && url === "/styles.css")
      return send(res, 200, "text/css; charset=utf-8", REVIEW_CSS);
    if (req.method === "GET" && url === "/app.js")
      return send(res, 200, "application/javascript; charset=utf-8", REVIEW_JS);
    if (req.method === "GET" && url === "/api/queue") {
      try {
        return send(
          res,
          200,
          "application/json; charset=utf-8",
          JSON.stringify(loadQueue(rootDir)),
        );
      } catch (err) {
        return send(
          res,
          500,
          "application/json; charset=utf-8",
          JSON.stringify({ error: err instanceof Error ? err.message : "Failed to load queue" }),
        );
      }
    }
    if (req.method === "POST" && url === "/api/review") {
      const host = req.headers.host;
      if (host && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host))
        return send(
          res,
          403,
          "application/json; charset=utf-8",
          JSON.stringify({ error: "Forbidden host" }),
        );
      const origin = req.headers.origin;
      if (origin !== undefined) {
        let okOrigin: boolean;
        try {
          const u = new URL(origin);
          okOrigin =
            u.protocol === "http:" &&
            (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]") &&
            (!host || u.host.toLowerCase() === host.toLowerCase());
        } catch {
          okOrigin = false;
        }
        if (!okOrigin)
          return send(
            res,
            403,
            "application/json; charset=utf-8",
            JSON.stringify({ error: "Forbidden origin" }),
          );
      }
      const ct = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
      if (ct !== "application/json")
        return send(
          res,
          415,
          "application/json; charset=utf-8",
          JSON.stringify({ error: "Content-Type must be application/json" }),
        );
      try {
        const decision = JSON.parse(await readBody(req)) as ReviewDecision;
        const r = applyReviewDecision(rootDir, decision, now);
        return send(
          res,
          r.ok ? 200 : (r.status ?? 400),
          "application/json; charset=utf-8",
          JSON.stringify(r.ok ? r : { error: r.error }),
        );
      } catch (err) {
        return send(
          res,
          400,
          "application/json; charset=utf-8",
          JSON.stringify({ error: err instanceof Error ? err.message : "Invalid request" }),
        );
      }
    }
    return send(
      res,
      404,
      "application/json; charset=utf-8",
      JSON.stringify({ error: "Not found" }),
    );
  });
}

/** Start the local review UI CLI server. */
export function startReviewCli(argv = process.argv.slice(2)): Server {
  let port = Number(process.env["PORT"] ?? 4173);
  let rootDir = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port" && argv[i + 1]) port = Number(argv[++i]);
    else if (argv[i] === "--root" && argv[i + 1]) rootDir = resolve(argv[++i]!);
  }
  const server = createReviewServer(rootDir);
  return server.listen(port, "127.0.0.1", () => {
    const addr = server.address();
    const p = addr && typeof addr === "object" ? addr.port : port;
    console.log(`Mool review UI listening at http://127.0.0.1:${p} (root: ${rootDir})`);
  });
}
