import { randomBytes } from "node:crypto";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { SapClient } from "./sap.js";
import { SapWriter } from "./sapWrite.js";
import { loadCatalog } from "./catalog/load.js";

const cfg = loadConfig();
const sap = new SapClient({ baseUrl: cfg.sapBaseUrl, apiKey: cfg.sapApiKey });
// Writes are off by default. With ALLOW_WRITES=true the server adds one write tool (change_po_delivery_date).
const write = cfg.allowWrites
  ? { writer: new SapWriter({ baseUrl: cfg.sapBaseUrl, apiKey: cfg.sapApiKey }), confirmSecret: cfg.confirmSecret ?? randomBytes(32).toString("hex") }
  : undefined;
const catalog = cfg.toolset === "fixed" ? undefined : loadCatalog(cfg.catalogPath);
const app = createApp({ sap, mcpApiKey: cfg.mcpApiKey, write, catalog, toolset: cfg.toolset, rateLimitPerMinute: cfg.rateLimitPerMinute });

app.listen(cfg.port, () => {
  console.log(`forthmark-odata-mcp listening on http://localhost:${cfg.port}/mcp (SAP: ${new URL(cfg.sapBaseUrl).host})`);
  console.log(catalog ? `Catalog: ${catalog.datasets.length} datasets (${catalog.datasets.map((d) => d.id).join(", ")}). Tools: ${cfg.toolset}.` : "Fixed tools only.");
  console.log(write ? "Writes ON: change_po_delivery_date is available (preview + confirm)." : "Read-only: no write tools.");
  if (!cfg.mcpApiKey) console.warn("WARNING: no MCP_API_KEY set. Anyone who can reach this port can call it.");
  if (!cfg.sapApiKey) console.warn("WARNING: no SAP_API_KEY set. The SAP sandbox will answer 401.");
});
