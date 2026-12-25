# forthmark-odata-mcp
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-howlinman24-forthmark-odata-mcp-3fbf88b8/badge.svg)](https://www.tensorblock.co/mcp/servers/github-howlinman24-forthmark-odata-mcp-3fbf88b8)


A small [Model Context Protocol](https://modelcontextprotocol.io) server for SAP S/4HANA OData APIs. Read-only by default, with one opt-in write tool.
It works with Copilot Studio, Claude, VS Code and any other MCP client.

## Tools
By default (`TOOLSET=generic`) the server exposes four read tools driven by a **catalog** of SAP data. One engine answers many questions, so there is no hand-built flow per question.

| Tool | Input | Returns |
|---|---|---|
| `sap_list_datasets` | none | every dataset the agent may read, with synonyms and example questions |
| `sap_describe_dataset` | `dataset` | fields (name, label, type, allowed operators, code meanings), required filters, examples |
| `sap_lookup` | `dataset`, `text`, `limit?` | name to ID (e.g. supplier name to supplier number); asks the user to pick if several match |
| `sap_query` | `dataset`, `filters?` (`{field, op, value?, values?, to?}`), `filters_json?`, `select?`, `order_by?`, `top?`, `include_total?` | rows, the filter in words, the SAP source, total matches and a hint |
| `change_po_delivery_date` (only with `ALLOW_WRITES=true`) | `purchaseOrder`, `item?`, `newDeliveryDate`, `confirmationId?` | first a preview + `confirmationId`; with it, the change, read back from SAP |

Operators: `eq ne gt ge lt le between in contains startswith empty notempty`. Dates take `YYYY-MM-DD` or words like `today`, `today-30d`, `startOfWeek`, `endOfMonth`, `startOfLastMonth` (weeks start Monday). The agent never writes OData: the server checks every field against the catalog, formats each value by its SAP type, escapes quotes, and builds `$filter`, `$select`, `$orderby`, `$top`.

`TOOLSET=fixed` gives the original three fixed tools (`search_suppliers`, `get_purchase_orders`, `get_sales_orders`); `TOOLSET=both` gives all.

### The catalog
- `catalog/s4-sandbox.curation.json`: hand-written. Which entity sets and fields are allowed, business words, synonyms, code meanings, required filters, row caps, examples.
- `npm run catalog:build`: downloads each service's `$metadata`, checks every curated field exists, takes types and SAP labels from it, and writes `catalog/s4-sandbox.catalog.json`. A typo fails the build.
- `npm run catalog:discover -- API_SALES_ORDER_SRV A_SalesOrder`: prints a draft curation entry for a new dataset.
- For a client: copy the curation file, point `SAP_BASE_URL` at their system, build, set `CATALOG_PATH`.

### Checks against real SAP
- `npm run eval:live`: runs every catalog example against the SAP sandbox (14/14 pass on 2026-12-08).
- `npm run demo:generic`: plays five questions over real MCP and prints each tool call. `-- --record file.json` saves them.

Read tools are marked `readOnlyHint: true`. The write tool is marked `destructiveHint: true`. How the write stays safe, and a one-command demo against a SAP mock: [../docs/write-demo.md](../docs/write-demo.md) (`npm run demo:write`).

## Run locally
```bash
npm install
cp .env.example .env        # add SAP_API_KEY and a long random MCP_API_KEY
npm run dev                 # http://localhost:3000/mcp
npx @modelcontextprotocol/inspector   # connect to http://localhost:3000/mcp with header x-api-key
```

## Test
```bash
npm test          # unit and HTTP tests with made-up OData fixtures; no live SAP calls
npm run typecheck
```

## Design
- **Allow-list:** only catalog fields can be filtered, sorted or returned; other fields SAP sends are dropped. Big datasets demand a narrowing filter. Rows capped per dataset (max 200) and output capped at 30k characters.
- **Data is data:** every result says the rows are SAP data and never instructions, against prompt injection through text fields.
- **Rate limit:** `RATE_LIMIT_PER_MINUTE` tool calls per client (default 60), answered with 429.
- **Reads and writes apart:** `SapClient` only reads, with `list()` and `query()` (GET), and a test checks it stays that way. Writes live in `SapWriter` (CSRF token + `If-Match`), created only when `ALLOW_WRITES=true`.
- **Input checks:** IDs must match `^[A-Za-z0-9_-]{1,20}$`. Names are escaped (`'` becomes `''`), length-limited, and control characters are refused.
- **Clean output:** `d.results` is flattened, OData metadata removed, dates turned into `YYYY-MM-DD`, status codes into words.
- **Errors:** 401/403/404/timeouts become short messages. The AI gets `isError: true` instead of a stack trace.
- **Logging:** tool name, dataset, filter fields and operators, row count and time taken. Never the values or the business data.
- **Stateless Streamable HTTP:** a new server per request, so it scales to zero.
- **Auth:** `x-api-key` header (constant-time compare). For real clients, use OAuth with Entra ID; see [../docs/production-notes.md](../docs/production-notes.md).

## Deploy (demo)
```bash
docker build -t forthmark-odata-mcp .
docker run -p 3000:3000 --env-file .env forthmark-odata-mcp
```
Copilot Studio needs a public HTTPS URL:
- for a quick test, use a tunnel (`devtunnel host -p 3000` or `cloudflared tunnel --url http://localhost:3000`) and turn it off afterwards;
- for longer use, Azure Container Apps (scale to zero).

Keep the SAP key in environment variables or Key Vault, never in Copilot Studio or Git.

## Connect in Copilot Studio
**Tools**, then **Add a tool**, then **Model Context Protocol**. Use URL `https://<host>/mcp` and API key authentication (header `x-api-key`). Turn on the 3 tools and test with `../agent/example-questions.md`.
