import { createHash, timingSafeEqual } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpServer } from "./server.js";
import type { SapClient } from "./sap.js";
import type { Toolset, WriteOptions } from "./server.js";
import type { Catalog } from "./catalog/types.js";

function sameSecret(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function createApp(opts: {
  sap: SapClient;
  mcpApiKey?: string;
  log?: (line: string) => void;
  write?: WriteOptions;
  catalog?: Catalog;
  toolset?: Toolset;
  /** Max tool calls per client per minute (default 60). */
  rateLimitPerMinute?: number;
}): Express {
  const log = opts.log ?? ((line: string) => console.log(`${new Date().toISOString()} ${line}`));
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));

  app.get("/healthz", (_req, res) => {
    res.json({ ok: true });
  });

  // Simple API key gate. For real clients use OAuth with Entra ID (see docs/production-notes.md).
  const requireKey = (req: Request, res: Response, next: NextFunction) => {
    if (!opts.mcpApiKey) return next();
    // Trim: keys pasted from a terminal often carry a trailing newline.
    const given = (req.header("x-api-key") ?? "").trim();
    if (!sameSecret(given, opts.mcpApiKey)) {
      // Never log the key itself, only enough to debug a bad client setup.
      log(`401 ${req.method} ${req.path}: x-api-key ${given ? `sent, length ${given.length}` : "missing"}; headers: ${Object.keys(req.headers).join(",")}`);
      res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
      return;
    }
    next();
  };

  // Rate limit tool calls per client (by API key hash, else IP). Protects SAP and the credit budget.
  // In-memory: fine for one instance. Behind several instances, use the gateway's rate limit (APIM).
  const perMinute = opts.rateLimitPerMinute ?? 60;
  const windows = new Map<string, { start: number; n: number }>();
  const rateLimit = (req: Request, res: Response, next: NextFunction) => {
    const body = req.body as { method?: string } | undefined;
    if (perMinute <= 0 || body?.method !== "tools/call") return next();
    const key = createHash("sha256").update(req.header("x-api-key") ?? req.ip ?? "anon").digest("hex").slice(0, 16);
    const now = Date.now();
    const w = windows.get(key);
    if (!w || now - w.start > 60_000) windows.set(key, { start: now, n: 1 });
    else if (++w.n > perMinute) {
      log(`429 rate limit client=${key}`);
      res.status(429).json({ jsonrpc: "2.0", error: { code: -32029, message: "Too many requests. Wait a minute." }, id: null });
      return;
    }
    if (windows.size > 10_000) windows.clear();
    next();
  };

  // Stateless Streamable HTTP: a fresh server + transport per request. Simple and safe to scale to zero.
  app.post("/mcp", requireKey, rateLimit, async (req, res) => {
    const server = createMcpServer(opts.sap, log, opts.write, { catalog: opts.catalog, toolset: opts.toolset });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      log("mcp request failed");
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });

  const notAllowed = (_req: Request, res: Response) => {
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  };
  app.get("/mcp", requireKey, notAllowed);
  app.delete("/mcp", requireKey, notAllowed);

  return app;
}
